import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { MAX_GUESSES, applyGuess, createGame, normalizeName, pickName } from './game.js';

function previousDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''));
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function emptyStats() {
  return {
    played: 0,
    won: 0,
    currentStreak: 0,
    maxStreak: 0,
    lastPlayedDate: null,
    lastWonDate: null,
    distribution: Array(MAX_GUESSES).fill(0),
    totalGuesses: 0,
  };
}

function normalizeUserStats(raw) {
  const base = emptyStats();
  if (!raw || typeof raw !== 'object') return base;
  const distribution = Array.isArray(raw.distribution) && raw.distribution.length === MAX_GUESSES
    ? raw.distribution.map(value => (Number.isInteger(value) && value >= 0 ? value : 0))
    : base.distribution;
  return {
    played: Number.isInteger(raw.played) && raw.played >= 0 ? raw.played : 0,
    won: Number.isInteger(raw.won) && raw.won >= 0 ? raw.won : 0,
    currentStreak: Number.isInteger(raw.currentStreak) && raw.currentStreak >= 0 ? raw.currentStreak : 0,
    maxStreak: Number.isInteger(raw.maxStreak) && raw.maxStreak >= 0 ? raw.maxStreak : 0,
    lastPlayedDate: typeof raw.lastPlayedDate === 'string' ? raw.lastPlayedDate : null,
    lastWonDate: typeof raw.lastWonDate === 'string' ? raw.lastWonDate : null,
    distribution,
    totalGuesses: Number.isInteger(raw.totalGuesses) && raw.totalGuesses >= 0 ? raw.totalGuesses : 0,
  };
}

function effectiveCurrentStreak(entry, todayDate) {
  if (!entry.currentStreak || !entry.lastWonDate) return 0;
  if (entry.lastWonDate === todayDate) return entry.currentStreak;
  const yesterday = previousDate(todayDate);
  if (yesterday && entry.lastWonDate === yesterday) return entry.currentStreak;
  return 0;
}

// Saved to disk so a restart keeps the same name, cycle bag, stats and everyone's guesses for the day:
// { date, dayNumber, name, previousName, usedNames: [...], players: { [userId]: { guesses, gaveUp, startedAt, finishedAt } }, stats: { [userId]: {...} } }
export async function createDailyStore({ path, getDate, random = Math.random, now = () => Date.now() }) {
  let state = await readJsonState(path);
  if (state && (typeof state.date !== 'string' || typeof state.name !== 'string')) {
    throw new Error('Saved Furdle daily state must include a date and a name.');
  }
  if (state) {
    if (!Number.isInteger(state.dayNumber) || state.dayNumber < 1) state.dayNumber = 1;
    if (!Array.isArray(state.usedNames)) {
      state.usedNames = state.name ? [normalizeName(state.name)] : [];
    }
    if (!state.players || typeof state.players !== 'object') state.players = {};
    if (!state.stats || typeof state.stats !== 'object') state.stats = {};
  }
  let writeQueue = Promise.resolve();

  function persist() {
    const snapshot = structuredClone(state);
    const write = writeQueue.then(() => writeJsonState(path, snapshot));
    writeQueue = write.catch(() => {});
    return write;
  }

  // Starts a new day when the date changed: picks from unused names in the cycle bag
  // so names do not repeat until every name has had a turn.
  async function today(names) {
    const date = getDate();
    if (state?.date === date) return state;

    const previousName = state?.name ?? null;
    const prevKey = previousName ? normalizeName(previousName) : null;
    let usedNames = Array.isArray(state?.usedNames)
      ? [...state.usedNames]
      : (prevKey ? [prevKey] : []);
    const usedSet = new Set(usedNames);
    let pool = names.filter(name => !usedSet.has(normalizeName(name)));

    if (pool.length === 0) {
      usedNames = [];
      const others = prevKey ? names.filter(name => normalizeName(name) !== prevKey) : names;
      pool = others.length ? others : names;
    }

    const picked = pickName(pool, random);
    const pickedKey = normalizeName(picked);
    if (!usedNames.includes(pickedKey)) usedNames.push(pickedKey);

    state = {
      date,
      dayNumber: state ? state.dayNumber + 1 : 1,
      name: picked,
      previousName,
      usedNames,
      players: {},
      stats: state?.stats && typeof state.stats === 'object' ? state.stats : {},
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

  function recordCompletedGame(day, userId, game) {
    const entry = normalizeUserStats(day.stats[userId]);
    if (entry.lastPlayedDate === day.date) return;

    entry.played += 1;
    entry.lastPlayedDate = day.date;
    if (game.status === 'won') {
      entry.won += 1;
      const yesterday = previousDate(day.date);
      entry.currentStreak = yesterday && entry.lastWonDate === yesterday
        ? entry.currentStreak + 1
        : 1;
      entry.maxStreak = Math.max(entry.maxStreak, entry.currentStreak);
      entry.lastWonDate = day.date;
      const index = Math.min(Math.max(game.guesses.length - 1, 0), MAX_GUESSES - 1);
      entry.distribution[index] += 1;
      entry.totalGuesses += game.guesses.length;
    } else {
      entry.currentStreak = 0;
    }
    day.stats[userId] = entry;
  }

  async function saveGame(names, userId, game) {
    const day = await today(names);
    const existing = day.players[userId];
    const timestamp = now();
    const startedAt = typeof existing?.startedAt === 'number' ? existing.startedAt : timestamp;
    let finishedAt = typeof existing?.finishedAt === 'number' ? existing.finishedAt : null;

    if (game.status !== 'playing' && finishedAt === null) {
      finishedAt = timestamp;
      recordCompletedGame(day, userId, game);
    }

    day.players[userId] = {
      guesses: game.guesses.map(({ word }) => word),
      gaveUp: game.gaveUp === true,
      startedAt,
      finishedAt,
    };
    await persist();
  }

  async function getDailySummary(names) {
    const day = await today(names);
    const answerKey = normalizeName(day.name);
    let solvedCount = 0;
    let totalFinished = 0;
    let fastestSolver = null;

    for (const [userId, player] of Object.entries(day.players)) {
      const guesses = Array.isArray(player?.guesses) ? player.guesses : [];
      const solved = !player?.gaveUp && guesses.length > 0 && guesses.at(-1) === answerKey;
      const finished = solved || player?.gaveUp === true || guesses.length >= MAX_GUESSES;
      if (finished) totalFinished += 1;
      if (!solved) continue;
      solvedCount += 1;
      if (typeof player.startedAt === 'number' && typeof player.finishedAt === 'number') {
        const durationMs = Math.max(0, player.finishedAt - player.startedAt);
        if (!fastestSolver || durationMs < fastestSolver.durationMs) {
          fastestSolver = { userId, durationMs };
        }
      }
    }

    return { dayNumber: day.dayNumber, solvedCount, totalFinished, fastestSolver };
  }

  function getUserStats(userId) {
    const raw = state?.stats?.[userId];
    if (!raw) return null;
    const entry = normalizeUserStats(raw);
    const todayDate = getDate();
    return {
      ...entry,
      currentStreak: effectiveCurrentStreak(entry, todayDate),
      winRate: entry.played > 0 ? Math.round((entry.won / entry.played) * 100) : 0,
      averageGuesses: entry.won > 0 ? entry.totalGuesses / entry.won : null,
    };
  }

  function getLeaderboard(limit = 10) {
    const allStats = state?.stats && typeof state.stats === 'object' ? state.stats : {};
    const todayDate = getDate();
    return Object.entries(allStats)
      .map(([userId, raw]) => {
        const entry = normalizeUserStats(raw);
        return {
          userId,
          ...entry,
          currentStreak: effectiveCurrentStreak(entry, todayDate),
          winRate: entry.played > 0 ? Math.round((entry.won / entry.played) * 100) : 0,
          averageGuesses: entry.won > 0 ? entry.totalGuesses / entry.won : null,
        };
      })
      .filter(entry => entry.played > 0)
      .sort((a, b) => (
        b.won - a.won
        || b.winRate - a.winRate
        || (a.averageGuesses ?? Infinity) - (b.averageGuesses ?? Infinity)
        || b.maxStreak - a.maxStreak
        || a.userId.localeCompare(b.userId)
      ))
      .slice(0, limit);
  }

  return { today, getGame, saveGame, getDailySummary, getUserStats, getLeaderboard };
}
