import { CHANNELS, WEATHER_POST_TIME } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { createCityEmbed } from './embed.js';
import { getRandomCitySpotlight } from './sources.js';

const CITY_OF_DAY_CHANNEL_ID = CHANNELS.cityOfDay;
const CITY_OF_DAY_STATE_PATH = new URL('../../.city-of-day-state.json', import.meta.url);

export async function createCityOfDayFeature(client) {
  let lastCityOfDayDate = (await loadCityOfDayState())?.date || '';
  let cityPostInProgress = false;

  async function loadCityOfDayState() {
    const state = await readJsonState(CITY_OF_DAY_STATE_PATH);
    if (state && typeof state.date !== 'string') {
      throw new Error('Saved city-of-the-day state must include a date.');
    }
    return state;
  }

  async function postCityOfTheDay(date) {
    const { city, summary } = await getRandomCitySpotlight();
    const embed = createCityEmbed(date, city, summary);
    const channel = await getTextChannel(client, CITY_OF_DAY_CHANNEL_ID, 'City-of-the-day');

    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
    lastCityOfDayDate = date;
    await writeJsonState(CITY_OF_DAY_STATE_PATH, { date, city: city.name });
    console.log(`Posted ${city.name} as city of the day to ${CITY_OF_DAY_CHANNEL_ID}.`);
  }

  async function checkSchedule() {
    if (cityPostInProgress) return;

    const { date, time } = getLocalDateTime();
    if (time < WEATHER_POST_TIME || lastCityOfDayDate === date) return;

    cityPostInProgress = true;
    try {
      await postCityOfTheDay(date);
    } catch (error) {
      console.error('Failed to post city of the day:', error);
    } finally {
      cityPostInProgress = false;
    }
  }

  return { checkSchedule };
}
