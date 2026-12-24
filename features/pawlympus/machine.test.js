import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COLUMNS, FREE_SPINS, MAX_WIN, ROWS, SYMBOLS, WEIGHTS, applyOrbs, costOf, fairPayout, findWins,
  freeSpinsFor, playRound, playSteps, scatterPay, settleSpin, symbolPay, tumble,
} from './machine.js';

// A fast random source (mulberry32) that gives the same rounds on every run.
function seeded(seed) {
  let state = seed;
  return max => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return Math.floor(((value ^ (value >>> 14)) >>> 0) / 2 ** 32 * max);
  };
}

const orb = value => ({ id: 'orb', value });

// A full grid without wins, except for the cells given first.
function gridOf(...cells) {
  const filler = SYMBOLS.map(({ id }) => ({ id })).filter(({ id }) => !cells.some(cell => cell.id === id));
  const all = Array.from({ length: COLUMNS * ROWS }, (_, index) => cells[index] ?? filler[index % filler.length]);
  return Array.from({ length: COLUMNS }, (_, x) => all.slice(x * ROWS, (x + 1) * ROWS));
}
const many = (count, id) => Array(count).fill({ id });

// The finished tumbles of a made-up spin: what it won, and what is left on the grid.
const stepsOf = (win, ...cells) => [{ grid: gridOf(), wins: [], win }, { grid: gridOf(...cells), wins: [], win: 0 }];

test('symbols pay by how many there are, anywhere on the grid', () => {
  const table = {
    crown: [1000, 2500, 5000], hourglass: [250, 1000, 2500], ring: [200, 500, 1500],
    goblet: [150, 200, 1200], red: [100, 150, 1000], purple: [80, 120, 800],
    yellow: [50, 100, 500], green: [40, 90, 400], blue: [25, 75, 200],
  };
  assert.deepEqual(SYMBOLS.map(({ id }) => id), Object.keys(table));
  for (const symbol of SYMBOLS) {
    const [few, some, lots] = table[symbol.id];
    assert.deepEqual([0, 7, 8, 9, 10, 11, 12, 30].map(count => symbolPay(symbol, count)), [0, 0, few, few, some, some, lots, lots]);
  }
  assert.deepEqual([0, 3, 4, 5, 6, 30].map(scatterPay), [0, 0, 300, 500, 10_000, 10_000]);
});

test('finds every winning symbol with its cells', () => {
  assert.deepEqual(findWins(gridOf(...many(7, 'crown'))), []);
  const wins = findWins(gridOf(...many(10, 'blue'), ...many(8, 'crown')));
  assert.deepEqual(wins.map(({ id, count, pay }) => [id, count, pay]), [['crown', 8, 1000], ['blue', 10, 75]]);
  assert.deepEqual(wins[0].cells, [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [3, 0], [3, 1], [3, 2]]);
  assert.deepEqual(findWins(gridOf(...many(9, 'scatter'), ...Array(9).fill(orb(2)))), []);
});

test('a tumble drops what is left in order and keeps scatters and orbs', () => {
  const grid = gridOf();
  grid[0] = [{ id: 'ring' }, { id: 'blue' }, orb(5), { id: 'blue' }, { id: 'scatter' }];
  grid[1] = many(5, 'blue');
  const next = tumble(grid, [{ id: 'blue' }], () => ({ id: 'new' }));
  assert.deepEqual(next[0], [{ id: 'new' }, { id: 'new' }, { id: 'ring' }, orb(5), { id: 'scatter' }]);
  assert.deepEqual(next[1], many(5, 'new'));
  assert.equal(grid[0][1].id, 'blue', 'the old grid stays as it was');
});

test('the orbs of a paid spin are added up and multiply its symbol win, not its scatter pay', () => {
  const spin = settleSpin(stepsOf(150, orb(2), orb(10), orb(3), ...many(4, 'scatter')), null);
  assert.deepEqual(spin.orbs, [2, 10, 3]);
  assert.equal(spin.multiplier, 15);
  assert.equal(spin.win, 150 * 15 + 300);
  assert.equal(spin.freeSpinsWon, FREE_SPINS);
  assert.equal(spin.spinsLeft, FREE_SPINS);
  assert.equal(spin.totalMultiplier, 0, 'the free spins start without a multiplier');
  assert.equal(settleSpin(stepsOf(150), null).win, 150);
  assert.equal(settleSpin(stepsOf(0, orb(500)), null).win, 0);
});

test('free spins only add orbs to the total, and only use it, on a win with an orb', () => {
  assert.deepEqual(applyOrbs(true, 100, [5, 3], 10), { multiplier: 18, totalMultiplier: 18 });
  assert.deepEqual(applyOrbs(true, 100, [], 10), { multiplier: 1, totalMultiplier: 10 });
  assert.deepEqual(applyOrbs(true, 0, [5], 10), { multiplier: 1, totalMultiplier: 10 });

  const first = settleSpin(stepsOf(0, ...many(4, 'scatter')), null);
  const second = settleSpin(stepsOf(100, orb(8)), first);
  const third = settleSpin(stepsOf(100), second);
  const fourth = settleSpin(stepsOf(100, orb(2)), third);
  assert.deepEqual([first, second, third, fourth].map(({ win }) => win), [300, 800, 100, 1000]);
  assert.deepEqual([first, second, third, fourth].map(({ number }) => number), [0, 1, 2, 3]);
  assert.deepEqual([first, second, third, fourth].map(({ spinsLeft }) => spinsLeft), [15, 14, 13, 12]);
  assert.equal(fourth.runningTotal, 2200);
});

test('4 scatters start the free spins and 3 add more during them', () => {
  assert.deepEqual([3, 4, 6].map(count => freeSpinsFor(false, count)), [0, 15, 15]);
  assert.deepEqual([2, 3, 6].map(count => freeSpinsFor(true, count)), [0, 5, 5]);
  const before = { number: 14, spinsLeft: 1, totalMultiplier: 0, runningTotal: 300 };
  const three = settleSpin(stepsOf(0, ...many(3, 'scatter')), before);
  assert.deepEqual([three.freeSpinsWon, three.spinsLeft, three.win], [5, 5, 0]);
  const four = settleSpin(stepsOf(0, ...many(4, 'scatter')), before);
  assert.deepEqual([four.freeSpinsWon, four.spinsLeft, four.win], [5, 5, 300]);
});

test('a round stops at the biggest win, and the last spin only gets what is left', () => {
  const before = { number: 3, spinsLeft: 12, totalMultiplier: 90, runningTotal: MAX_WIN - 1000 };
  const spin = settleSpin(stepsOf(100, orb(10), ...many(3, 'scatter')), before);
  assert.deepEqual([spin.win, spin.runningTotal, spin.spinsLeft, spin.freeSpinsWon], [1000, MAX_WIN, 0, 0]);
  assert.equal(settleSpin(stepsOf(5000, orb(500), ...many(4, 'scatter')), null).spinsLeft, 0);
});

test('a broken random source still ends the round', () => {
  for (const mode of ['normal', 'ante', 'buy']) {
    for (const randomInt of [() => 0, max => max - 1, max => max >> 1]) {
      const { spins, total } = playRound(mode, randomInt);
      assert.ok(total <= MAX_WIN);
      assert.ok(spins.every(({ steps }) => steps.length < 50 && !findWins(steps.at(-1).grid).length));
    }
  }
});

test('a bought spin always has 4 scatters, spread evenly over the grid', () => {
  const randomInt = seeded(1);
  const rounds = 6000;
  const seen = Array(COLUMNS * ROWS).fill(0);
  for (let i = 0; i < rounds; i += 1) {
    const cells = playSteps('buy', randomInt)[0].grid.flat();
    const scatters = cells.flatMap(({ id }, index) => (id === 'scatter' ? [index] : []));
    assert.ok(scatters.length >= 4);
    scatters.forEach(index => { seen[index] += 1; });
  }
  // Around 815 each, with a standard deviation of about 27.
  assert.ok(seen.every(count => count > 680 && count < 950), seen.join(' '));
});

test('every step follows from the one before it and all sums add up', () => {
  const randomInt = seeded(2);
  for (const [mode, rounds] of [['normal', 3000], ['ante', 3000], ['buy', 200]]) {
    for (let i = 0; i < rounds; i += 1) {
      const round = playRound(mode, randomInt);
      let runningTotal = 0;
      let totalMultiplier = 0;
      let spinsLeft = 0;
      assert.equal(round.mode, mode);
      round.spins.forEach((spin, number) => {
        spin.steps.forEach(({ grid, wins, win }, index) => {
          assert.ok(grid.length === COLUMNS && grid.every(column => column.length === ROWS));
          assert.deepEqual(wins, findWins(grid));
          assert.equal(win, wins.reduce((sum, { pay }) => sum + pay, 0));
          assert.equal(wins.length === 0, index === spin.steps.length - 1);
          if (index === 0) return;
          const before = spin.steps[index - 1];
          const left = tumble(before.grid, before.wins, () => null);
          left.forEach((column, x) => column.forEach((cell, y) => cell && assert.deepEqual(grid[x][y], cell)));
        });
        const cells = spin.steps.at(-1).grid.flat();
        assert.deepEqual(spin.orbs, cells.filter(({ id }) => id === 'orb').map(({ value }) => value));
        assert.equal(spin.scatters, cells.filter(({ id }) => id === 'scatter').length);
        assert.equal(spin.symbolWin, spin.steps.reduce((sum, { win }) => sum + win, 0));
        assert.equal(spin.free, number > 0);
        assert.equal(spin.number, number);
        if (spin.free && spin.symbolWin) totalMultiplier += spin.orbs.reduce((sum, value) => sum + value, 0);
        assert.equal(spin.totalMultiplier, totalMultiplier);
        if (!round.capped) assert.equal(spin.win, spin.symbolWin * spin.multiplier + spin.scatterWin);
        runningTotal += spin.win;
        assert.equal(spin.runningTotal, runningTotal);
        spinsLeft += spin.freeSpinsWon - (spin.free ? 1 : 0);
        if (!round.capped) assert.equal(spin.spinsLeft, spinsLeft);
      });
      assert.equal(round.total, runningTotal);
      assert.equal(round.spins.at(-1).spinsLeft, 0);
      assert.equal(round.capped, round.total === MAX_WIN);
      assert.ok(round.spins.length > 1 || mode !== 'buy');
    }
  }
});

test('the ante costs a quarter more and buying costs 100 bets', () => {
  assert.deepEqual([1, 4, 5, 100].map(bet => costOf(bet, 'normal')), [1, 4, 5, 100]);
  assert.deepEqual([4, 8, 100].map(bet => costOf(bet, 'ante')), [5, 10, 125]);
  assert.deepEqual([1, 25].map(bet => costOf(bet, 'buy')), [100, 2500]);
});

test('a leftover fraction of a point is paid with that probability', () => {
  for (const [bet, hundredths] of [[1, 25], [3, 75], [7, 90], [1, 340], [10, 250], [5, 0]]) {
    let paid = 0;
    for (let roll = 0; roll < 100; roll += 1) paid += fairPayout(bet, hundredths, () => roll);
    assert.equal(paid, bet * hundredths, `bet ${bet} at ${hundredths}`);
  }
  assert.equal(fairPayout(10, 250, () => assert.fail('nothing to round')), 25);
});

// The exact payback needs millions of rounds, so this only catches big mistakes in the weights.
// It leaves out the rare huge wins, which would make a short run jump around.
test('wins come about as often and as big as they should', () => {
  const randomInt = seeded(3);
  const rounds = 40_000;
  let hits = 0;
  let paid = 0;
  for (let i = 0; i < rounds; i += 1) {
    const spin = settleSpin(playSteps('normal', randomInt), null);
    if (spin.win) hits += 1;
    paid += Math.min(spin.win, 10_000);
  }
  assert.ok(Math.abs(hits / rounds - 0.287) < 0.012, `hit rate ${hits / rounds}`);
  assert.ok(Math.abs(paid / rounds / 100 - 0.7) < 0.1, `base game pays ${paid / rounds / 100}`);

  const bonuses = 1500;
  let bonusPaid = 0;
  for (let i = 0; i < bonuses; i += 1) bonusPaid += Math.min(playRound('buy', randomInt).total, 100_000);
  assert.ok(Math.abs(bonusPaid / bonuses / 100 - 93) < 20, `a bought round pays ${bonusPaid / bonuses / 100}`);

  // How often 4 or more scatters end up on the grid comes down to this one weight.
  assert.ok(WEIGHTS.normal.scatter < WEIGHTS.ante.scatter);
});
