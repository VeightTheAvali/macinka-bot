import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { flushJsonState } from '../../lib/json-state.js';
import { createFurPointsFeature } from '../fur-points/index.js';
import { casinoCommand, createCasinoFeature, weekStart } from './index.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casino-'));
  const clock = { now: Date.UTC(2026, 11, 22, 12) };
  const furPoints = await createFurPointsFeature({}, { statePath: join(dir, 'fur.json') });
  const options = { furPoints, statePath: join(dir, 'casino.json'), jackpotPercent: 5, seed: 100, now: () => clock.now };
  const casino = await createCasinoFeature({}, options);
  await furPoints.add('a', 10_000);
  const round = (stake, payout, game = 'slots', userId = 'a') => {
    assert.ok(furPoints.hold(userId, stake));
    furPoints.settle(userId, stake, payout, game);
  };
  return { furPoints, casino, options, round, clock };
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

test('weeks start on Monday, Prague time', () => {
  assert.equal(weekStart(Date.UTC(2026, 11, 22, 12)), '2026-12-21');
  assert.equal(weekStart(Date.UTC(2026, 11, 20, 22, 30)), '2026-12-14', 'Sunday 23:30');
  assert.equal(weekStart(Date.UTC(2026, 11, 20, 23, 30)), '2026-12-21', 'Monday 0:30');
  assert.equal(weekStart(Date.UTC(2026, 11, 22, 12), 1), '2026-12-14');
});

test('/casino shows the biggest win, biggest loss and longest losing streak of the week', async () => {
  const { furPoints, casino, round, clock } = await setup();
  await furPoints.add('b', 1_000);
  const fields = weeksAgo => casino.embed(weeksAgo).data.fields.map(field => field.value);
  assert.match(fields(0)[0], /Nobody/);
  round(10, 1_000);
  round(10, 40, 'crash', 'b');
  round(500, 0, 'pot');
  round(20, 0, 'mines', 'b');
  round(20, 20, 'mines', 'b');
  round(20, 0, 'mines', 'b');
  assert.match(fields(0)[2], /Nobody has lost 3/);
  round(20, 0, 'mines', 'b');
  round(20, 60, 'mines', 'b');
  assert.match(fields(0)[0], /<@a> won \*\*990\*\* .* in slots/);
  assert.match(fields(0)[1], /<@a> lost \*\*500\*\* .* in the pot/);
  assert.match(fields(0)[2], /<@b> lost \*\*3\*\* bets in a row/);
  clock.now += 7 * 86_400_000;
  assert.match(fields(0)[0], /Nobody/);
  assert.match(fields(1)[2], /<@b>/);
  let reply;
  casino.handleInteraction({
    isChatInputCommand: () => true, commandName: casinoCommand.toJSON().name,
    options: { getString: () => 'last' }, reply: async payload => { reply = payload; },
  });
  assert.match(reply.embeds[0].data.title, /last week/);
});
