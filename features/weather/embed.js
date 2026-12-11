import { EmbedBuilder } from 'discord.js';
import { WEATHER_TIMEZONE } from '../../lib/config.js';
import { getLocalDateTime } from '../../lib/time.js';
import { weatherDescriptions } from './descriptions.js';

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

export function createWeatherEmbed(date, forecasts) {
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

  return embed;
}
