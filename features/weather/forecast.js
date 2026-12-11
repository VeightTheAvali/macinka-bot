import { WEATHER_TIMEZONE } from '../../lib/config.js';

export async function getCityForecast(city) {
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
