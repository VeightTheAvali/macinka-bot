import assert from 'node:assert/strict';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { MAX_MINES, MAX_MULTIPLIER, TILES, multiplier, placeMines } from './board.js';
import { createMinesFeature, minesCommand } from './index.js';

// Bombs land on tiles 0, 1, 2, ...
async function setup({ timeoutMs } = {}) {
  const { furPoints } = await createTestPoints({ a: 100 });
  let next = 0;
  const feature = createMinesFeature({}, { furPoints, timeoutMs, randomInt: () => next++ });
  const player = createTestPlayer(feature);
  const open = (payload, index) => player.press(buttons(payload)[index].custom_id);
  return { furPoints, open, ...player };
}

test('every number of tiles pays back at most 97%, and close to it', () => {
  for (let mines = 1; mines <= MAX_MINES; mines += 1) {
    let chance = 1;
    for (let opened = 1; opened <= TILES - mines; opened += 1) {
      chance *= (TILES - mines - opened + 1) / (TILES - opened + 1);
      const payback = chance * multiplier(mines, opened) / 100;
      assert.ok(payback <= 0.9701, `${mines} mines, ${opened} tiles: ${payback}`);
      if (multiplier(mines, opened) < MAX_MULTIPLIER) assert.ok(payback > 0.95, `${mines} mines, ${opened} tiles: ${payback}`);
    }
  }
  assert.equal(placeMines(3, () => Math.floor(Math.random() * TILES)).size, 3);
});

test('safe tiles raise the payout and cashing out takes it', async () => {
  const { furPoints, command, open, press } = await setup();
  const opening = await command('mines', { bet: 100 });
  assert.equal(buttons(opening).length, TILES + 1);
  assert.equal(buttons(opening).at(-1).disabled, true, 'nothing to cash out yet');
  assert.ok(buttons(opening).every(button => !button.emoji), 'the bombs are hidden');
  assert.match((await press(buttons(opening)[5].custom_id, 'b')).content, /isn't your game/);
  assert.match(description(await open(opening, 5)), /×1\.14\*\*, worth \*\*114\*\*/);
  await open(opening, 5);
  const second = await open(opening, 6);
  assert.match(description(second), /×1\.35/, 'the same tile twice counts once');
  const end = await press(buttons(second).at(-1).custom_id);
  assert.match(description(end), /Cashed out at \*\*×1\.35\*\*\. You won \*\*35\*\*/);
  assert.equal(buttons(end).filter(button => button.emoji?.name === '💣').length, 3);
  assert.ok(buttons(end).every(button => button.disabled));
  assert.equal(furPoints.available('a'), 135);
});

test('a bomb loses the bet, and clearing the board cashes out by itself', async () => {
  const lost = await setup();
  assert.match(description(await lost.open(await lost.command('mines', { bet: 10 }), 0)), /BOOM.*lost \*\*10\*\*/);
  assert.equal(lost.furPoints.available('a'), 90);

  const cleared = await setup();
  const opening = await cleared.command('mines', { bet: 10, bombs: 1 });
  let last;
  for (let index = 1; index < TILES; index += 1) last = await cleared.open(opening, index);
  assert.match(description(last), /×19\.40/);
  assert.equal(cleared.furPoints.available('a'), 284);
});

test('an abandoned game cashes out, or gives the bet back when no tile was opened', async () => {
  const { furPoints, command, open, sent } = await setup({ timeoutMs: 10 });
  await command('mines', { bet: 100 });
  await wait(40);
  assert.match(description(sent.at(-1)), /too long.*got your bet back/);
  await open(await command('mines', { bet: 100 }), 10);
  await wait(40);
  assert.equal(furPoints.available('a'), 114);
  assert.equal(minesCommand.toJSON().options.length, 2);
});
