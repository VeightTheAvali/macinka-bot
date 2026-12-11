# Daily weather Discord bot

This bot posts a daily forecast from [Open-Meteo](https://open-meteo.com/) as a formatted Discord embed in channel `1580581733655642142`, then edits that same message hourly with updated current conditions. It also randomly selects a populated place from the 31,793-place [GeoNames-backed city dataset](https://randomapi.dev/apis/cities) and posts its Wikipedia summary in channel `1580603022025818312`. Each city in the weather list includes current temperature, feels-like temperature, humidity, wind speed, today's high/low, weather description, precipitation chance, UV index, sunrise, and sunset. Edit `features/weather/cities.json` to adjust the weather locations; the City of the Day is chosen independently.

## Setup

1. Install Node.js 18 or newer.
2. Set `DISCORD_TOKEN` in the local `.env` file.
3. Add the bot to the server and configure the required channel permissions and intents below.
4. Run `npm install`, then `npm start`.

The bot posts at 08:00 in the `Europe/Prague` timezone by default. The City of the Day posts at the same time. Set `WEATHER_POST_TIME` (`HH:MM`) and `WEATHER_TIMEZONE` in `.env` to change the schedule. If the bot starts after the scheduled time, it posts that day's messages on startup. The weather message ID is stored locally in `.weather-message.json` so hourly edits can resume after a restart; the daily spotlight date is saved in `.city-of-day-state.json` to avoid duplicate posts. The City of the Day embed links to its Wikipedia article and includes GeoNames and Wikipedia attribution.

The bot also listens on port `3000` by default (or the `PORT` environment variable) and returns a health response at `/`. Memory usage is printed at startup and once per minute, and posted to channel `1553147882520051722` at startup and every five minutes.

## Project layout

- `app.js`: Discord client, event wiring and login.
- `features/`: one folder per feature (`weather`, `city-of-day`, `wordle`).
- `lib/`: shared helpers (config, time, saved state, health server, memory logging).

## Wordle stats

The bot reads daily result summaries from channel `1549771540214849599` and keeps one pinned stats embed updated in channel `1580642759772217354`. Found results are saved in `.wordle-stats-cache.json` with the time of the last update, so after a restart only newer messages are read. Edits and deletions made while the bot is offline are not noticed; delete that file to rescan everything. It refreshes on startup and when a result message is created, edited, or deleted. On first startup it posts a loading message before scanning history and logs progress for every 1,000 source messages. Anyone can run `/mystats` to see their own stats and guess chart in a reply only they can see. Members with the `Developer` role can run `/devstats` to see the saved stats and download the cache file. The pinned board hides players whose last game is more than 7 days old; `/mystats` still works for them. Result lines must include a score (`1/6` through `6/6` or `X/6`) followed by Discord user mentions; the bot calculates games, wins and win rate, average guesses on wins, guess distribution, and current/best streaks.

Enable the **Message Content Intent** for the bot in the Discord Developer Portal. Give it **View Channel** and **Read Message History** in the source channel. In the output channel, allow **View Channel**, **Read Message History**, **Send Messages**, **Embed Links**, and **Manage Messages** so it can create, edit, and pin the stats message. The pinned message ID is stored in `.wordle-stats-state.json`.
