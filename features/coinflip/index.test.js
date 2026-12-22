import assert from 'node:assert/strict';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { coinflipCommand, createCoinflipFeature } from './index.js';

async function setup(side, { timeoutMs } = {}) {
  const { furPoints } = await createTestPoints({ a: 100, b: 100, c: 5 });
  const feature = createCoinflipFeature({}, { furPoints, timeoutMs, randomInt: () => side });
  return { furPoints, ...createTestPlayer(feature) };
}

test('the winner takes the bet from the loser', async () => {
  for (const [side, a, b] of [[0, 140, 60], [1, 60, 140]]) {
    const { furPoints, command, press } = await setup(side);
    const opening = await command('coinflip', { bet: 40, opponent: { id: 'b' } });
    assert.deepEqual(opening.allowedMentions, { users: ['b'] });
    const [accept] = buttons(opening).map(button => button.custom_id);
    assert.equal(furPoints.available('a'), 60, 'held while waiting');
    assert.match((await press(accept, 'a')).content, /Only <@b>/);
    assert.match((await press(accept, 'c')).content, /Only <@b>/);
    assert.match(description(await press(accept, 'b')), side ? /Tails.*<@b> takes/s : /Heads.*<@a> takes/s);
    assert.deepEqual([furPoints.available('a'), furPoints.available('b')], [a, b]);
    assert.match((await press(accept, 'b')).content, /is over/);
  }
});

test('anyone with enough points can accept an open challenge', async () => {
  const { furPoints, command, press } = await setup(1);
  const [accept] = buttons(await command('coinflip', { bet: 40 })).map(button => button.custom_id);
  assert.match((await press(accept, 'a')).content, /Someone else/);
  assert.match((await press(accept, 'c')).content, /only have \*\*5\*\*/);
  assert.match(description(await press(accept, 'b')), /<@b> takes/);
  assert.equal(furPoints.balance('b'), 140);
});

test('declining, waiting too long and bad opponents move no points', async () => {
  const { furPoints, command, press, sent } = await setup(0, { timeoutMs: 20 });
  assert.match((await command('coinflip', { bet: 1, opponent: { id: 'a' } })).content, /yourself/);
  assert.match((await command('coinflip', { bet: 1, opponent: { id: 'x', bot: true } })).content, /Bots/);
  const [, decline] = buttons(await command('coinflip', { bet: 40, opponent: { id: 'b' } })).map(button => button.custom_id);
  assert.match(description(await press(decline, 'b')), /chickened out/);
  await command('coinflip', { bet: 100 });
  await wait(50);
  assert.match(description(sent.at(-1)), /Nobody accepted/);
  assert.deepEqual([furPoints.available('a'), furPoints.available('b')], [100, 100]);
  assert.equal(coinflipCommand.toJSON().options.length, 2);
});
