import 'dotenv/config';

export const PORT = Number(process.env.PORT || 3000);
// Memory is posted to Discord only after it moves this many MB from the last posted value.
export const MEMORY_ALERT_MB = Number(process.env.MEMORY_ALERT_MB || 25);
export const WEATHER_POST_TIME = process.env.WEATHER_POST_TIME || '08:00';
export const WEATHER_TIMEZONE = process.env.WEATHER_TIMEZONE || 'Europe/Prague';

// Members with a role of this name can use /devstats.
export const DEVELOPER_ROLE_NAME = 'Developer';

export const CHANNELS = {
  weather: '1580581733655642142',
  cityOfDay: '1580603022025818312',
  wordleSource: '1549771540214849599',
  wordleOutput: '1580642759772217354',
  twitterOutput: '1581018461574799441',
  memoryUsage: '1553147882520051722',
  botStatus: '1581073727305682954',
  // Leave empty to use the first channel named like "bot-updates".
  botUpdates: '',
  // Leave empty to use the first channel named like "mod-log"; without one, nothing is logged.
  modLog: '',
};

export const ROLE_IDS = {
  topGooner: '1581072718457995296',
};

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(WEATHER_POST_TIME)) {
  throw new Error('WEATHER_POST_TIME must use 24-hour HH:MM format.');
}

if (!Number.isFinite(MEMORY_ALERT_MB) || MEMORY_ALERT_MB <= 0) {
  throw new Error('MEMORY_ALERT_MB must be a positive number of megabytes.');
}
