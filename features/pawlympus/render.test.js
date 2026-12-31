import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { GifWriter, PaletteMap, buildPalette } from './draw-gif.js';
import { formatPoints } from './draw-scene.js';
import { MAX_DURATION, bannerFor, fallRows, playSpin } from './draw-timeline.js';
import { createRenderer, renderSpin } from './render.js';

const hasCanvas = await import('@napi-rs/canvas').then(() => true, () => false);
const IDS = ['crown', 'hourglass', 'ring', 'goblet', 'red', 'purple', 'yellow', 'green', 'blue'];

const mixedGrid = (change = {}) => Array.from({ length: 6 }, (_, column) => Array.from({ length: 5 }, (__, row) => (
  change[`${column},${row}`] ?? { id: IDS[(column * 5 + row) % 9] }
)));

function makeSpin(changes = {}) {
  return {
    free: false, number: 0, spinsLeft: 0, steps: [{ grid: mixedGrid(), wins: [], win: 0 }], symbolWin: 0, orbs: [],
    multiplier: 1, totalMultiplier: 0, scatters: 0, scatterWin: 0, freeSpinsWon: 0, win: 0, runningTotal: 0, ...changes,
  };
}

// `tumbles` steps that each clear the two bottom rows, then a last grid with orbs.
function tumbleSpin(tumbles, changes = {}) {
  const cells = Array.from({ length: 12 }, (_, i) => [i % 6, 3 + Math.floor(i / 6)]);
  const steps = Array.from({ length: tumbles }, () => ({ grid: mixedGrid(), wins: [{ id: 'blue', count: 12, pay: 200, cells }], win: 200 }));
  steps.push({ grid: mixedGrid({ '1,1': { id: 'orb', value: 10 }, '4,2': { id: 'orb', value: 250 } }), wins: [], win: 0 });
  const symbolWin = tumbles * 200;
  return makeSpin({ steps, symbolWin, orbs: [10, 250], multiplier: 260, win: symbolWin * 260, runningTotal: symbolWin * 260, ...changes });
}

function played(spin) {
  let length = 0;
  const states = [];
  const last = playSpin({ spin, bet: 10, show: (state, delay) => { length += delay; states.push(state); } });
  return { length, states, last };
}

// Reads back what GifWriter wrote: the final picture as palette slots.
function decodeGif(gif) {
  const width = gif.readUInt16LE(6);
  const screen = new Uint8Array(width * gif.readUInt16LE(8));
  let at = 13 + 768;
  let duration = 0;
  let frames = 0;
  while (gif[at] !== 0x3b) {
    assert.equal(gif[at], 0x21);
    assert.equal(gif[at + 1], 0xf9, 'only frame timing blocks, no loop block');
    duration += gif.readUInt16LE(at + 4) * 10;
    at += 8;
    assert.equal(gif[at], 0x2c);
    const [left, top, w, h] = [1, 3, 5, 7].map(offset => gif.readUInt16LE(at + offset));
    at += 11;
    const parts = [];
    while (gif[at]) {
      parts.push(gif.subarray(at + 1, at + 1 + gif[at]));
      at += gif[at] + 1;
    }
    at += 1;
    const data = Buffer.concat(parts);
    const pixels = [];
    let table;
    let size;
    let previous = null;
    for (let bit = 0; ;) {
      let code = 0;
      for (let i = 0; i < size || (size === undefined && i < 9); i += 1, bit += 1) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
      if (code === 257) break;
      if (code === 256) {
        table = Array.from({ length: 258 }, (_, i) => [i]);
        size = 9;
        previous = null;
        continue;
      }
      const entry = table[code] ?? [...previous, previous[0]];
      if (previous && table.length < 4096) table.push([...previous, entry[0]]);
      if (table.length === 1 << size && size < 12) size += 1;
      pixels.push(...entry);
      previous = entry;
    }
    assert.equal(pixels.length, w * h);
    pixels.forEach((slot, i) => { if (slot) screen[(top + Math.floor(i / w)) * width + left + (i % w)] = slot; });
    frames += 1;
  }
  return { screen, duration, frames };
}

test('the GIF writer keeps every pixel, plays once and merges still frames', () => {
  const colours = Array.from({ length: 200 }, (_, i) => (0xff000000 | (i * 4 % 256) | ((i * 7 % 64) * 4 << 8) | ((i % 5) * 48 << 16)) >>> 0);
  let seed = 1;
  const noise = () => Uint32Array.from({ length: 120 * 90 }, () => colours[(seed = (seed * 48271) % 2147483647) % 200]);
  const map = new PaletteMap(buildPalette([Uint32Array.from(colours)]));
  const writer = new GifWriter(120, 90, map);
  const first = noise();
  const second = first.map((pixel, i) => (i % 120 > 30 && i > 2000 ? colours[(i * 31 + (i >> 3)) % 200] : pixel));
  writer.addFrame(first, 50);
  writer.addFrame(first.slice(), 70);
  writer.addFrame(second, 1000);
  const gif = Buffer.from(writer.finish());
  const { screen, duration, frames } = decodeGif(gif);
  assert.deepEqual(screen, Uint8Array.from(second, pixel => map.slot(pixel)));
  assert.equal(duration, 1120);
  assert.equal(writer.durationMs, 1120);
  assert.equal(frames, 2);
  assert.equal(gif.includes('NETSCAPE'), false);
});

test('gravity: survivors fall, new symbols start above the grid', () => {
  const rows = fallRows({ wins: [{ cells: [[0, 1], [0, 4]] }, { cells: [[2, 0]] }] });
  assert.deepEqual(rows[0], [-2, -1, 0, 2, 3]);
  assert.deepEqual(rows[1], [0, 1, 2, 3, 4]);
  assert.deepEqual(rows[2], [-1, 1, 2, 3, 4]);
});

test('losing spins are short and long tumble chains stay under the limit', () => {
  assert.ok(Math.abs(played(makeSpin()).length - 2500) <= 200);
  assert.ok(Math.abs(played(makeSpin({ free: true, number: 2, spinsLeft: 3 })).length - 1800) <= 200);
  for (const tumbles of [8, 15, 39]) {
    const { length } = played(tumbleSpin(tumbles));
    assert.ok(length <= MAX_DURATION, `${tumbles} tumbles take ${length} ms`);
  }
});

test('orbs add up and the last picture shows the final win', () => {
  const { states, last } = played(tumbleSpin(2));
  const pills = new Set(states.map(state => state.status.pill));
  assert.ok(pills.has('×10') && pills.has('×260'));
  assert.equal(last.status.main, '10,400');
  assert.equal(last.status.pill, '×1,040 bet');
  assert.equal(states.at(-1), last);
});

test('free spins count the total up only by orbs that were used', () => {
  const winning = played(tumbleSpin(1, { free: true, number: 3, spinsLeft: 12, multiplier: 300, totalMultiplier: 300, win: 60_000, runningTotal: 70_000 }));
  assert.equal(winning.states[0].header.right, 'TOTAL ×40');
  assert.equal(winning.last.header.right, 'TOTAL ×300');
  assert.equal(winning.last.header.left, 'FREE SPIN 3  ·  12 left');
  const losing = played(makeSpin({ free: true, number: 4, spinsLeft: 11, orbs: [50], totalMultiplier: 300 }));
  assert.equal(losing.states[0].header.right, 'TOTAL ×300');
});

test('banners and numbers', () => {
  assert.equal(formatPoints(500_000, 1000), '5,000,000');
  assert.equal(formatPoints(25, 1), '0.25');
  assert.equal(bannerFor(makeSpin({ win: 1999, runningTotal: 1999 }), 1), null);
  assert.equal(bannerFor(makeSpin({ win: 2000, runningTotal: 2000 }), 1).title, 'BIG WIN');
  assert.equal(bannerFor(makeSpin({ win: 300, runningTotal: 500_000 }), 1).title, 'MAX WIN');
  assert.equal(bannerFor(makeSpin({ freeSpinsWon: 15, win: 300, runningTotal: 300 }), 1).title, '15 FREE SPINS');
  assert.equal(bannerFor(makeSpin({ free: true, freeSpinsWon: 5 }), 1).title, '+5 FREE SPINS');
});

test('renders a GIF and a PNG without blocking', { skip: !hasCanvas && '@napi-rs/canvas is not installed' }, async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 5);
  const [one, two] = await Promise.all([renderSpin({ spin: makeSpin(), bet: 10 }), renderSpin({ spin: tumbleSpin(1), bet: 1000 })]);
  clearInterval(timer);
  assert.ok(ticks > 10, 'the main thread kept running');
  for (const { gif, png, durationMs } of [one, two]) {
    assert.ok(Buffer.isBuffer(gif) && Buffer.isBuffer(png));
    assert.equal(gif.toString('latin1', 0, 6), 'GIF89a');
    assert.equal(png.toString('latin1', 1, 4), 'PNG');
    assert.ok(gif.length < 2 * 1024 * 1024);
    assert.ok(durationMs > 1000 && durationMs <= MAX_DURATION);
  }
});

test('an idle worker is closed and the next spin starts a new one', { skip: !hasCanvas && '@napi-rs/canvas is not installed' }, async t => {
  t.mock.method(console, 'error', () => {});
  const render = createRenderer({ idleLimit: 10 });
  assert.ok(await render({ spin: makeSpin(), bet: 10 }));
  await new Promise(resolve => { setTimeout(resolve, 100); });
  assert.ok(await render({ spin: makeSpin(), bet: 10 }));
  assert.equal(console.error.mock.callCount(), 0);
});

function tempWorker(t, code) {
  const dir = mkdtempSync(join(tmpdir(), 'pawlympus-worker-'));
  const file = join(dir, 'worker.mjs');
  writeFileSync(file, code);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return file;
}

test('failures give null and the next spin still works', async t => {
  t.mock.method(console, 'error', () => {});
  const workerUrl = tempWorker(t, `
    process.on('message', ({ id, job }) => {
      if (job.bet === 1) return;
      if (job.bet === 2) process.exit(1);
      if (job.bet === 3) return process.send({ id, error: 'bad' });
      process.send({ id, result: { gif: new Uint8Array(1), png: job.needPng ? new Uint8Array(2) : null, durationMs: 5 } });
    });
  `);
  const render = createRenderer({ workerUrl, timeLimit: 400, queueLimit: 4 });
  const results = await Promise.all([1, 2, 3, 4].map(bet => render({ spin: {}, bet })));
  assert.deepEqual(results.map(Boolean), [false, false, false, true]);
  assert.equal(await render({ spin: { broken: () => {} }, bet: 4 }), null);
  assert.equal((await render({ spin: {}, bet: 4 })).durationMs, 5);
  assert.equal((await render({ spin: {}, bet: 4, needPng: false })).png, null);
  const crowded = await Promise.all(Array.from({ length: 7 }, () => render({ spin: {}, bet: 4 })));
  assert.equal(crowded.filter(Boolean).length, 5);
});

test('a missing canvas package gives null every time', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const workerUrl = tempWorker(t, "process.send({ missing: 'not found' }); process.on('message', () => {});");
  const render = createRenderer({ workerUrl });
  assert.equal(await render({ spin: {}, bet: 1 }), null);
  assert.equal(await render({ spin: {}, bet: 1 }), null);
  assert.equal(log.mock.callCount(), 1);
});
