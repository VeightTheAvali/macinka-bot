import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Client, EmbedBuilder, Events, GatewayIntentBits } from 'discord.js';
import { calculateWordleStats, parseWordleResultText } from './wordle-stats.js';

const PORT = Number(process.env.PORT || 3000);
const WEATHER_CHANNEL_ID = '1580581733655642142';
const CITY_OF_DAY_CHANNEL_ID = '1580603022025818312';
const WORDLE_SOURCE_CHANNEL_ID = '1549771540214849599';
const WORDLE_OUTPUT_CHANNEL_ID = '1580642759772217354';
const WEATHER_POST_TIME = process.env.WEATHER_POST_TIME || '08:00';
const WEATHER_TIMEZONE = process.env.WEATHER_TIMEZONE || 'Europe/Prague';
const WEATHER_STATE_PATH = new URL('./.weather-message.json', import.meta.url);
const CITY_OF_DAY_STATE_PATH = new URL('./.city-of-day-state.json', import.meta.url);
const WORDLE_STATS_STATE_PATH = new URL('./.wordle-stats-state.json', import.meta.url);
const CITY_DATASET_SIZE = 31_793;
const WEATHER_CITIES = JSON.parse(
  readFileSync(new URL('./weather-cities.json', import.meta.url), 'utf8')
);

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(WEATHER_POST_TIME)) {
  throw new Error('WEATHER_POST_TIME must use 24-hour HH:MM format.');
}

const scheduleFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WEATHER_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

if (
  !Array.isArray(WEATHER_CITIES)
  || WEATHER_CITIES.length === 0
  || WEATHER_CITIES.some(city =>
    !city
    || typeof city.name !== 'string'
    || city.name.trim() === ''
    || !Number.isFinite(city.latitude)
    || !Number.isFinite(city.longitude)
    || city.latitude < -90
    || city.latitude > 90
    || city.longitude < -180
    || city.longitude > 180
  )
) {
  throw new Error('weather-cities.json must contain named cities with valid coordinates.');
}

const server = createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Daily weather bot is running\n');
    return;
  }

  response.writeHead(404);
  response.end('Not found\n');
});

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

let lastWeatherPostDate = '';
let weatherPostInProgress = false;
let weatherMessage = null;
let weatherMessageDate = '';
let wordleStatsMessage = null;
let wordleStatsRefreshTimer = null;
let wordleStatsRefreshInProgress = false;
let wordleStatsRefreshQueued = false;

function loadWeatherMessageState() {
  try {
    const state = JSON.parse(readFileSync(WEATHER_STATE_PATH, 'utf8'));
    if (typeof state.date !== 'string' || typeof state.messageId !== 'string') {
      throw new Error('Saved weather message state must include a date and messageId.');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const savedWeatherMessage = loadWeatherMessageState();

function loadWordleStatsState() {
  try {
    const state = JSON.parse(readFileSync(WORDLE_STATS_STATE_PATH, 'utf8'));
    if (
      typeof state.channelId !== 'string'
      || typeof state.messageId !== 'string'
    ) {
      throw new Error('Saved Wordle stats state must include channelId and messageId.');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const savedWordleStats = loadWordleStatsState();

function loadCityOfDayState() {
  try {
    const state = JSON.parse(readFileSync(CITY_OF_DAY_STATE_PATH, 'utf8'));
    if (typeof state.date !== 'string') {
      throw new Error('Saved city-of-the-day state must include a date.');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

let lastCityOfDayDate = loadCityOfDayState()?.date || '';

const weatherDescriptions = {
  0: ['☀️', 'Clear sky'],
  1: ['🌤️', 'Mostly clear'],
  2: ['⛅', 'Partly cloudy'],
  3: ['☁️', 'Overcast'],
  45: ['🌫️', 'Fog'],
  48: ['🌫️', 'Depositing rime fog'],
  51: ['🌦️', 'Light drizzle'],
  53: ['🌦️', 'Drizzle'],
  55: ['🌧️', 'Heavy drizzle'],
  56: ['🌧️', 'Light freezing drizzle'],
  57: ['🌧️', 'Freezing drizzle'],
  61: ['🌧️', 'Light rain'],
  63: ['🌧️', 'Rain'],
  65: ['🌧️', 'Heavy rain'],
  66: ['🌧️', 'Light freezing rain'],
  67: ['🌧️', 'Freezing rain'],
  71: ['🌨️', 'Light snow'],
  73: ['🌨️', 'Snow'],
  75: ['❄️', 'Heavy snow'],
  77: ['🌨️', 'Snow grains'],
  80: ['🌦️', 'Light rain showers'],
  81: ['🌧️', 'Rain showers'],
  82: ['🌧️', 'Violent rain showers'],
  85: ['🌨️', 'Light snow showers'],
  86: ['❄️', 'Heavy snow showers'],
  95: ['⛈️', 'Thunderstorm'],
  96: ['⛈️', 'Thunderstorm with hail'],
  99: ['⛈️', 'Thunderstorm with heavy hail'],
};

function getLocalDateTime() {
  const parts = Object.fromEntries(
    scheduleFormatter.formatToParts(new Date()).map(({ type, value }) => [type, value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

async function getCityForecast(city) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(city.latitude),
    longitude: String(city.longitude),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    timezone: WEATHER_TIMEZONE,
    forecast_days: '1',
  });

  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    throw new Error(`Open-Meteo request for ${city.name} failed with HTTP ${response.status}.`);
  }

  const forecast = await response.json();
  const current = forecast.current;
  const daily = forecast.daily;
  if (
    !current?.time
    || !Number.isFinite(current.temperature_2m)
    || !Number.isFinite(current.apparent_temperature)
    || !Number.isFinite(current.relative_humidity_2m)
    || !Number.isFinite(current.wind_speed_10m)
    || !Number.isFinite(current.weather_code)
    || !daily
    || !daily.time?.[0]
    || !Number.isFinite(daily.weather_code?.[0])
    || !Number.isFinite(daily.temperature_2m_min?.[0])
    || !Number.isFinite(daily.temperature_2m_max?.[0])
  ) {
    throw new Error(`Open-Meteo returned incomplete forecast data for ${city.name}.`);
  }

  return {
    name: city.name,
    date: daily.time[0],
    current: {
      time: current.time,
      weatherCode: current.weather_code,
      temperature: Math.round(current.temperature_2m),
      feelsLike: Math.round(current.apparent_temperature),
      humidity: Math.round(current.relative_humidity_2m),
      windSpeed: Math.round(current.wind_speed_10m),
    },
    weatherCode: daily.weather_code[0],
    minimum: Math.round(daily.temperature_2m_min[0]),
    maximum: Math.round(daily.temperature_2m_max[0]),
    precipitationProbability: daily.precipitation_probability_max?.[0],
    uvIndexMax: daily.uv_index_max?.[0],
    sunrise: daily.sunrise?.[0],
    sunset: daily.sunset?.[0],
  };
}

function formatCityForecast(forecast) {
  const [currentIcon, currentDescription] =
    weatherDescriptions[forecast.current.weatherCode] || ['🌡️', 'Unknown conditions'];
  const [dailyIcon, dailyDescription] =
    weatherDescriptions[forecast.weatherCode] || ['🌡️', 'Unknown conditions'];
  const details = [
    `📅 **Today:** ${forecast.minimum}–${forecast.maximum}°C · ${dailyIcon} ${dailyDescription}`,
    Number.isFinite(forecast.precipitationProbability)
      ? `🌧️ **Rain:** ${forecast.precipitationProbability}%`
      : '',
    Number.isFinite(forecast.uvIndexMax) ? `☀️ **UV max:** ${forecast.uvIndexMax.toFixed(1)}` : '',
    forecast.sunrise && forecast.sunset
      ? `🌅 **Sun:** ${forecast.sunrise.slice(11, 16)} rise · ${forecast.sunset.slice(11, 16)} set`
      : '',
  ].filter(Boolean);

  return {
    name: `📍 ${forecast.name}`,
    value: [
      `🌤️ **Conditions:** ${currentIcon} ${currentDescription}`,
      `🌡️ **Now:** ${forecast.current.temperature}°C · feels like ${forecast.current.feelsLike}°C`,
      `💧 **Humidity:** ${forecast.current.humidity}% · 💨 **Wind:** ${forecast.current.windSpeed} km/h`,
      ...details,
    ].join('\n'),
    inline: false,
  };
}

async function getTextChannel(channelId, purpose) {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || typeof channel.send !== 'function') {
    throw new Error(`${purpose} channel ${channelId} is not a text channel.`);
  }
  return channel;
}

async function getWeatherChannel() {
  return getTextChannel(WEATHER_CHANNEL_ID, 'Weather');
}

async function getWordleSourceChannel() {
  const channel = await client.channels.fetch(WORDLE_SOURCE_CHANNEL_ID);
  if (!channel?.isTextBased() || typeof channel.messages?.fetch !== 'function') {
    throw new Error(`Wordle source channel ${WORDLE_SOURCE_CHANNEL_ID} cannot fetch messages.`);
  }
  return channel;
}

function getWordleMessageText(message) {
  const embedText = (message.embeds || []).flatMap(embed => [
    embed.title,
    embed.description,
    ...(embed.fields || []).flatMap(field => [field.name, field.value]),
  ]);
  return [message.content, ...embedText].filter(Boolean).join('\n');
}

function isWordleResultsMessage(message) {
  return message.channelId === WORDLE_SOURCE_CHANNEL_ID
    && parseWordleResultText(getWordleMessageText(message)).length > 0;
}

async function fetchWordleResultMessages(channel) {
  const resultMessages = [];
  let before;
  let scanned = 0;
  console.log(`Scanning Wordle history in ${WORDLE_SOURCE_CHANNEL_ID}...`);

  while (true) {
    const batch = await channel.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
    if (batch.size === 0) break;
    scanned += batch.size;

    for (const message of batch.values()) {
      const content = getWordleMessageText(message);
      if (parseWordleResultText(content).length > 0) {
        const usernames = Object.fromEntries(
          [...(message.mentions?.users?.values() || [])].map(user => [
            user.id,
            message.mentions.members?.get(user.id)?.displayName
              || user.globalName
              || user.username,
          ])
        );
        resultMessages.push({
          content,
          createdTimestamp: message.createdTimestamp,
          usernames,
        });
      }
    }

    if (scanned % 1_000 === 0) {
      console.log(`Scanned ${scanned} messages for Wordle results...`);
    }
    if (batch.size < 100) break;
    before = batch.last().id;
  }

  console.log(`Finished scanning ${scanned} source messages.`);
  return resultMessages;
}

function createWordleStatusEmbed(description) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Wordle stats')
    .setDescription(description);
}

function createWordleStatsEmbeds(stats) {
  const updatedAt = getLocalDateTime();
  const description = stats.players.length
    ? `All-time results from ${stats.resultMessageCount} Wordle posts in <#${WORDLE_SOURCE_CHANNEL_ID}>. Average guesses count wins only.`
    : `No Wordle result posts found in <#${WORDLE_SOURCE_CHANNEL_ID}>.`;
  const players = [...stats.players].sort(
    (left, right) => right.games - left.games || right.wins - left.wins
  );
  const pageCount = Math.max(1, Math.ceil(players.length / 25));
  if (pageCount > 10) {
    throw new Error(`Wordle stats exceed Discord's 10-embed message limit (${players.length} players).`);
  }

  return Array.from({ length: pageCount }, (_, page) => {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(pageCount > 1 ? `Wordle stats (${page + 1}/${pageCount})` : 'Wordle stats')
      .setDescription(description)
      .setFooter({ text: `Updated ${updatedAt.date} ${updatedAt.time} (${WEATHER_TIMEZONE})` });
    const fields = players.slice(page * 25, (page + 1) * 25).map(player => {
      const average = player.averageGuesses === null
        ? '—'
        : player.averageGuesses.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
      return {
        name: player.displayName || `Player ${player.userId.slice(-4)}`,
        value: [
          `Games: ${player.games} · Wins: ${player.wins} (${(player.winRate * 100).toFixed(0)}%) · Avg: ${average}`,
          `Guesses 1–6: ${player.distribution.join('/')} · Unsolved: ${player.losses}`,
          `Streak: ${player.currentStreak} · Best: ${player.bestStreak}`,
        ].join('\n'),
        inline: false,
      };
    });
    if (fields.length) embed.addFields(...fields);
    return embed;
  });
}

async function resolveWordleDisplayNames(stats) {
  await Promise.all(stats.players.map(async player => {
    if (player.displayName) return;
    try {
      const user = await client.users.fetch(player.userId);
      player.displayName = user.globalName || user.username;
    } catch (error) {
      if (error.code === 10013) {
        player.displayName = `Unknown player (${player.userId.slice(-4)})`;
        console.warn(`Could not resolve Wordle player ${player.userId}.`);
        return;
      }
      console.error(`Could not resolve Wordle player ${player.userId}:`, error);
      player.displayName = `Unknown player (${player.userId.slice(-4)})`;
    }
  }));
}

async function restoreWordleStatsMessage() {
  if (!savedWordleStats) return;
  if (savedWordleStats.channelId !== WORDLE_OUTPUT_CHANNEL_ID) {
    throw new Error('Saved Wordle stats message belongs to a different output channel.');
  }

  const channel = await getTextChannel(WORDLE_OUTPUT_CHANNEL_ID, 'Wordle stats output');
  try {
    wordleStatsMessage = await channel.messages.fetch(savedWordleStats.messageId);
  } catch (error) {
    if (error.code === 10008) {
      console.warn('Saved Wordle stats message was deleted; a replacement will be posted.');
      return;
    }
    throw error;
  }
}

function saveWordleStatsMessageState() {
  writeFileSync(
    WORDLE_STATS_STATE_PATH,
    `${JSON.stringify({
      channelId: WORDLE_OUTPUT_CHANNEL_ID,
      messageId: wordleStatsMessage.id,
    }, null, 2)}\n`
  );
}

async function refreshWordleStats() {
  if (wordleStatsRefreshInProgress) {
    wordleStatsRefreshQueued = true;
    return;
  }

  wordleStatsRefreshInProgress = true;
  try {
    const sourceChannel = await getWordleSourceChannel();
    const outputChannel = await getTextChannel(WORDLE_OUTPUT_CHANNEL_ID, 'Wordle stats output');
    if (!wordleStatsMessage) {
      wordleStatsMessage = await outputChannel.send({
        embeds: [createWordleStatusEmbed(
          `Loading historical results from <#${WORDLE_SOURCE_CHANNEL_ID}>…`
        )],
        allowedMentions: { parse: [] },
      });
      saveWordleStatsMessageState();
    }

    let messages;
    try {
      messages = await fetchWordleResultMessages(sourceChannel);
    } catch (error) {
      try {
        wordleStatsMessage = await wordleStatsMessage.edit({
          embeds: [createWordleStatusEmbed(
            'Could not load Wordle results. Check the bot logs and channel access.'
          )],
          allowedMentions: { parse: [] },
        });
      } catch (editError) {
        console.error('Failed to update the Wordle stats status message:', editError);
      }
      throw error;
    }
    const stats = calculateWordleStats(messages, WEATHER_TIMEZONE);
    await resolveWordleDisplayNames(stats);
    const embeds = createWordleStatsEmbeds(stats);
    const messageOptions = { embeds, allowedMentions: { parse: [] } };

    try {
      wordleStatsMessage = await wordleStatsMessage.edit(messageOptions);
    } catch (error) {
      if (error.code !== 10008) throw error;
      wordleStatsMessage = await outputChannel.send(messageOptions);
      saveWordleStatsMessageState();
    }

    if (!wordleStatsMessage.pinned) {
      try {
        wordleStatsMessage = await wordleStatsMessage.pin('Keep the Wordle stats message available.');
      } catch (error) {
        console.error('Failed to pin the Wordle stats message:', error);
      }
    }
    console.log(`Updated Wordle stats from ${messages.length} result posts.`);
  } finally {
    wordleStatsRefreshInProgress = false;
    if (wordleStatsRefreshQueued) {
      wordleStatsRefreshQueued = false;
      scheduleWordleStatsRefresh();
    }
  }
}

function scheduleWordleStatsRefresh() {
  if (wordleStatsRefreshTimer) clearTimeout(wordleStatsRefreshTimer);
  wordleStatsRefreshTimer = setTimeout(() => {
    wordleStatsRefreshTimer = null;
    void refreshWordleStats().catch(error => {
      console.error('Failed to update Wordle stats:', error);
    });
  }, 1_500);
  wordleStatsRefreshTimer.unref();
}

async function getWikipediaSummary(title) {
  const url = new URL(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  );
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'CityOfTheDayDiscordBot/1.0 (https://github.com/VeightTheAvali/macinka-bot)',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Wikipedia request for ${title} failed with HTTP ${response.status}.`);
  }

  const summary = await response.json();
  if (
    summary.type === 'disambiguation'
    || typeof summary.extract !== 'string'
    || summary.extract.trim() === ''
  ) {
    return null;
  }

  return {
    description: summary.description,
    extract: summary.extract,
    url: summary.content_urls?.desktop?.page || url.href,
  };
}

async function getRandomCitySpotlight() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const url = new URL('https://randomapi.dev/api/cities');
    url.search = new URLSearchParams({
      count: '1',
      offset: String(Math.floor(Math.random() * CITY_DATASET_SIZE)),
    });

    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      throw new Error(`Random city request failed with HTTP ${response.status}.`);
    }

    const result = await response.json();
    const city = result.data?.[0];
    if (
      !city
      || typeof city.name !== 'string'
      || typeof city.country !== 'string'
      || !Number.isFinite(city.latitude)
      || !Number.isFinite(city.longitude)
    ) {
      throw new Error('Random city API returned incomplete city data.');
    }

    const summary = await getWikipediaSummary(city.name)
      || await getWikipediaSummary(`${city.name}, ${city.country}`);
    if (summary) return { city, summary };

    console.warn(`No Wikipedia summary found for ${city.name}, ${city.country}; choosing another city.`);
  }

  throw new Error('Could not find a random city with a Wikipedia summary after 5 attempts.');
}

function shortenCitySummary(text, maxLength = 1200) {
  if (text.length <= maxLength) return text;
  const shortened = text.slice(0, maxLength - 1);
  const lastSpace = shortened.lastIndexOf(' ');
  return `${shortened.slice(0, lastSpace > 0 ? lastSpace : shortened.length)}…`;
}

async function postCityOfTheDay(date) {
  const { city, summary } = await getRandomCitySpotlight();
  const details = [
    `🌍 **Country:** ${city.country}`,
    Number.isFinite(city.population)
      ? `👥 **Population:** ${city.population.toLocaleString('en-US')}`
      : '',
    city.admin1 ? `🗺️ **Region:** ${city.admin1}` : '',
    `📍 **Coordinates:** ${city.latitude.toFixed(2)}, ${city.longitude.toFixed(2)}`,
  ].filter(Boolean);
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(`🏙️ City of the Day: ${city.name}`)
    .setURL(summary.url)
    .setDescription([
      summary.description ? `*${summary.description}*` : '',
      shortenCitySummary(summary.extract),
    ].filter(Boolean).join('\n\n'))
    .addFields(
      { name: 'At a glance', value: details.join('\n') },
      {
        name: 'Sources',
        value: `[Wikipedia article](${summary.url}) · [GeoNames (CC BY 4.0)](https://www.geonames.org/) · [Wikipedia license](https://creativecommons.org/licenses/by-sa/4.0/)`,
      }
    )
    .setFooter({
      text: `${date} · Randomly selected worldwide`,
    });
  const channel = await getTextChannel(CITY_OF_DAY_CHANNEL_ID, 'City-of-the-day');

  await channel.send({
    embeds: [embed],
    allowedMentions: { parse: [] },
  });
  lastCityOfDayDate = date;
  writeFileSync(
    CITY_OF_DAY_STATE_PATH,
    `${JSON.stringify({ date, city: city.name }, null, 2)}\n`
  );
  console.log(`Posted ${city.name} as city of the day to ${CITY_OF_DAY_CHANNEL_ID}.`);
}

async function updateWeatherMessage() {
  const forecasts = await Promise.all(WEATHER_CITIES.map(getCityForecast));
  const date = forecasts[0].date;
  if (forecasts.some(forecast => forecast.date !== date)) {
    throw new Error('Open-Meteo returned forecasts for different dates.');
  }

  const { time } = getLocalDateTime();
  const embed = new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('Weather Around Us')
    .setDescription(`**${date}** · Daily forecast and current conditions`)
    .addFields(...forecasts.map((forecast, index) => {
      const field = formatCityForecast(forecast);
      if (index < forecasts.length - 1) field.value += '\n──────────────';
      return field;
    }))
    .setFooter({
      text: `Open-Meteo · Updated ${time} (${WEATHER_TIMEZONE}) · Refreshes hourly`,
    });
  const channel = await getWeatherChannel();

  if (weatherMessage && weatherMessageDate === date) {
    await weatherMessage.edit({
      content: '',
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  } else {
    weatherMessage = await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  }

  weatherMessageDate = date;
  lastWeatherPostDate = date;
  writeFileSync(
    WEATHER_STATE_PATH,
    `${JSON.stringify({ date, messageId: weatherMessage.id }, null, 2)}\n`
  );
  console.log(`Updated daily weather for ${date} in ${WEATHER_CHANNEL_ID}.`);
}

async function restoreWeatherMessage() {
  const { date } = getLocalDateTime();
  if (!savedWeatherMessage || savedWeatherMessage.date !== date) return;

  try {
    const channel = await getWeatherChannel();
    if (typeof channel.messages?.fetch !== 'function') {
      throw new Error(`Weather channel ${WEATHER_CHANNEL_ID} cannot fetch messages.`);
    }
    weatherMessage = await channel.messages.fetch(savedWeatherMessage.messageId);
    weatherMessageDate = savedWeatherMessage.date;
    lastWeatherPostDate = savedWeatherMessage.date;
  } catch (error) {
    console.error('Failed to restore the saved weather message:', error);
  }
}

async function refreshWeatherMessage() {
  if (weatherPostInProgress || !weatherMessage) return;

  const { date } = getLocalDateTime();
  if (weatherMessageDate !== date) return;

  weatherPostInProgress = true;
  try {
    await updateWeatherMessage();
  } catch (error) {
    console.error('Failed to refresh current weather:', error);
  } finally {
    weatherPostInProgress = false;
  }
}

async function checkWeatherSchedule() {
  if (weatherPostInProgress) return;

  const { date, time } = getLocalDateTime();
  if (time < WEATHER_POST_TIME) return;

  weatherPostInProgress = true;
  try {
    if (lastWeatherPostDate !== date) {
      try {
        await updateWeatherMessage();
      } catch (error) {
        console.error('Failed to post daily weather:', error);
      }
    }

    if (lastCityOfDayDate !== date) {
      try {
        await postCityOfTheDay(date);
      } catch (error) {
        console.error('Failed to post city of the day:', error);
      }
    }
  } finally {
    weatherPostInProgress = false;
  }
}

function logMemoryUsage() {
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  console.log(
    `Memory usage: RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB`
  );
}

async function initializeWordleStats() {
  try {
    await restoreWordleStatsMessage();
    await refreshWordleStats();
  } catch (error) {
    console.error('Failed to initialize Wordle stats:', error);
  }
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void (async () => {
    void initializeWordleStats();
    await restoreWeatherMessage();
    await refreshWeatherMessage();
    await checkWeatherSchedule();

    const weatherScheduleInterval = setInterval(() => {
      void checkWeatherSchedule();
    }, 30_000);
    weatherScheduleInterval.unref();

    const weatherRefreshInterval = setInterval(() => {
      void refreshWeatherMessage();
    }, 60 * 60 * 1000);
    weatherRefreshInterval.unref();
  })();
});

client.on(Events.MessageCreate, message => {
  if (isWordleResultsMessage(message)) scheduleWordleStatsRefresh();
});

client.on(Events.MessageUpdate, (before, after) => {
  if (isWordleResultsMessage(before) || isWordleResultsMessage(after)) {
    scheduleWordleStatsRefresh();
  }
});

client.on(Events.MessageDelete, message => {
  if (message.channelId === WORDLE_SOURCE_CHANNEL_ID) scheduleWordleStatsRefresh();
});

client.on(Events.Error, error => {
  console.error('Discord client error:', error);
});

async function start() {
  if (!process.env.DISCORD_TOKEN) {
    throw new Error('DISCORD_TOKEN is required to connect the bot to Discord.');
  }

  await client.login(process.env.DISCORD_TOKEN);
  logMemoryUsage();
  const memoryLogInterval = setInterval(logMemoryUsage, 60_000);
  memoryLogInterval.unref();
  server.listen(PORT, () => {
    console.log('Listening on port', PORT);
  });
}

start().catch(error => {
  console.error('Failed to start Discord bot:', error);
  process.exitCode = 1;
});

server.on('error', error => {
  console.error('HTTP server error:', error);
  client.destroy();
  process.exitCode = 1;
});
