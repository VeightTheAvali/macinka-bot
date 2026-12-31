import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description } from '../fur-points/testing.js';
import { createZeusWildPawFeature } from './index.js';

const tempPath = () => join(mkdtempSync(join(tmpdir(), 'zeus-wild-paw-')), 'state.json');

function lcg(seed = 1) {
  let state = seed >>> 0;
  return max => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state % max;
  };
}

async function setup({ seed = 1, statePath = tempPath(), balances = { a: 1_000, b: 1_000 } } = {}) {
  const { furPoints } = await createTestPoints(balances);
  const settled = [];
  furPoints.onRound(round => settled.push(round));
  const feature = await createZeusWildPawFeature({}, {
    furPoints,
    statePath,
    randomInt: lcg(seed),
    sleep: async () => {},
    stepMs: 0,
  });
  return { furPoints, feature, settled, statePath, ...createTestPlayer(feature) };
}

test('spins, settles Fur Points, and saves Wrath of Zeus progress per bet size across restarts', async () => {
  const statePath = tempPath();
  const { command, settled, feature } = await setup({ seed: 42, statePath });

  // Spin twice at bet 10.
  const first = await command('zeuswildpaw', { bet: 10 }, 'a');
  assert.match(description(first), /Spin \*\*1\/10\*\*/);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].game, 'zeuswildpaw');
  assert.equal(settled[0].stake, 10);

  const second = await command('zeuswildpaw', { bet: 10 }, 'a');
  assert.match(description(second), /Spin \*\*2\/10\*\*/);

  // Switch to bet 50 -> starts its own 1/10 cycle.
  const bet50 = await command('zeuswildpaw', { bet: 50 }, 'a');
  assert.match(description(bet50), /Spin \*\*1\/10\*\*/);

  await feature.flush();

  // Reload feature from disk and return to bet 10 -> resumes at spin 3/10!
  const reloaded = await setup({ seed: 43, statePath });
  const third = await reloaded.command('zeuswildpaw', { bet: 10 }, 'a');
  assert.match(description(third), /Spin \*\*3\/10\*\*/);
});

test('Spin again and Paytable buttons work and reject other players on Spin again', async () => {
  const { command, press } = await setup({ seed: 5 });
  const reply = await command('zeuswildpaw', { bet: 10 }, 'a');
  const [againId, paytableId] = buttons(reply).map(b => b.custom_id);

  const table = await press(paytableId, 'b');
  assert.equal(table.flags, 64);
  assert.match(table.embeds[0].data.title, /Paytable/);

  const refused = await press(againId, 'b');
  assert.equal(refused.flags, 64);
  assert.match(refused.content, /\/zeuswildpaw/);

  const again = await press(againId, 'a');
  assert.match(description(again), /Spin \*\*2\/10\*\*/);
});

test('triggers Free Spins on 3 Bonus symbols, lets owner pick an orb, and prevents double claims', async () => {
  // Deterministic randomInt that always returns 0 -> guarantees bonus rolls (0 < 22) on reels 2, 3, 4.
  const { furPoints } = await createTestPoints({ a: 1_000, b: 1_000 });
  const settled = [];
  furPoints.onRound(round => settled.push(round));
  const feature = await createZeusWildPawFeature({}, {
    furPoints,
    statePath: tempPath(),
    randomInt: () => 0,
    sleep: async () => {},
    stepMs: 0,
  });
  const player = createTestPlayer(feature);

  const trigger = await player.command('zeuswildpaw', { bet: 10 }, 'a');
  assert.match(description(trigger), /3× BONUS! Free Spins triggered!/);
  const orbIds = buttons(trigger).map(b => b.custom_id);
  assert.equal(orbIds.length, 3);

  // Another user cannot steal the orb choice.
  const stolen = await player.press(orbIds[0], 'b');
  assert.equal(stolen.flags, 64);
  assert.match(stolen.content, /Only the player who triggered/);

  // Trying to spin again before picking an orb reminds the player.
  const reminder = await player.command('zeuswildpaw', { bet: 10 }, 'a');
  assert.equal(reminder.flags, 64);
  assert.match(reminder.content, /unclaimed/);

  // Owner picks the 5-spin storm orb.
  const summary = await player.press(orbIds[2], 'a');
  assert.match(summary.embeds[0].data.title, /Free Spins Summary/);
  assert.match(description(summary), /Free Spins Complete!/);
  // Base spin + free spins settlement recorded.
  assert.equal(settled.length, 2);
  assert.equal(settled[1].stake, 0);

  // Clicking the orb button again is rejected.
  const replay = await player.press(orbIds[2], 'a');
  assert.equal(replay.flags, 64);
  assert.match(replay.content, /already been played/);
});
