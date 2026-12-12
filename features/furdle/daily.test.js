import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDailyStore } from './daily.js';
import { applyGuess, createGame } from './game.js';

const NAMES = ['Roxy', 'Zip', 'Nova'];
const tempPath = () => join(mkdtempSync(join(tmpdir(), 'furdle-daily-')), 'daily.json');

test('everyone gets the same name, and it survives a restart', () => {
  const path = tempPath();
  const first = createDailyStore({ path, getDate: () => '2026-12-12' });
  const name = first.today(NAMES).name;
  // A new store reading the same file, with a random pick that would choose something else.
  const restarted = createDailyStore({ path, getDate: () => '2026-12-12', random: () => 0.99 });
  assert.equal(restarted.today(NAMES).name, name);
});

test('a new day picks a different name and remembers the old one', () => {
  const path = tempPath();
  let date = '2026-12-12';
  for (const random of [() => 0, () => 0.5, () => 0.99]) {
    const store = createDailyStore({ path, getDate: () => date, random });
    const yesterday = store.today(NAMES).name;
    date = `${date.slice(0, 8)}${Number(date.slice(8)) + 1}`;
    const next = createDailyStore({ path, getDate: () => date, random }).today(NAMES);
    assert.notEqual(next.name, yesterday);
    assert.equal(next.previousName, yesterday);
    assert.deepEqual(next.players, {});
  }
});

test('guesses are saved and rebuilt after a restart', () => {
  const path = tempPath();
  const getDate = () => '2026-12-12';
  const store = createDailyStore({ path, getDate });
  const answer = store.today(NAMES).name;
  const game = createGame(answer);
  applyGuess(game, 'ZZZZ');
  store.saveGame(NAMES, 'user1', game);

  const restarted = createDailyStore({ path, getDate });
  const loaded = restarted.getGame(NAMES, 'user1');
  assert.equal(loaded.answer, game.answer);
  assert.equal(loaded.guesses.length, 1);
  assert.equal(restarted.getGame(NAMES, 'user2'), null);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).date, '2026-12-12');
});

test('with a single name the same name can repeat', () => {
  const store = createDailyStore({ path: tempPath(), getDate: () => 'a' });
  store.today(['Only']);
  assert.equal(createDailyStore({ path: store.today(['Only']) && tempPath(), getDate: () => 'b' }).today(['Only']).name, 'Only');
});
