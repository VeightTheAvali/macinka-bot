import { readFileSync } from 'node:fs';

export const WEATHER_CITIES = JSON.parse(
  readFileSync(new URL('./cities.json', import.meta.url), 'utf8')
);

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
  throw new Error('features/weather/cities.json must contain named cities with valid coordinates.');
}
