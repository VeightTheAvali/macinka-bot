// All amounts are whole hundredths of the bet (250 = ×2.50).
export const COLUMNS = 6;
export const ROWS = 5;
// A round ends by itself at ×5000, so one lucky round can't break the economy.
export const MAX_WIN = 500_000;
export const FREE_SPINS = 15;
const EXTRA_SPINS = 5;
const BUY_SCATTERS = 4;

// Best first. `pays` is for 8-9, 10-11 and 12+ of the symbol anywhere on the grid.
export const SYMBOLS = [
  { id: 'crown', name: 'Crown', emoji: '👑', pays: [1000, 2500, 5000] },
  { id: 'hourglass', name: 'Hourglass', emoji: '⏳', pays: [250, 1000, 2500] },
  { id: 'ring', name: 'Ring', emoji: '💍', pays: [200, 500, 1500] },
  { id: 'goblet', name: 'Goblet', emoji: '🏆', pays: [150, 200, 1200] },
  { id: 'red', name: 'Red gem', emoji: '🔴', pays: [100, 150, 1000] },
  { id: 'purple', name: 'Purple gem', emoji: '🟣', pays: [80, 120, 800] },
  { id: 'yellow', name: 'Yellow gem', emoji: '🟡', pays: [50, 100, 500] },
  { id: 'green', name: 'Green gem', emoji: '🟢', pays: [40, 90, 400] },
  { id: 'blue', name: 'Blue gem', emoji: '🔵', pays: [25, 75, 200] },
];
export const SCATTER = { id: 'scatter', name: 'Thunder Wolf', emoji: '🐺' };
export const ORB = { id: 'orb', name: 'Thunder Orb', emoji: '⚡' };

const ORB_VALUES = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100, 250, 500];

// How often each thing drops into a cell, as parts of the sum of a row. The rows are tuned by
// simulation so every mode pays back about 96.5% of its cost. `orbs` follows ORB_VALUES.
const SYMBOL_WEIGHTS = [800, 880, 900, 930, 960, 1000, 1150, 1400, 2000];
const PAID_ORBS = [2500, 2000, 1500, 1000, 800, 600, 500, 400, 300, 200, 100, 50, 20, 4, 1];
const FREE_ORBS = [2000, 1800, 1500, 1200, 1000, 800, 700, 600, 500, 400, 200, 100, 40, 8, 2];
export const WEIGHTS = {
  normal: { symbols: SYMBOL_WEIGHTS, scatter: 174, orb: 125, orbs: PAID_ORBS },
  ante: { symbols: SYMBOL_WEIGHTS, scatter: 212, orb: 139, orbs: PAID_ORBS },
  // Its 4 guaranteed scatters come on top of these, so a low weight keeps 5 or 6 as rare as usual.
  buy: { symbols: SYMBOL_WEIGHTS, scatter: 30, orb: 125, orbs: PAID_ORBS },
  free: { symbols: SYMBOL_WEIGHTS, scatter: 160, orb: 496, orbs: FREE_ORBS },
};

// Real rounds never get near this many tumbles. It only stops a broken random source.
const MAX_STEPS = 40;

const SYMBOL_CELLS = SYMBOLS.map(({ id }) => Object.freeze({ id }));
const SCATTER_CELL = Object.freeze({ id: 'scatter' });
const ORB_CELLS = ORB_VALUES.map(value => Object.freeze({ id: 'orb', value }));

const repeat = (items, weights) => items.flatMap((item, index) => Array(weights[index]).fill(item));

// Every weight becomes that many entries in a list, so one random index draws a cell.
const DROPS = Object.fromEntries(Object.entries(WEIGHTS).map(([mode, { symbols, scatter, orb, orbs }]) => [mode, {
  cells: repeat([...SYMBOL_CELLS, SCATTER_CELL, null], [...symbols, scatter, orb]),
  orbs: repeat(ORB_CELLS, orbs),
}]));

// `null` in the list stands for an orb, which needs a second draw for its value.
function drawCell({ cells, orbs }, randomInt) {
  return cells[randomInt(cells.length)] ?? orbs[randomInt(orbs.length)];
}

// The ante costs 1.25 bets, so it only takes bets that are a multiple of ANTE_STEP. Rounding the cost
// up instead would make small bets pay back far less (a bet of 1 would cost 2).
export const ANTE_STEP = 4;
export function costOf(bet, mode) {
  if (mode === 'buy') return bet * 100;
  return mode === 'ante' ? bet * 5 / ANTE_STEP : bet;
}

// Whole points for a win. The leftover fraction of a point is paid as one more point with that
// probability, so small bets pay back as much as big ones.
export function fairPayout(bet, hundredths, randomInt) {
  const amount = bet * hundredths;
  const leftover = amount % 100;
  return (amount - leftover) / 100 + (leftover > 0 && randomInt(100) < leftover ? 1 : 0);
}

export function symbolPay({ pays }, count) {
  if (count < 8) return 0;
  if (count < 10) return pays[0];
  return count < 12 ? pays[1] : pays[2];
}

export function scatterPay(count) {
  if (count < 4) return 0;
  if (count === 4) return 300;
  return count === 5 ? 500 : 10_000;
}

export function findWins(grid) {
  const cells = Object.fromEntries(SYMBOLS.map(({ id }) => [id, []]));
  grid.forEach((column, x) => column.forEach(({ id }, y) => cells[id]?.push([x, y])));
  return SYMBOLS.filter(({ id }) => cells[id].length >= 8).map(symbol => {
    const count = cells[symbol.id].length;
    return { id: symbol.id, count, pay: symbolPay(symbol, count), cells: cells[symbol.id] };
  });
}

// Takes the winning symbols away, lets the rest fall and fills each column from the top with `draw()`.
export function tumble(grid, wins, draw) {
  const won = new Set(wins.map(({ id }) => id));
  return grid.map(column => {
    const left = column.filter(({ id }) => !won.has(id));
    return [...Array.from({ length: ROWS - left.length }, draw), ...left];
  });
}

// Draws the symbol the grid has the least of, so the refill can never make a win.
function drawSafely(grid, wins) {
  const won = new Set(wins.map(({ id }) => id));
  const counts = SYMBOLS.map(({ id }) => (won.has(id) ? 0 : grid.flat().filter(cell => cell.id === id).length));
  return () => {
    const rarest = counts.indexOf(Math.min(...counts));
    counts[rarest] += 1;
    return SYMBOL_CELLS[rarest];
  };
}

function firstGrid(mode, randomInt) {
  const grid = Array.from({ length: COLUMNS }, () => Array.from({ length: ROWS }, () => drawCell(DROPS[mode], randomInt)));
  if (mode !== 'buy') return grid;
  const free = Array.from({ length: COLUMNS * ROWS }, (_, index) => index);
  for (let i = 0; i < BUY_SCATTERS; i += 1) {
    const [index] = free.splice(randomInt(free.length), 1);
    grid[Math.floor(index / ROWS)][index % ROWS] = SCATTER_CELL;
  }
  return grid;
}

// Tumbles until nothing wins. `mode` is a key of WEIGHTS.
export function playSteps(mode, randomInt) {
  const drops = DROPS[mode];
  const steps = [];
  let grid = firstGrid(mode, randomInt);
  while (true) {
    const wins = findWins(grid);
    steps.push({ grid, wins, win: wins.reduce((sum, { pay }) => sum + pay, 0) });
    if (!wins.length) return steps;
    grid = tumble(grid, wins, steps.length < MAX_STEPS ? () => drawCell(drops, randomInt) : drawSafely(grid, wins));
  }
}

// Orbs only matter on a spin with a symbol win. The paid spin multiplies by their sum. A free spin
// adds the sum to the round's total multiplier and uses that whole total.
export function applyOrbs(free, symbolWin, orbs, totalBefore) {
  if (!symbolWin || !orbs.length) return { multiplier: 1, totalMultiplier: totalBefore };
  const sum = orbs.reduce((total, value) => total + value, 0);
  if (!free) return { multiplier: sum, totalMultiplier: totalBefore };
  return { multiplier: totalBefore + sum, totalMultiplier: totalBefore + sum };
}

export function freeSpinsFor(free, scatters) {
  if (free) return scatters >= 3 ? EXTRA_SPINS : 0;
  return scatters >= 4 ? FREE_SPINS : 0;
}

// Turns finished tumbles into a spin. `before` is the spin before it, or null for the paid spin.
// The spin that reaches MAX_WIN only gets what is left up to it, and ends the round.
export function settleSpin(steps, before) {
  const free = before !== null;
  const cells = steps.at(-1).grid.flat();
  const symbolWin = steps.reduce((sum, step) => sum + step.win, 0);
  const orbs = cells.filter(({ id }) => id === 'orb').map(({ value }) => value);
  const scatters = cells.filter(({ id }) => id === 'scatter').length;
  const scatterWin = scatterPay(scatters);
  const { multiplier, totalMultiplier } = applyOrbs(free, symbolWin, orbs, before?.totalMultiplier ?? 0);
  const paidBefore = before?.runningTotal ?? 0;
  const win = Math.min(symbolWin * multiplier + scatterWin, MAX_WIN - paidBefore);
  const runningTotal = paidBefore + win;
  const ended = runningTotal === MAX_WIN;
  const freeSpinsWon = ended ? 0 : freeSpinsFor(free, scatters);
  return {
    free,
    number: free ? before.number + 1 : 0,
    spinsLeft: ended ? 0 : (free ? before.spinsLeft - 1 : 0) + freeSpinsWon,
    steps,
    symbolWin,
    orbs,
    multiplier,
    totalMultiplier,
    scatters,
    scatterWin,
    freeSpinsWon,
    win,
    runningTotal,
  };
}

// `randomInt(n)` returns a whole number from 0 to n - 1.
export function playRound(mode, randomInt) {
  let spin = settleSpin(playSteps(mode, randomInt), null);
  const spins = [spin];
  while (spin.spinsLeft > 0) {
    spin = settleSpin(playSteps('free', randomInt), spin);
    spins.push(spin);
  }
  return { mode, spins, total: spin.runningTotal, capped: spin.runningTotal === MAX_WIN };
}
