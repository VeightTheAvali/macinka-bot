import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFurPointsFeature } from '../fur-points/index.js';
import { createSlotsFeature, slotsCommand } from './index.js';
import { SYMBOLS, multiplier, spin } from './machine.js';

async function setup(stops) {
  const statePath = join(mkdtempSync(join(tmpdir(), 'slots-')), 'state.json');
  const furPoints = await createFurPointsFeature({}, { statePath, rewards: { furdle: 10 } });
  await furPoints.award('furdle', 'd', 'a');
  const feature = createSlotsFeature({}, { furPoints, spinMs: 0, randomInt: () => stops.shift() });
  const play = async bet => {
    const sent = [];
    await feature.play({
      user: { id: 'a' },
      options: { getInteger: () => bet },
      reply: async payload => sent.push(payload),
      editReply: async payload => sent.push(payload),
    });
    return sent;
  };
  return { furPoints, play };
}

test('pays three of a kind, some pairs in any position, and nothing else', () => {
  assert.equal(multiplier(['🐾', '🐾', '🐾']), 100);
  assert.equal(multiplier(['🐾', '🍋', '🐾']), 5);
  assert.equal(multiplier(['🍋', '🍒', '🍒']), 1);
  assert.equal(multiplier(['🍋', '🍋', '🍒']), 0);
  assert.equal(multiplier(['🐾', '🍋', '🍒']), 0);
});

test('the machine keeps a small edge over every possible spin', () => {
  let paid = 0;
  for (let a = 0; a < 20; a += 1) for (let b = 0; b < 20; b += 1) for (let c = 0; c < 20; c += 1) {
    const stops = [a, b, c];
    paid += multiplier(spin(() => stops.shift()));
  }
  assert.equal(SYMBOLS.reduce((sum, symbol) => sum + symbol.stops, 0), 20);
  const payback = paid / 20 ** 3;
  assert.ok(payback > 0.95 && payback < 0.97, `pays back ${payback}`);
});

test('/slots wins, loses and refuses bets the member cannot cover', async () => {
  const { furPoints, play } = await setup([0, 0, 0, 0, 5, 19]);
  const won = await play(10);
  assert.match(won[0].embeds[0].data.description, /Spinning/);
  assert.match(won[1].embeds[0].data.description, /JACKPOT.*won \*\*990\*\* Fur Points! Balance: \*\*1000\*\*/);
  const lost = await play(400);
  assert.match(lost[1].embeds[0].data.description, /lost \*\*400\*\*/);
  assert.equal(furPoints.balance('a'), 600);
  const refused = await play(601);
  assert.equal(refused.length, 1);
  assert.match(refused[0].content, /only have \*\*600\*\*/);
  assert.equal(furPoints.balance('a'), 600);
});

test('the command definition is valid', () => {
  assert.equal(slotsCommand.toJSON().options[0].min_value, 1);
});
