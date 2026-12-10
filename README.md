# Daily weather Discord bot

This bot posts a daily forecast from [Open-Meteo](https://open-meteo.com/) as a formatted Discord embed in channel `1580581733655642142`, then edits that same message hourly with updated current conditions. Each city includes current temperature, feels-like temperature, humidity, wind speed, today's high/low, weather description, precipitation chance, UV index, sunrise, and sunset. The city list is in `weather-cities.json`; edit the names and coordinates there to add, remove, or change cities.

## Setup

1. Install Node.js 18 or newer.
2. Set `DISCORD_TOKEN` in the local `.env` file.
3. Add the bot to the server and allow it to view and send messages in the weather channel.
4. Run `npm install`, then `npm start`.

The bot posts at 08:00 in the `Europe/Prague` timezone by default. Set `WEATHER_POST_TIME` (`HH:MM`) and `WEATHER_TIMEZONE` in `.env` to change the schedule. If the bot starts after the scheduled time, it posts that day's forecast on startup. Its message ID is stored locally in `.weather-message.json` so hourly edits can resume after a restart. Keep the process running for the daily schedule and hourly refreshes.

The bot also listens on port `3000` by default (or the `PORT` environment variable) and returns a health response at `/`. Memory usage is printed at startup and once per minute.
