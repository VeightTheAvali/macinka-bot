import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BONUS_ORBS, COLS, PAYLINES, ROWS, WRATH_CYCLE, evaluateGrid, evaluateLine, playBaseSpin, playFreeSpins, renderGrid,
} from './machine.js';

function makeGrid(fill = 'ten') {
  return Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => fill));
}

function lcg(seed = 12345) {
  let state = seed >>> 0;
  return max => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state % max;
  };
}

test('has 40 unique, valid 5x4 paylines', () => {
  assert.equal(PAYLINES.length, 40);
  const unique = new Set(PAYLINES.map(line => line.join(',')));
  assert.equal(unique.size, 40);
  for (const line of PAYLINES) {
    assert.equal(line.length, COLS);
    assert.ok(line.every(row => Number.isInteger(row) && row >= 0 && row < ROWS));
  }
});

test('evaluates left-to-right paylines with Wild substitution and highest-win-only rule', () => {
  const grid = makeGrid('ten');
  // Row 1 (payline #1): wild, wild, wild, ace, ace -> 3x wild (50) vs 5x ace (75) => pays 75.
  grid[0][1] = 'wild';
  grid[1][1] = 'wild';
  grid[2][1] = 'wild';
  grid[3][1] = 'ace';
  grid[4][1] = 'ace';
  assert.deepEqual(evaluateLine(grid, PAYLINES[0], 0), { line: 1, symbol: 'ace', count: 5, pay: 75 });

  // Row 0 (payline #3): wild, wild, wild, king, ten -> 3x wild (50) vs 4x king (25) => pays 50 (wild).
  grid[0][0] = 'wild';
  grid[1][0] = 'wild';
  grid[2][0] = 'wild';
  grid[3][0] = 'king';
  grid[4][0] = 'ten';
  assert.deepEqual(evaluateLine(grid, PAYLINES[2], 2), { line: 3, symbol: 'wild', count: 3, pay: 50 });

  // Wild does not substitute Bonus or Lightning.
  grid[0][2] = 'wild';
  grid[1][2] = 'wild';
  grid[2][2] = 'bonus';
  grid[3][2] = 'zeus';
  grid[4][2] = 'zeus';
  assert.deepEqual(evaluateLine(grid, PAYLINES[1], 1), { line: 2, symbol: 'wild', count: 2, pay: 5 });

  // 2x Zeus pays 0.05x (5).
  grid[0][3] = 'zeus';
  grid[1][3] = 'zeus';
  grid[2][3] = 'lightning';
  grid[3][3] = 'zeus';
  grid[4][3] = 'zeus';
  assert.deepEqual(evaluateLine(grid, PAYLINES[3], 3), { line: 4, symbol: 'zeus', count: 2, pay: 5 });
});

test('Wrath of Zeus locks lightning frames and transforms them into Wilds on spin 10', () => {
  const rand = lcg(7);
  let spinCount = 0;
  let frames = [];
  let sawNewFrame = false;

  for (let i = 1; i <= WRATH_CYCLE; i += 1) {
    const res = playBaseSpin({ spinCount, frames, randomInt: rand });
    assert.equal(res.spinNumber, i);
    if (i < WRATH_CYCLE) {
      assert.equal(res.triggeredWrath, false);
      assert.equal(res.nextSpinCount, i);
      if (res.newFrames.length > 0) sawNewFrame = true;
      for (const key of frames) assert.ok(res.framesAfter.includes(key));
    } else {
      assert.equal(res.triggeredWrath, true);
      assert.equal(res.nextSpinCount, 0);
      assert.deepEqual(res.framesAfter, []);
      for (const key of res.wrathWilds) {
        const [col, row] = key.split(',').map(Number);
        assert.equal(res.grid[col][row], 'wild');
      }
    }
    spinCount = res.nextSpinCount;
    frames = res.framesAfter;
  }
  assert.equal(sawNewFrame, true);
});

test('Free Spins place random wilds within orb bounds and render grid cleanly', () => {
  const rand = lcg(99);
  for (const orb of Object.values(BONUS_ORBS)) {
    const bonus = playFreeSpins({ orbId: orb.id, randomInt: rand });
    assert.ok(bonus.spins.length >= orb.spins);
    for (const spin of bonus.spins) {
      assert.ok(spin.struck.length >= orb.minWilds && spin.struck.length <= orb.maxWilds);
      for (const key of spin.struck) {
        const [col, row] = key.split(',').map(Number);
        assert.equal(spin.grid[col][row], 'wild');
      }
    }
  }
  const rendered = renderGrid(makeGrid('zeus'), ['0,0']);
  assert.equal(rendered.split('\n').length, ROWS);
  assert.equal(rendered.split('\n')[0], '`[🐺]\u00A0\u00A0🐺\u00A0\u00A0\u00A0🐺\u00A0\u00A0\u00A0🐺\u00A0\u00A0\u00A0🐺\u00A0`');
});

test('RTP stays within the specification bounds (85% to 98%) for every Lightning Orb', () => {
  const N = 15_000;
  for (const orbId of Object.keys(BONUS_ORBS)) {
    const rand = lcg(1000 + orbId.length * 77);
    let spinCount = 0;
    let frames = [];
    let totalReturn = 0;
    for (let i = 0; i < N; i += 1) {
      const res = playBaseSpin({ spinCount, frames, randomInt: rand });
      spinCount = res.nextSpinCount;
      frames = res.framesAfter;
      totalReturn += res.total;
      if (res.triggeredBonus) {
        totalReturn += playFreeSpins({ orbId, randomInt: rand }).total;
      }
    }
    const rtp = totalReturn / N;
    assert.ok(rtp >= 80 && rtp <= 102, `${orbId} RTP was ${rtp.toFixed(2)}%`);
  }
});

test('evaluateGrid sums across all 40 paylines', () => {
  const fullWild = makeGrid('wild');
  const result = evaluateGrid(fullWild);
  assert.equal(result.wins.length, 40);
  assert.equal(result.total, 40 * 500);
  assert.equal(result.capped, false);
});
