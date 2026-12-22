import assert from 'node:assert/strict';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { MAX_MULTIPLIER, crashPoint, msUntil, multiplierAt } from './curve.js';
import { crashCommand, createCrashFeature } from './index.js';

// Draws that crash at a multiplier: 97,000,000 / draw hundredths.
const drawFor = multiplier => Math.floor(97_000_000 / multiplier) - 1;

async function setup(draw) {
  const { furPoints } = await createTestPoints({ a: 100 });
  const clock = { now: 0 };
  const feature = createCrashFeature({}, { furPoints, randomInt: () => draw, now: () => clock.now, frameMs: 5 });
  return { furPoints, clock, ...createTestPlayer(feature) };
}

test('the curve grows from 1 and the chance to reach a multiplier is 97% of fair', () => {
  assert.equal(multiplierAt(0), 100);
  assert.equal(multiplierAt(msUntil(200) + 1), 200);
  assert.equal(multiplierAt(1e9), MAX_MULTIPLIER);
  for (const target of [101, 200, 1_000, MAX_MULTIPLIER]) {
    let reached = 0;
    for (let draw = 0; draw < 1_000_000; draw += 1) if (crashPoint(() => draw) >= target) reached += 1;
    assert.ok(Math.abs(reached / 1_000_000 * target / 100 - 0.97) < 0.002, `×${target / 100}: ${reached}`);
  }
});

test('cashing out pays the multiplier at the press, and only its player can', async () => {
  const { furPoints, clock, command, press, sent } = await setup(drawFor(500));
  const opening = await command('crash', { bet: 10 });
  const id = buttons(opening)[0].custom_id;
  assert.match((await command('crash', { bet: 10 })).content, /Finish your current/);
  assert.match((await press(id, 'b')).content, /isn't your game/);
  clock.now = msUntil(250) + 1;
  await wait(20);
  assert.ok(sent.some(payload => payload.embeds && /🚀 ×2\.50\nCash out now for \*\*25\*\*/.test(description(payload))));
  const end = await press(id);
  assert.match(description(end), /×2\.50\n<@a> cashed out\. It would have crashed at ×5\.00.\nYou won \*\*15\*\*/);
  assert.deepEqual(end.components, []);
  assert.equal(furPoints.available('a'), 115);
  const count = sent.length;
  await wait(20);
  assert.equal(sent.length, count, 'no frames after the end');
  assert.match((await press(id)).content, /over/);
});

test('it crashes by itself, and a press after the crash is too late', async () => {
  const instant = await setup(999_999);
  await instant.command('crash', { bet: 10 });
  await wait(20);
  assert.match(description(instant.sent.at(-1)), /💥 ×1\.00.*\n.*lost \*\*10\*\*/s);
  assert.equal(instant.furPoints.available('a'), 90);

  const late = await setup(drawFor(300));
  const id = buttons(await late.command('crash', { bet: 10 }))[0].custom_id;
  late.clock.now = msUntil(400);
  assert.match(description(await late.press(id)), /💥 ×3\.00/);
  assert.equal(late.furPoints.balance('a'), 90);
});

test('auto cashes out at exactly its multiplier', async () => {
  const { furPoints, command, sent } = await setup(drawFor(500));
  await command('crash', { bet: 100, auto: 1.05 });
  await wait(msUntil(105) + 50);
  assert.match(description(sent.at(-1)), /💰 ×1\.05/);
  assert.equal(furPoints.balance('a'), 105);
});

test('a reply that fails gives the bet back', async () => {
  const { furPoints, command } = await setup(drawFor(500));
  const { error } = console;
  console.error = () => {};
  await command('crash', { bet: 10 }, 'a', { reply: async () => { throw new Error('offline'); } });
  console.error = error;
  assert.equal(furPoints.available('a'), 100);
  assert.equal(crashCommand.toJSON().options.length, 2);
});
