import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDailyStore } from './daily.js';
import { applyGuess, createGame } from './game.js';

const NAMES = ['Roxy', 'Zip', 'Nova'];
const tempPath = () => join(mkdtempSync(join(tmpdir(), 'furdle-daily-')), 'daily.json');

test('everyone gets the same name, and it survives a restart', async () => {
  const path = tempPath();
  const first = await createDailyStore({ path, getDate: () => '2026-12-12' });
  const name = (await first.today(NAMES)).name;
  // A new store reading the same file, with a random pick that would choose something else.
  const restarted = await createDailyStore({ path, getDate: () => '2026-12-12', random: () => 0.99 });
  assert.equal((await restarted.today(NAMES)).name, name);
});

test('a new day picks a different name and remembers the old one', async () => {
  const path = tempPath();
  let date = '2026-12-12';
  for (const random of [() => 0, () => 0.5, () => 0.99]) {
    const store = await createDailyStore({ path, getDate: () => date, random });
    const yesterday = (await store.today(NAMES)).name;
    date = `${date.slice(0, 8)}${Number(date.slice(8)) + 1}`;
    const next = await (await createDailyStore({ path, getDate: () => date, random })).today(NAMES);
    assert.notEqual(next.name, yesterday);
    assert.equal(next.previousName, yesterday);
    assert.deepEqual(next.players, {});
  }
});

test('guesses are saved and rebuilt after a restart', async () => {
  const path = tempPath();
  const getDate = () => '2026-12-12';
  const store = await createDailyStore({ path, getDate });
  const answer = (await store.today(NAMES)).name;
  const game = createGame(answer);
  applyGuess(game, 'ZZZZ');
  await store.saveGame(NAMES, 'user1', game);

  const restarted = await createDailyStore({ path, getDate });
  const loaded = await restarted.getGame(NAMES, 'user1');
  assert.equal(loaded.answer, game.answer);
  assert.equal(loaded.guesses.length, 1);
  assert.equal(await restarted.getGame(NAMES, 'user2'), null);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).date, '2026-12-12');
});

test('with a single name the same name can repeat', async () => {
  const store = await createDailyStore({ path: tempPath(), getDate: () => 'a' });
  await store.today(['Only']);
  const nextDay = await createDailyStore({ path: tempPath(), getDate: () => 'b' });
  assert.equal((await nextDay.today(['Only'])).name, 'Only');
});

test('cycles through every name without repeating before starting a new bag', async () => {
  const path = tempPath();
  const seen = [];
  for (let day = 1; day <= 3; day += 1) {
    const store = await createDailyStore({
      path,
      getDate: () => `2026-12-0${day}`,
      random: () => 0,
    });
    const entry = await store.today(NAMES);
    assert.equal(entry.dayNumber, day);
    seen.push(entry.name);
  }
  assert.deepEqual(seen, ['Roxy', 'Zip', 'Nova']);

  // Day 4 resets the bag and still avoids yesterday's name ('Nova').
  const day4 = await (await createDailyStore({
    path,
    getDate: () => '2026-12-04',
    random: () => 0.99,
  })).today(NAMES);
  assert.equal(day4.dayNumber, 4);
  assert.notEqual(day4.name, 'Nova');
});

test('tracks personal stats, streaks, leaderboard, and daily summary', async () => {
  const path = tempPath();
  let date = '2026-12-10';
  let time = 1_000_000;
  const store = await createDailyStore({
    path,
    getDate: () => date,
    random: () => 0,
    now: () => time,
  });

  // Day 1: user1 solves in 1 guess (15s), user2 solves in 2 guesses (5s).
  const day1 = await store.today(NAMES);
  const g1 = createGame(day1.name);
  await store.saveGame(NAMES, 'user1', g1);
  time += 15_000;
  applyGuess(g1, day1.name);
  await store.saveGame(NAMES, 'user1', g1);

  const g2 = createGame(day1.name);
  await store.saveGame(NAMES, 'user2', g2);
  time += 5_000;
  applyGuess(g2, 'ZZZZ');
  applyGuess(g2, day1.name);
  await store.saveGame(NAMES, 'user2', g2);

  const summary = await store.getDailySummary(NAMES);
  assert.equal(summary.dayNumber, 1);
  assert.equal(summary.solvedCount, 2);
  assert.deepEqual(summary.fastestSolver, { userId: 'user2', durationMs: 5_000 });

  // Day 2: user1 wins again (streak 2), user2 gives up (streak 0).
  date = '2026-12-11';
  const day2 = await store.today(NAMES);
  const g1d2 = createGame(day2.name);
  applyGuess(g1d2, day2.name);
  await store.saveGame(NAMES, 'user1', g1d2);

  const g2d2 = createGame(day2.name);
  g2d2.status = 'lost';
  g2d2.gaveUp = true;
  await store.saveGame(NAMES, 'user2', g2d2);

  const u1 = store.getUserStats('user1');
  assert.equal(u1.played, 2);
  assert.equal(u1.won, 2);
  assert.equal(u1.winRate, 100);
  assert.equal(u1.currentStreak, 2);
  assert.equal(u1.maxStreak, 2);
  assert.equal(u1.averageGuesses, 1);
  assert.deepEqual(u1.distribution, [2, 0, 0, 0, 0, 0]);

  const u2 = store.getUserStats('user2');
  assert.equal(u2.played, 2);
  assert.equal(u2.won, 1);
  assert.equal(u2.winRate, 50);
  assert.equal(u2.currentStreak, 0);
  assert.equal(u2.maxStreak, 1);

  const board = store.getLeaderboard();
  assert.deepEqual(board.map(row => row.userId), ['user1', 'user2']);
});
