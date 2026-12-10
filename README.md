# Daily weather Discord bot

This bot posts a daily forecast from [Open-Meteo](https://open-meteo.com/) as a formatted Discord embed in channel `1580581733655642142`, then edits that same message hourly with updated current conditions. It also randomly selects a populated place from the 31,793-place [GeoNames-backed city dataset](https://randomapi.dev/apis/cities) and posts its Wikipedia summary in channel `1580603022025818312`. Each city in the weather list includes current temperature, feels-like temperature, humidity, wind speed, today's high/low, weather description, precipitation chance, UV index, sunrise, and sunset. Edit `weather-cities.json` to adjust the weather locations; the City of the Day is chosen independently.

## Setup

1. Install Node.js 18 or newer.
2. Set `DISCORD_TOKEN` in the local `.env` file.
3. Add the bot to the server and allow it to view and send messages in both channels.
4. Run `npm install`, then `npm start`.

The bot posts at 08:00 in the `Europe/Prague` timezone by default. The City of the Day posts at the same time. Set `WEATHER_POST_TIME` (`HH:MM`) and `WEATHER_TIMEZONE` in `.env` to change the schedule. If the bot starts after the scheduled time, it posts that day's messages on startup. The weather message ID is stored locally in `.weather-message.json` so hourly edits can resume after a restart; the daily spotlight date is saved in `.city-of-day-state.json` to avoid duplicate posts. The City of the Day embed links to its Wikipedia article and includes GeoNames and Wikipedia attribution.

The bot also listens on port `3000` by default (or the `PORT` environment variable) and returns a health response at `/`. Memory usage is printed at startup and once per minute.
