import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { flushJsonState } from '../../lib/json-state.js';
import { createFurPointsFeature } from '../fur-points/index.js';
import { createCasinoFeature } from './index.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casino-'));
  const furPoints = await createFurPointsFeature({}, { statePath: join(dir, 'fur.json') });
  const options = { furPoints, statePath: join(dir, 'casino.json'), jackpotPercent: 5, seed: 100 };
  const casino = await createCasinoFeature({}, options);
  await furPoints.add('a', 10_000);
  const round = (stake, payout, game = 'slots', userId = 'a') => {
    assert.ok(furPoints.hold(userId, stake));
    furPoints.settle(userId, stake, payout, game);
  };
  return { furPoints, casino, options, round };
}

test('a cut of every bet lost against the bot feeds the jackpot', async () => {
  const { casino, round, options } = await setup();
  assert.equal(casino.jackpot(), 100);
  round(200, 0, 'roulette');
  assert.equal(casino.jackpot(), 110);
  round(200, 400);
  round(200, 200);
  round(200, 0, 'coinflip');
  assert.equal(casino.jackpot(), 110, 'wins, pushes and bets between members add nothing');
  for (let i = 0; i < 20; i += 1) round(1, 0);
  assert.equal(casino.jackpot(), 111, 'small bets add up');
  await flushJsonState();
  const furPoints = await createFurPointsFeature({}, { statePath: `${options.statePath}.other` });
  assert.equal((await createCasinoFeature({}, { ...options, furPoints })).jackpot(), 111, 'saved');
});

test('a big bet wins the whole jackpot and a small one its share', async () => {
  const { casino, round } = await setup();
  round(2_000, 0);
  assert.equal(casino.jackpot(), 200);
  assert.equal(casino.claimJackpot(10), 20);
  assert.equal(casino.jackpot(), 180);
  assert.equal(casino.claimJackpot(500), 180);
  assert.equal(casino.jackpot(), 100, 'starts over');
});
