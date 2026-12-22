import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFurPointsFeature } from '../fur-points/index.js';
import { createRouletteFeature, rouletteCommand } from './index.js';
import { BETS, POCKETS, color, numberBet, spinWheel } from './wheel.js';

const pockets = Array.from({ length: POCKETS }, (_, number) => number);

test('the wheel has 18 red, 18 black and one green pocket', () => {
  assert.equal(pockets.filter(n => color(n) === 'red').length, 18);
  assert.equal(pockets.filter(n => color(n) === 'black').length, 18);
  assert.deepEqual(pockets.filter(n => color(n) === 'green'), [0]);
});

test('every bet pays back 36 of 37, and zero only wins on number 0', () => {
  for (const bet of [...Object.values(BETS), numberBet(0), numberBet(17)]) {
    assert.equal(pockets.filter(bet.wins).length * bet.payout, 36, bet.label);
  }
  assert.ok(Object.values(BETS).every(bet => !bet.wins(0)));
  assert.ok(numberBet(0).wins(0));
});

test('/roulette pays, loses, and wants exactly one choice', async () => {
  const statePath = join(mkdtempSync(join(tmpdir(), 'roulette-')), 'state.json');
  const furPoints = await createFurPointsFeature({}, { statePath, rewards: { furdle: 10 } });
  await furPoints.award('furdle', 'd', 'a');
  const spins = [17, 0];
  const feature = createRouletteFeature({}, { furPoints, spinMs: 0, randomInt: () => spins.shift() });
  const play = async ({ bet, on = null, number = null }) => {
    const sent = [];
    await feature.play({
      user: { id: 'a' },
      options: { getInteger: name => (name === 'bet' ? bet : number), getString: () => on },
      reply: async payload => sent.push(payload),
      editReply: async payload => sent.push(payload),
    });
    return sent;
  };
  assert.match((await play({ bet: 5 }))[0].content, /Pick one thing/);
  assert.match((await play({ bet: 5, on: 'red', number: 3 }))[0].content, /Pick one thing/);
  assert.equal(furPoints.available('a'), 10, 'nothing held for an invalid bet');
  assert.match((await play({ bet: 10, number: 17 }))[1].embeds[0].data.description, /⚫ 17\nYou won \*\*350\*\*/);
  assert.match((await play({ bet: 60, on: 'even' }))[1].embeds[0].data.description, /🟢 0\nYou lost \*\*60\*\*/);
  assert.equal(furPoints.balance('a'), 300);
});

test('the command definition is valid', () => {
  assert.deepEqual(rouletteCommand.toJSON().options.map(option => option.name), ['bet', 'on', 'number']);
});

test('a decided spin always wins or always loses, on every bet', () => {
  for (const bet of [...Object.values(BETS), numberBet(0), numberBet(17)]) {
    for (let i = 0; i < 100; i += 1) {
      assert.equal(bet.wins(spinWheel(bet, true, randomInt)), true, bet.label);
      assert.equal(bet.wins(spinWheel(bet, false, randomInt)), false, bet.label);
    }
  }
});
