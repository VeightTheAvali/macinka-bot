import assert from 'node:assert/strict';
import test from 'node:test';
import { FUR_POINTS_MAX_BET } from '../../lib/config.js';
import { COLORS } from '../fur-points/bets.js';
import { buttons, createTestPlayer, createTestPoints, description } from '../fur-points/testing.js';
import { MAX_SHOWN_SPINS, createPawlympusFeature, pawlympusCommand } from './index.js';
import { playRound } from './machine.js';

const BUY_LIMIT = Math.floor(FUR_POINTS_MAX_BET / 100);

const grid = (id, orb) => Array.from({ length: 6 }, (_, column) => Array.from({ length: 5 }, (_, row) => (
  orb && column === 0 && row === 0 ? { id: 'orb', value: orb } : { id })));

function makeSpin(options) {
  return {
    free: false, number: 0, spinsLeft: 0, symbolWin: 0, orbs: [], multiplier: 1, totalMultiplier: 0, scatters: 0,
    scatterWin: 0, freeSpinsWon: 0, win: 0, runningTotal: 0,
    steps: [
      { grid: grid('crown'), wins: [{ id: 'crown', count: 30, pay: 5000, cells: [] }], win: 5000 },
      { grid: grid('blue', 5), wins: [], win: 0 },
    ],
    ...options,
  };
}

const single = win => ({ mode: 'normal', spins: [makeSpin({ win, runningTotal: win })], total: win, capped: false });

// A paid spin that wins `count` free spins, each paying ×1 except the second, which pays ×7.
function bonus(count) {
  let runningTotal = 300;
  const spins = [makeSpin({ win: 300, runningTotal, scatters: 4, scatterWin: 300, freeSpinsWon: 15, spinsLeft: count })];
  for (let number = 1; number <= count; number += 1) {
    const win = number === 2 ? 700 : 100;
    runningTotal += win;
    spins.push(makeSpin({ free: true, number, spinsLeft: count - number, win, runningTotal, totalMultiplier: number * 10 }));
  }
  return { mode: 'normal', spins, total: runningTotal, capped: false };
}

const picture = async () => ({ gif: Buffer.from('gif'), png: Buffer.from('png'), durationMs: 4_000 });

async function setup(round, options = {}) {
  const { furPoints } = await createTestPoints({ a: 1_000, b: 1_000, poor: 5 });
  const slept = [];
  const settled = [];
  furPoints.onRound(played => settled.push(played));
  const feature = createPawlympusFeature({}, {
    furPoints, render: picture, sleep: async ms => { slept.push(ms); }, play: () => round, randomInt: () => 0, ...options,
  });
  return { furPoints, feature, slept, settled, ...createTestPlayer(feature) };
}

const file = payload => payload.files?.[0]?.name;

test('a losing and a winning round play one GIF and end on a still picture', async () => {
  const lost = await setup(single(0));
  await lost.command('pawlympus', { bet: 10 });
  assert.deepEqual(lost.sent.map(file), ['pawlympus-0.gif', 'pawlympus.png']);
  assert.deepEqual(lost.slept, [4_000]);
  assert.match(description(lost.sent[1]), /You lost \*\*10\*\* Fur Points\. Balance: \*\*990\*\*/);
  assert.equal(lost.sent[1].embeds[0].data.color, COLORS.lose);

  const won = await setup(single(250));
  await won.command('pawlympus', { bet: 10 });
  assert.match(description(won.sent[1]), /paid \*\*×2\.50\*\* your bet: \*\*25\*\*[^]*You won \*\*15\*\*/);
  assert.equal(won.furPoints.available('a'), 1_015);
  assert.deepEqual(won.settled, [{ game: 'pawlympus', userId: 'a', stake: 10, payout: 25 }]);

  const part = await setup(single(50));
  assert.match(description(await part.command('pawlympus', { bet: 10 })), /You lost \*\*5\*\* Fur Points\. Balance: \*\*995\*\*/);
});

test('nothing gives the result away while the GIF plays, and every edit replaces the old file', async () => {
  const { command, sent } = await setup(single(250));
  await command('pawlympus', { bet: 10 });
  const [playing, end] = sent;
  assert.equal(description(playing), 'Spinning...');
  assert.equal(playing.embeds[0].data.color, COLORS.playing);
  assert.equal(playing.embeds[0].data.image.url, 'attachment://pawlympus-0.gif');
  assert.equal(buttons(playing).length, 0);
  assert.equal(end.embeds[0].data.image.url, 'attachment://pawlympus.png');
  assert.equal(buttons(end).length, 2);
  for (const payload of sent) assert.deepEqual(payload.attachments, []);
  assert.notEqual(playing.attachments, end.attachments, 'discord.js changes the array');
});

test('the points are settled before anything is shown', async () => {
  const { furPoints, command, sent } = await setup(single(0));
  let atDefer;
  await command('pawlympus', { bet: 10 }, 'a', {
    deferReply: async () => { atDefer = [furPoints.balance('a'), furPoints.available('a'), sent.length]; },
  });
  assert.deepEqual(atDefer, [990, 990, 0]);
});

test('ante costs 25% more and pays from the bet', async () => {
  const { furPoints, command, settled } = await setup(single(200));
  const end = await command('pawlympus', { bet: 8, mode: 'ante' });
  assert.deepEqual(settled[0], { game: 'pawlympus', userId: 'a', stake: 10, payout: 16 });
  assert.equal(furPoints.available('a'), 1_006);
  assert.match(end.embeds[0].data.footer.text, /Bet: 8 · ante, cost: 10/);
  assert.match((await command('pawlympus', { bet: 10, mode: 'ante' })).content, /multiple of 4, for example \*\*8\*\* or \*\*12\*\*/);
  assert.match((await command('pawlympus', { bet: 1, mode: 'ante' })).content, /for example \*\*4\*\*\./);
  assert.equal(settled.length, 1);
});

test('buying free spins holds 100 times the bet, up to the biggest bet', async () => {
  const { furPoints, command, settled } = await setup(bonus(2));
  const refused = await command('pawlympus', { bet: BUY_LIMIT + 1, mode: 'buy' });
  assert.equal(refused.flags, 64);
  assert.match(refused.content, new RegExp(`highest bet for this mode is \\*\\*${BUY_LIMIT}\\*\\*`));
  assert.equal(furPoints.available('a'), 1_000);
  assert.equal(settled.length, 0);
  await command('pawlympus', { bet: 1, mode: 'buy' });
  assert.deepEqual(settled, [{ game: 'pawlympus', userId: 'a', stake: 100, payout: 11 }]);
});

test("members who can't afford the cost are told so", async () => {
  const { furPoints, command, sent } = await setup(single(5_000));
  assert.match((await command('pawlympus', { bet: 8, mode: 'ante' }, 'poor')).content, /You only have \*\*5\*\*/);
  assert.equal(sent.length, 1);
  assert.equal(furPoints.available('poor'), 5);
  assert.match(description(await command('pawlympus', { bet: 5 }, 'poor')), /You won/, 'the member is free to play again');
});

test('free spins play one by one, then a summary', async () => {
  const { command, sent, slept } = await setup(bonus(3));
  await command('pawlympus', { bet: 10 });
  assert.deepEqual(sent.map(file), [
    'pawlympus-0.gif', 'pawlympus.png', 'pawlympus-1.gif', 'pawlympus-2.gif', 'pawlympus-3.gif', 'pawlympus.png',
  ]);
  assert.equal(slept.length, 5);
  assert.match(description(sent[1]), /15 free spins!/);
  // Spin 2 pays ×7 and raises the total to ×20: both show only once spin 3 starts.
  assert.match(description(sent[3]), /Free spin \*\*2\*\* of 3 · Total multiplier: \*\*×10\*\*\nWon so far: \*\*×4\.00\*\*/);
  assert.match(description(sent[4]), /×20\*\*\nWon so far: \*\*×11\.00\*\*/);
  assert.match(description(sent[5]), /\*\*3\*\* free spins played\nTotal multiplier: \*\*×30\*\*\nBest spin: \*\*×7\.00\*\*/);
  assert.ok(sent.slice(0, -1).every(payload => buttons(payload).length === 0));
});

test('the next spin is drawn while the current one plays', async () => {
  const events = [];
  const { command } = await setup(bonus(1), {
    render: async ({ spin }) => { events.push(`draw ${spin.number}`); return picture(); },
    sleep: async () => { events.push('sleep'); await new Promise(setImmediate); events.push('woke'); },
  });
  await command('pawlympus', { bet: 10 });
  assert.deepEqual(events.slice(0, 4), ['draw 0', 'sleep', 'draw 1', 'woke']);
});

test('very long bonuses skip to the end, by count and by time', async () => {
  const drawn = [];
  const render = async ({ spin }) => { drawn.push(spin.number); return picture(); };
  const many = await setup(bonus(60), { render });
  const end = await many.command('pawlympus', { bet: 10 });
  assert.equal(many.sent.filter(payload => file(payload).endsWith('.gif')).length, MAX_SHOWN_SPINS);
  assert.deepEqual(drawn.slice(-2), [MAX_SHOWN_SPINS - 1, 60]);
  assert.match(description(end), new RegExp(`last ${61 - MAX_SHOWN_SPINS} spins were skipped[^]*\\*\\*60\\*\\* free spins played`));

  let clock = 0;
  const slow = await setup(bonus(20), { now: () => clock, sleep: async () => { clock += 100_000; } });
  assert.match(description(await slow.command('pawlympus', { bet: 10 })), /spins were skipped/);
  assert.ok(clock < 14 * 60_000, 'the message can still be edited');
});

test('without pictures the first and last grid are shown as emoji', async () => {
  for (const render of [async () => null, async () => { throw new Error('no canvas'); }]) {
    const logged = console.error;
    console.error = () => {};
    try {
      const { command, sent } = await setup(bonus(1), { render });
      await command('pawlympus', { bet: 10 });
      assert.equal(sent.length, 6);
      assert.ok(sent.every(payload => payload.files.length === 0));
      assert.match(description(sent[0]), /^👑{6}\n[^]*Spinning/u);
      assert.match(description(sent[1]), /^⚡🔵{5}\n(🔵{6}\n){4}⚡ ×5\n/u);
      assert.match(description(sent[5]), /⚡ ×5[^]*free spins played[^]*Balance/);
    } finally {
      console.error = logged;
    }
  }
});

test('a failed edit stops the show, with the points settled and the member free again', async t => {
  t.mock.method(console, 'error', () => {});
  const { furPoints, command, sent } = await setup(bonus(5));
  let edits = 0;
  await command('pawlympus', { bet: 10 }, 'a', { editReply: async () => { edits += 1; if (edits === 3) throw new Error('Unknown Message'); } });
  assert.equal(edits, 3);
  assert.equal(furPoints.available('a'), 1_000 - 10 + 140);
  await command('pawlympus', { bet: 10 }, 'a', { deferReply: async () => { throw new Error('Unknown interaction'); } });
  assert.equal(furPoints.available('a'), 1_260);
  assert.equal(sent.length, 0);
  assert.equal(console.error.mock.callCount(), 2);
  assert.match(description(await command('pawlympus', { bet: 10 })), /Balance/);
});

test('"Spin again" plays the same bet and mode for its owner, also after a restart', async () => {
  const first = await setup(single(0));
  const id = buttons(await first.command('pawlympus', { bet: 8, mode: 'ante' }))[0].custom_id;

  const { press, sent, settled, furPoints } = await setup(single(0));
  assert.match((await press(id, 'b')).content, /isn't your round/);
  assert.equal(settled.length, 0);
  sent.length = 0;
  await press(id);
  assert.deepEqual(settled[0], { game: 'pawlympus', userId: 'a', stake: 10, payout: 0 });
  assert.equal(furPoints.available('a'), 990);
  assert.equal(sent.length, 3);
  assert.equal(buttons(sent[0]).length, 0, 'the old buttons go away at once');
  assert.deepEqual([sent[0].files, sent[0].attachments], [[], []], 'and so does the old picture');
  assert.equal(buttons(sent[2])[0].custom_id, id);
});

test('forged buttons are refused', async () => {
  const { press, settled, sent } = await setup(single(0));
  const forged = [
    '-5:normal', '0:normal', '1.5:normal', '1e2:normal', 'x:normal', ':normal', '10', '10:', '10:free', '10:constructor',
    '10:normal:x', `${FUR_POINTS_MAX_BET + 1}:normal`, '99999999999999999999:normal',
  ];
  for (const rest of forged) {
    const reply = await press(`pawlympus:again:a:${rest}`);
    assert.match(reply.content, /doesn't work anymore/, rest);
    assert.equal(reply.flags, 64);
  }
  assert.match((await press(`pawlympus:again:a:${BUY_LIMIT + 1}:buy`)).content, /highest bet/);
  assert.equal(settled.length, 0);
  const before = sent.length;
  await press('mines:x:1');
  assert.equal(sent.length, before, "other games' buttons are left alone");
});

test('a member has one round at a time, others can play meanwhile', async () => {
  let wake;
  const playing = new Promise(resolve => { wake = resolve; });
  const { command, sent, settled } = await setup(single(0), { sleep: () => playing });
  const round = command('pawlympus', { bet: 10 });
  await command('pawlympus', { bet: 10 });
  const second = sent.find(payload => payload.content);
  assert.match(second.content, /still playing/);
  assert.equal(second.flags, 64);
  const other = command('pawlympus', { bet: 10 }, 'b');
  wake();
  await Promise.all([round, other]);
  assert.deepEqual(settled.map(({ userId }) => userId), ['a', 'b']);
  assert.match(description(await command('pawlympus', { bet: 10 })), /You lost/);
});

test('anyone can open the paytable', async () => {
  const { press } = await setup(single(0));
  const paytable = await press('pawlympus:paytable', 'b');
  assert.equal(paytable.flags, 64);
  const { fields } = paytable.embeds[0].data;
  assert.match(fields[0].value, /👑 Crown: ×10 \/ ×25 \/ ×50/);
  assert.match(fields[0].value, /🔵 Blue[^:]*: ×0\.25 \/ ×0\.75 \/ ×2/);
  assert.ok(fields.every(field => field.value.length <= 1_024));
});

test('the command takes a bet and an optional mode', () => {
  const { name, options } = pawlympusCommand.toJSON();
  assert.equal(name, 'pawlympus');
  assert.deepEqual(options.map(option => [option.name, option.required]), [['bet', true], ['mode', false]]);
  assert.equal(options[0].max_value, FUR_POINTS_MAX_BET);
  assert.deepEqual(options[1].choices.map(choice => choice.value), ['normal', 'ante', 'buy']);
});

test('real rounds from the machine play through in every mode', async () => {
  // A small seeded generator, so a failure can be repeated.
  let seed = 1;
  const randomInt = max => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor(seed / 0x80000000 * max);
  };
  for (const render of [picture, async () => null]) {
    const { furPoints, command, settled } = await setup(null, { play: playRound, randomInt, render });
    await furPoints.add('a', 1_000_000);
    for (const mode of ['normal', 'ante', 'buy']) {
      for (let i = 0; i < 20; i += 1) {
        const end = await command('pawlympus', { bet: mode === 'ante' ? 8 : BUY_LIMIT, mode });
        assert.equal(buttons(end).length, 2);
        assert.ok(description(end).length <= 4_096);
        assert.doesNotMatch(description(end), /undefined|NaN/);
      }
    }
    assert.equal(settled.length, 60);
  }
});
