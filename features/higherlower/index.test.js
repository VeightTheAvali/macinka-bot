import assert from 'node:assert/strict';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { isRight, multiplierAfter } from './cards.js';
import { createHigherLowerFeature, higherLowerCommand } from './index.js';

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

async function setup(cards, { timeoutMs } = {}) {
  const { furPoints } = await createTestPoints({ a: 100 });
  const queue = cards.split(' ').map(rank => ({ rank, suit: '♠' }));
  const feature = createHigherLowerFeature({}, { furPoints, timeoutMs, draw: () => queue.shift() });
  const player = createTestPlayer(feature);
  const opening = await player.command('higherlower', { bet: 100 });
  const [higher, lower, leave] = buttons(opening).map(button => button.custom_id);
  return { furPoints, opening, higher, lower, leave, ...player };
}

test('every guess pays back 97% of fair, and impossible guesses are off', () => {
  for (const rank of RANKS) {
    for (const guess of ['higher', 'lower']) {
      const right = RANKS.filter(next => isRight(guess, { rank }, { rank: next })).length;
      const multiplier = multiplierAfter(100, guess, { rank });
      if (right === 0) assert.equal(multiplier, null);
      else assert.ok(Math.abs(right / 13 * multiplier / 100 - 0.97) < 0.01, `${guess} than ${rank}: ×${multiplier}`);
    }
  }
});

test('right guesses multiply and walking away takes the points', async () => {
  const { furPoints, opening, higher, lower, leave, press } = await setup('8 K 3');
  assert.deepEqual(buttons(opening).map(button => button.label), ['Higher (×2.10)', 'Lower (×2.10)', 'Walk away']);
  assert.equal(buttons(opening)[2].disabled, true);
  assert.match(description(await press(higher)), /`8♠` `K♠`\nRight! \*\*×2\.10\*\*, worth \*\*210\*\*/);
  assert.match(description(await press(lower)), /×2\.40/);
  assert.match(description(await press(leave)), /walked away at \*\*×2\.40\*\*\. You won \*\*140\*\*/);
  assert.equal(furPoints.available('a'), 240);
});

test('a wrong guess or the same card loses, and an ace only allows lower', async () => {
  const wrong = await setup('8 8');
  assert.match(description(await wrong.press(wrong.higher)), /Wrong! You lost \*\*100\*\*/);
  assert.equal(wrong.furPoints.available('a'), 0);
  const ace = await setup('A 5');
  assert.equal(buttons(ace.opening)[0].disabled, true);
  await ace.press(ace.higher);
  assert.equal(ace.furPoints.available('a'), 0, 'still on the table');
  assert.equal(ace.furPoints.balance('a'), 100);
});

test('an abandoned game walks away by itself', async () => {
  const { furPoints, higher, press, sent } = await setup('8 K', { timeoutMs: 15 });
  await press(higher);
  await wait(40);
  assert.match(description(sent.at(-1)), /too long.*won \*\*110\*\*/);
  assert.equal(furPoints.available('a'), 210);
  assert.equal(higherLowerCommand.toJSON().name, 'higherlower');
});
