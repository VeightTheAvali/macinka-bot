import 'dotenv/config';

export const PORT = Number(process.env.PORT || 3000);
// Memory is posted to Discord only after it moves this many MB from the last posted value.
export const MEMORY_ALERT_MB = Number(process.env.MEMORY_ALERT_MB || 25);
export const WEATHER_POST_TIME = process.env.WEATHER_POST_TIME || '08:00';
export const TRIVIA_POST_TIME = process.env.TRIVIA_POST_TIME || '12:00';
export const WEATHER_TIMEZONE = process.env.WEATHER_TIMEZONE || 'Europe/Prague';

// How many 🔥 reactions (not counting the author's own) put a message on the quote board.
export const QUOTE_STAR_COUNT = Number(process.env.QUOTE_STAR_COUNT || 3);
// Reactions that count toward the quote board: 🔥 plus any comma-separated extras in
// QUOTE_EMOJI (unicode emoji, or a custom emoji's name or ID).
export const QUOTE_EMOJIS = ['🔥', ...(process.env.QUOTE_EMOJI || '').split(',').map(value => value.trim()).filter(Boolean)];
export const QUOTE_EXCLUDED_CATEGORY_ID = '1552611277946495117';

// NSFW roles are removed after this many days without messages, reactions or voice.
export const NSFW_INACTIVE_DAYS = Number(process.env.NSFW_INACTIVE_DAYS || 14);
// Members are DMed a warning this many days before removal (0 turns the warning off).
export const NSFW_WARN_DAYS = Number(process.env.NSFW_WARN_DAYS ?? 2);

// User limit for new temporary voice channels (0 = no limit).
export const VOICE_DEFAULT_LIMIT = Number(process.env.VOICE_DEFAULT_LIMIT || 0);

// Fur Points given once per member and puzzle for a solved Furdle, a solved
// (not failed) Wordle, and a correct daily Trivia answer, and once a day for /daily.
export const FUR_POINT_REWARDS = {
  furdle: Number(process.env.FUR_POINTS_FURDLE || 10),
  wordle: Number(process.env.FUR_POINTS_WORDLE || 5),
  trivia: Number(process.env.FUR_POINTS_TRIVIA || 5),
  // First day of a /daily streak; every day in a row after that adds a bit.
  daily: Number(process.env.FUR_POINTS_DAILY || 10),
};

// Most Fur Points one bet can put on the table.
export const FUR_POINTS_MAX_BET = Number(process.env.FUR_POINTS_MAX_BET || 1000);
// Percent of every bet lost against the bot that goes into the slots jackpot.
export const FUR_POINTS_JACKPOT_PERCENT = Number(process.env.FUR_POINTS_JACKPOT_PERCENT || 5);

// What things cost in /shop.
export const FUR_SHOP_PRICES = {
  color: Number(process.env.FUR_SHOP_COLOR || 500),
  nickname: Number(process.env.FUR_SHOP_NICKNAME || 300),
  title: Number(process.env.FUR_SHOP_TITLE || 200),
};

// Most disk space the /meme library can take on the bot's computer.
export const MEME_LIBRARY_MAX_MB = Number(process.env.MEME_LIBRARY_MAX_MB || 2048);
// Sites whose links Discord can't preview well, and the service that shows them instead.
// These services come and go; change one here or in .env and every saved meme uses the new one.
export const MEME_LINK_FIXERS = process.env.MEME_LINK_FIXERS
  || 'instagram.com=kkinstagram.com,tiktok.com=tnktok.com,reddit.com=vxreddit.com,twitter.com=fixupx.com,x.com=fixupx.com';

// Members with a role of this name can use /devstats.
export const DEVELOPER_ROLE_NAME = 'Developer';

export const COMMANDS = {
  restrictedAccess: 'nsfw-irl',
};

// /e621 only works in these channels (and threads inside them).
export const E621_CHANNEL_IDS = [
  '1549772534923395102',
  '1549772262985703604',
  '1549772502392250458',
  '1578090728804847747',
];

export const CHANNELS = {
  weather: '1580581733655642142',
  cityOfDay: '1580603022025818312',
  wordleSource: '1549771540214849599',
  wordleOutput: '1580642759772217354',
  twitterOutput: '1581018461574799441',
  adminAlerts: '1553147882520051722',
  restrictedAccessRequests: '1582135370659921950',
  restrictedAccess: '1578090728804847747',
  botStatus: '1581073727305682954',
  // Leave empty to use the first text channel named "birthday" or "birthdays".
  birthday: '1549771540214849599',
  // Leave empty to use the first channel named like "bot-updates".
  botUpdates: '1581073727305682954',
  // Leave empty to use the first channel named like "mod-log"; without one, nothing is logged.
  modLog: '1582135370659921950',
  // Leave empty to use the first channel named "citaty" (or "quotes").
  quotes: '',
  // Leave empty to use the first channel named "counting" or "pocitani".
  counting: '',
  // Leave empty to use the server's system channel, or the first channel named like "welcome" or "vitejte".
  welcome: '1549773366578126848',
  // Who left, was kicked or was banned; empty posts in the welcome channel.
  memberLeaves: '',
  trivia: '1582142170746593431',
  // Voice channel members join to get their own temporary channel; empty finds one
  // named like "Join to create" or "Vytvořit".
  voiceCreate: '',
};

export const ROLE_IDS = {
  topGooner: '1581072718457995296',
  // Optional role assigned to members on their birthday.
  birthday: '1582190317925441566',
  restrictedAccess: '1582437004434735256',
  // Self-assigned NSFW role removed after inactivity; empty finds the role named "gooner".
  nsfw: '1549772287958581388',
  restrictedAccessModerators: '1579959429317533736',
};

// Who can use /furpoints add, besides the server owner. Each entry is a role ID or a user ID.
export const FUR_POINTS_MANAGER_IDS = [
  '1580599617727500449',
  ROLE_IDS.restrictedAccessModerators,
];

// Who can use /furpoints chance, besides the server owner and members with the Administrator
// permission. Each entry is a role ID or a user ID.
export const WIN_CHANCE_MANAGER_IDS = ['1580599617727500449'];

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(WEATHER_POST_TIME)) {
  throw new Error('WEATHER_POST_TIME must use 24-hour HH:MM format.');
}

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(TRIVIA_POST_TIME)) {
  throw new Error('TRIVIA_POST_TIME must use 24-hour HH:MM format.');
}

if (!Number.isSafeInteger(QUOTE_STAR_COUNT) || QUOTE_STAR_COUNT < 3) {
  throw new Error('QUOTE_STAR_COUNT must be a whole number of at least 3.');
}

if (!Number.isSafeInteger(NSFW_INACTIVE_DAYS) || NSFW_INACTIVE_DAYS < 1) {
  throw new Error('NSFW_INACTIVE_DAYS must be a whole number of days, at least 1.');
}

if (!Number.isSafeInteger(NSFW_WARN_DAYS) || NSFW_WARN_DAYS < 0 || NSFW_WARN_DAYS >= NSFW_INACTIVE_DAYS) {
  throw new Error('NSFW_WARN_DAYS must be a whole number from 0 to NSFW_INACTIVE_DAYS - 1.');
}

if (!Number.isSafeInteger(VOICE_DEFAULT_LIMIT) || VOICE_DEFAULT_LIMIT < 0 || VOICE_DEFAULT_LIMIT > 99) {
  throw new Error('VOICE_DEFAULT_LIMIT must be a whole number from 0 to 99.');
}

for (const [source, points] of Object.entries(FUR_POINT_REWARDS)) {
  if (!Number.isSafeInteger(points) || points < 0) {
    throw new Error(`FUR_POINTS_${source.toUpperCase()} must be a whole number of at least 0.`);
  }
}

for (const [item, price] of Object.entries(FUR_SHOP_PRICES)) {
  if (!Number.isSafeInteger(price) || price < 1) {
    throw new Error(`FUR_SHOP_${item.toUpperCase()} must be a whole number of at least 1.`);
  }
}

if (!Number.isSafeInteger(FUR_POINTS_MAX_BET) || FUR_POINTS_MAX_BET < 1) {
  throw new Error('FUR_POINTS_MAX_BET must be a whole number of at least 1.');
}

if (!Number.isSafeInteger(FUR_POINTS_JACKPOT_PERCENT) || FUR_POINTS_JACKPOT_PERCENT < 0 || FUR_POINTS_JACKPOT_PERCENT > 100) {
  throw new Error('FUR_POINTS_JACKPOT_PERCENT must be a whole number from 0 to 100.');
}

if (!Number.isFinite(MEME_LIBRARY_MAX_MB) || MEME_LIBRARY_MAX_MB <= 0) {
  throw new Error('MEME_LIBRARY_MAX_MB must be a positive number of megabytes.');
}

if (!Number.isFinite(MEMORY_ALERT_MB) || MEMORY_ALERT_MB <= 0) {
  throw new Error('MEMORY_ALERT_MB must be a positive number of megabytes.');
}
