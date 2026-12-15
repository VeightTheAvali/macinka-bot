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
