import { CHANNELS, WEATHER_POST_TIME } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { WEATHER_CITIES } from './cities.js';
import { createWeatherEmbed } from './embed.js';
import { getCityForecast } from './forecast.js';

const WEATHER_CHANNEL_ID = CHANNELS.weather;
const WEATHER_STATE_PATH = new URL('../../.weather-message.json', import.meta.url);

export async function createWeatherFeature(client) {
  let lastWeatherPostDate = '';
  let weatherPostInProgress = false;
  let weatherMessage = null;
  let weatherMessageDate = '';

  const savedWeatherMessage = await loadWeatherMessageState();

  async function loadWeatherMessageState() {
    const state = await readJsonState(WEATHER_STATE_PATH);
    if (state && (typeof state.date !== 'string' || typeof state.messageId !== 'string')) {
      throw new Error('Saved weather message state must include a date and messageId.');
    }
    return state;
  }

  async function getWeatherChannel() {
    return getTextChannel(client, WEATHER_CHANNEL_ID, 'Weather');
  }

  async function updateWeatherMessage() {
    const forecasts = await Promise.all(WEATHER_CITIES.map(getCityForecast));
    const date = forecasts[0].date;
    if (forecasts.some(forecast => forecast.date !== date)) {
      throw new Error('Open-Meteo returned forecasts for different dates.');
    }

    const embed = createWeatherEmbed(date, forecasts);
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
    await writeJsonState(WEATHER_STATE_PATH, { date, messageId: weatherMessage.id });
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

  async function checkSchedule() {
    if (weatherPostInProgress) return;

    const { date, time } = getLocalDateTime();
    if (time < WEATHER_POST_TIME || lastWeatherPostDate === date) return;

    weatherPostInProgress = true;
    try {
      await updateWeatherMessage();
    } catch (error) {
      console.error('Failed to post daily weather:', error);
    } finally {
      weatherPostInProgress = false;
    }
  }

  return {
    restore: restoreWeatherMessage,
    refresh: refreshWeatherMessage,
    checkSchedule,
  };
}
