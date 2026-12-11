import { WEATHER_TIMEZONE } from './config.js';

const scheduleFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WEATHER_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function getLocalDateTime(when = new Date()) {
  const parts = Object.fromEntries(
    scheduleFormatter.formatToParts(new Date(when)).map(({ type, value }) => [type, value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}
