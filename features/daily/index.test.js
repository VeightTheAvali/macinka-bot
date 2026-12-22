import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { flushJsonState } from '../../lib/json-state.js';
import { createFurPointsFeature } from '../fur-points/index.js';
import { createTestPlayer, createTestPoints } from '../fur-points/testing.js';
import { createDailyFeature, previousDate } from './index.js';

async function setup(rewards = { daily: 10 }) {
  const { dir } = await createTestPoints({});
  const clock = { now: Date.UTC(2026, 11, 22, 12) };
  const furPoints = await createFurPointsFeature({}, { statePath: join(dir, 'points.json'), rewards, now: () => clock.now });
  const make = async () => createTestPlayer(await createDailyFeature({}, { furPoints, statePath: join(dir, 'daily.json'), now: () => clock.now }));
  return { furPoints, clock, make };
}

test('pays once a day, more for days in a row, and starts over after a missed day', async () => {
  const { furPoints, clock, make } = await setup();
  let { command } = await make();
  assert.match((await command('daily')).content, /got \*\*10\*\*.*\n.*Streak: \*\*1\*\* day\. Come back tomorrow for \*\*12\*\*/);
  assert.match((await command('daily')).content, /already claimed/);
  await flushJsonState();
  ({ command } = await make());
  assert.match((await command('daily')).content, /already claimed/, 'after a restart too');
  for (let day = 2; day <= 8; day += 1) {
    clock.now += 86_400_000;
    assert.match((await command('daily')).content, new RegExp(`got \\*\\*${Math.min(10 + (day - 1) * 2, 22)}\\*\\*[^]*Streak: \\*\\*${day}\\*\\*`));
  }
  assert.equal(furPoints.balance('a'), 10 + 12 + 14 + 16 + 18 + 20 + 22 + 22);
  clock.now += 2 * 86_400_000;
  assert.match((await command('daily')).content, /Streak: \*\*1\*\*/);
  await flushJsonState();
});

test('two claims at the same moment pay once, and 0 turns it off', async () => {
  const { furPoints, make } = await setup();
  const { command } = await make();
  await Promise.all([command('daily'), command('daily')]);
  assert.equal(furPoints.balance('a'), 10);
  const off = await setup({ daily: 0 });
  assert.match((await (await off.make()).command('daily')).content, /no daily bonus/);
  assert.equal(previousDate('2027-01-01'), '2026-12-31');
  await flushJsonState();
});
