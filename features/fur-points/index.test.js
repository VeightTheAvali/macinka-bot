import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { solvedWordleResults } from '../wordle/index.js';
import { createFurPointsFeature } from './index.js';

const rewards = { furdle: 10, wordle: 5, trivia: 3 };

async function setup() {
  const statePath = join(mkdtempSync(join(tmpdir(), 'fur-')), 'state.json');
  const clock = { now: Date.UTC(2026, 11, 17) };
  const make = () => createFurPointsFeature({}, { statePath, rewards, now: () => clock.now });
  return { feature: await make(), make, clock };
}

test('rewards each member once per puzzle and keeps balances across restarts', async () => {
  const { feature, make } = await setup();
  assert.equal(await feature.award('furdle', '2026-12-17', 'a'), 10);
  assert.equal(await feature.award('furdle', '2026-12-17', 'a'), 0, 'no duplicate reward');
  assert.equal(await feature.award('furdle', '2026-12-18', 'a'), 10);
  assert.equal(await feature.award('wordle', '2026-12-17', 'a'), 5);
  assert.equal(await feature.award('trivia', '2026-12-17', 'b'), 3);
  assert.equal(await feature.award('unknown', '2026-12-17', 'b'), 0);
  const restarted = await make();
  assert.equal(restarted.balance('a'), 25);
  assert.equal(await restarted.award('wordle', '2026-12-17', 'a'), 0);
  assert.deepEqual(restarted.leaderboard(), [['a', 25], ['b', 3]]);
});

test('concurrent awards for the same puzzle only pay once', async () => {
  const { feature } = await setup();
  const results = await Promise.all([1, 2, 3].map(() => feature.award('trivia', 'd', 'a')));
  assert.deepEqual(results.sort(), [0, 0, 3]);
  assert.equal(feature.balance('a'), 3);
});

test('only solved Wordle results earn points, keyed by the puzzle day', () => {
  const result = {
    createdTimestamp: Date.UTC(2026, 11, 17, 8),
    content: '👑 3/6: <@1> <@2>\n4/6: <@3>\nX/6: <@4>',
  };
  assert.deepEqual(solvedWordleResults(result, 'Europe/Prague'), [
    { userId: '1', puzzleId: '2026-12-16' },
    { userId: '2', puzzleId: '2026-12-16' },
    { userId: '3', puzzleId: '2026-12-16' },
  ]);
  assert.deepEqual(solvedWordleResults(null), []);
});

test('/furpoints balance and leaderboard reply', async () => {
  const { feature } = await setup();
  await feature.award('furdle', 'd', 'a');
  const replies = [];
  const run = subcommand => feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'furpoints',
    user: { id: 'a' },
    options: { getSubcommand: () => subcommand, getUser: () => null },
    reply: async payload => replies.push(payload),
  });
  run('balance');
  run('leaderboard');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(replies[0].content, /You have \*\*10\*\* Fur Points/);
  assert.match(replies[1].embeds[0].data.description, /<@a> — \*\*10\*\*/);
});
