import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { applyGuess, createGame, normalizeName, pickName } from './game.js';

// Saved to disk so a restart keeps the same name and everyone's guesses for the day:
// { date, name, previousName, players: { [userId]: { guesses: [...], gaveUp } } }
export async function createDailyStore({ path, getDate, random = Math.random }) {
  let state = await readJsonState(path);
  if (state && (typeof state.date !== 'string' || typeof state.name !== 'string')) {
    throw new Error('Saved Furdle daily state must include a date and a name.');
  }
  let writeQueue = Promise.resolve();

  function persist() {
    const snapshot = structuredClone(state);
    const write = writeQueue.then(() => writeJsonState(path, snapshot));
    writeQueue = write.catch(() => {});
    return write;
  }

  // Starts a new day when the date changed: a different name from yesterday's, no old games.
  async function today(names) {
    const date = getDate();
    if (state?.date === date) return state;

    const previousName = state?.name ?? null;
    const others = names.filter(name => normalizeName(name) !== normalizeName(previousName ?? ''));
    state = {
      date,
      name: pickName(others.length ? others : names, random),
      previousName,
      players: {},
    };
    await persist();
    return state;
  }

  // Rebuilds a player's game from the saved guesses, or returns null when they have not started.
  async function getGame(names, userId) {
    const day = await today(names);
    const saved = day.players[userId];
    if (!saved) return null;
    const game = createGame(day.name);
    for (const guess of saved.guesses) applyGuess(game, guess);
    if (saved.gaveUp) {
      game.status = 'lost';
      game.gaveUp = true;
    }
    return game;
  }

  async function saveGame(names, userId, game) {
    const day = await today(names);
    day.players[userId] = {
      guesses: game.guesses.map(({ word }) => word),
      gaveUp: game.gaveUp === true,
    };
    await persist();
  }

  return { today, getGame, saveGame };
}
