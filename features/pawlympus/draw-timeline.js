// Turns one spin into a list of moments. playSpin() calls show(state, delayMs)
// for every GIF frame and returns the last state, which is also the final PNG.
import { CELL_H, GRID, HEADER, STATUS } from './art-temple.js';
import { cellCenter, formatNumber, formatPoints } from './draw-scene.js';

const COLUMNS = 6;
const ROWS = 5;
const MAX_WIN = 500_000;
const FRAME = 50;
export const MAX_DURATION = 12_000;
const ROW_FALL_MS = 135; // one row; longer falls speed up like real gravity
const SPARK = { crown: '#ffd84f', hourglass: '#7fefff', ring: '#ffc2ae', goblet: '#ffffff', red: '#ff8a8a', purple: '#dca6ff', yellow: '#fff2a0', green: '#9df7bd', blue: '#aee6ff' };
const TIERS = [[50_000, 'LEGENDARY WIN', 4], [10_000, 'EPIC WIN', 3], [5_000, 'HUGE WIN', 2], [2_000, 'BIG WIN', 1]];

const key = (column, row) => column * ROWS + row;
const sum = values => values.reduce((total, value) => total + value, 0);

// Where each cell of the next grid comes from: rows above 0 are off screen.
export function fallRows(step) {
  const gone = new Set(step.wins.flatMap(win => win.cells.map(([column, row]) => key(column, row))));
  const from = [];
  for (let column = 0; column < COLUMNS; column += 1) {
    const kept = [];
    for (let row = 0; row < ROWS; row += 1) if (!gone.has(key(column, row))) kept.push(row);
    const added = ROWS - kept.length;
    from.push([...Array.from({ length: added }, (_, row) => row - added), ...kept]);
  }
  return from;
}

// Position of a falling symbol, with a small squash when it lands.
function falling(distance, time) {
  if (time < 0) return { offset: -distance, stretch: 1 };
  const landing = Math.sqrt(distance) * ROW_FALL_MS;
  if (time < landing) return { offset: (time / ROW_FALL_MS) ** 2 - distance, stretch: 1.04 };
  const after = time - landing;
  if (after < 60) return { offset: 0, stretch: 0.92 };
  if (after < 120) return { offset: 0, stretch: 1.05 };
  return { offset: 0, stretch: 1 };
}

function gridItems(grid, change = () => ({})) {
  const items = [];
  for (let column = 0; column < COLUMNS; column += 1) {
    for (let row = ROWS - 1; row >= 0; row -= 1) {
      const cell = grid[column][row];
      const [x, y] = cellCenter(column, row);
      const { offset = 0, ...rest } = change(cell, column, row);
      if (offset * CELL_H + y > GRID.y - CELL_H) items.push({ cell, x, y: y + offset * CELL_H, ...rest });
    }
  }
  return items;
}

// One label per winning symbol, on the winning cell nearest the group's middle,
// kept apart so that two labels never cover each other.
function winMarks(step, bet) {
  const rows = new Set();
  return step.wins.map(win => {
    const middle = sum(win.cells.map(([column]) => column)) / win.cells.length;
    const height = sum(win.cells.map(([, row]) => row)) / win.cells.length;
    const near = ([column, row]) => Math.abs(column - middle) + Math.abs(row - height);
    const free = win.cells.filter(([, row]) => !rows.has(row));
    const [column, row] = (free.length ? free : win.cells).toSorted((a, b) => near(a) - near(b))[0];
    rows.add(row);
    const [x, y] = cellCenter(column, row);
    return { text: `+${formatPoints(win.pay, bet)}`, x, y: y + 14 };
  });
}

function burst(wins, progress) {
  const sparks = [];
  for (const { id, cells } of wins) {
    for (const [column, row] of cells) {
      const [x, y] = cellCenter(column, row);
      for (let i = 0; i < 5; i += 1) {
        const angle = i * 1.257 + column + row * 0.7;
        const reach = 14 + progress * 26;
        sparks.push({ x: x + Math.cos(angle) * reach, y: y + Math.sin(angle) * reach, r: 12 * (1.15 - progress), fill: SPARK[id] });
      }
    }
  }
  return sparks;
}

// `skip` tumbles are left out of the middle; their wins still count.
function play(spin, bet, show, { pace, frame, skip }) {
  const { free } = spin;
  const usesOrbs = spin.symbolWin > 0 && spin.orbs.length > 0;
  const added = usesOrbs ? sum(spin.orbs) : 0;
  const shownWin = hundredths => formatPoints(Math.min(hundredths, spin.win), bet);
  const won = (hundredths, more) => ({ main: shownWin(hundredths), unit: 'Fur Points', pill: `×${formatNumber(Math.min(hundredths, spin.win) / 100)} bet`, tone: 'win', ...more });
  const left = spins => `FREE SPIN ${spin.number}  ·  ${spins} left`;
  const header = {
    left: left(spin.spinsLeft - spin.freeSpinsWon),
    right: `TOTAL ×${formatNumber(spin.totalMultiplier - (free ? added : 0))}`,
  };
  let state = { free, header, status: { main: 'Good luck!', pill: `Bet ${formatNumber(bet)}` }, items: [] };
  const next = (change, delay) => {
    state = { ...state, dim: 0, sparks: null, marks: null, flash: 0, comets: null, ...change };
    show(state, delay);
  };
  // Runs an animation part: `ms` long, shorter when a big round is sped up.
  const run = (ms, render, speed = pace) => {
    const count = Math.max(2, Math.round((ms * speed) / frame));
    for (let i = 1; i <= count; i += 1) next(render((i / count) * ms, i / count), frame);
  };

  next({}, 150);
  const [first] = spin.steps;
  const stagger = free ? 65 : 130;
  run(stagger * 5 + 4 * 22 + Math.sqrt(5.5) * ROW_FALL_MS + 130, time => ({
    items: gridItems(first.grid, (cell, column, row) => falling(5.5, time - column * stagger - (ROWS - 1 - row) * 22)),
  }), 1);

  let total = 0;
  const skipFrom = Math.ceil((spin.steps.length - skip) / 2);
  const skipped = index => index >= skipFrom && index < skipFrom + skip;
  spin.steps.forEach((step, index) => {
    if (!step.wins.length) return;
    total += step.win;
    if (skipped(index)) return;
    const winners = new Set(step.wins.flatMap(win => win.cells.map(([column, row]) => key(column, row))));
    const marks = winMarks(step, bet);
    const status = won(total);
    const highlight = grow => ({
      status,
      dim: 0.6,
      marks,
      items: gridItems(step.grid, (cell, column, row) => (winners.has(key(column, row)) ? { front: true, plate: 1, grow } : {})),
    });
    const beat = Math.max(frame, Math.round((115 * pace) / 10) * 10);
    next({ ...highlight(1.1), marks: marks.map(mark => ({ ...mark, grow: 1.15 })) }, beat);
    next(highlight(0.96), beat);
    next(highlight(1.06), beat * 2);
    run(150, (time, progress) => ({
      status,
      marks: progress < 1 ? marks : null,
      sparks: burst(step.wins, progress),
      items: gridItems(step.grid, (cell, column, row) => (winners.has(key(column, row)) ? { grow: progress < 0.5 ? 0.7 : 0 } : {})),
    }));
    const after = spin.steps[index + 1];
    if (!after || skipped(index + 1)) return;
    const from = fallRows(step);
    const farthest = Math.max(...from.flatMap(rows => rows.map((source, row) => row - source)));
    run(Math.sqrt(farthest) * ROW_FALL_MS + 5 * 14 + 120, time => ({
      items: gridItems(after.grid, (cell, column, row) => falling(row - from[column][row], time - column * 14)),
    }));
  });

  const { grid } = spin.steps.at(-1);
  if (usesOrbs) {
    const places = [];
    grid.forEach((cells, column) => cells.forEach((cell, row) => cell.id === 'orb' && places.push({ cell, column, row })));
    const target = free ? [HEADER.x + HEADER.w - 92, HEADER.y + 20] : [STATUS.x + STATUS.w - 60, STATUS.y + 28];
    const gap = Math.min(260, 1400 / places.length);
    const travel = 300;
    const before = free ? spin.totalMultiplier - added : 0;
    run(150 + gap * (places.length - 1) + travel, time => {
      const comets = [];
      const lit = new Map();
      let sofar = before;
      let arrived = 0;
      places.forEach(({ cell, column, row }, i) => {
        const progress = (time - 150 - i * gap) / travel;
        lit.set(key(column, row), progress > -0.5 ? 1 : 0);
        if (progress >= 1) {
          sofar += cell.value;
          arrived += 1;
        } else if (progress > 0) {
          const [x, y] = cellCenter(column, row);
          comets.push({ x: x + (target[0] - x) * progress, y: y + (target[1] - y) * progress - Math.sin(progress * Math.PI) * 24, r: 22 - progress * 6, value: cell.value, text: `×${cell.value}` });
        }
      });
      return {
        comets,
        header: free ? { ...header, right: `TOTAL ×${formatNumber(sofar)}`, pulse: arrived ? 1 : 0 } : header,
        status: free || !arrived ? won(total) : { ...won(total), tone: 'orb', pill: `×${formatNumber(sofar)}` },
        items: gridItems(grid, (cell, column, row) => (lit.get(key(column, row)) ? { glow: 1, grow: 1.08 } : {})),
      };
    });
    next({ status: { ...won(total), tone: 'orb', pill: `×${formatNumber(spin.multiplier)}`, pulse: 1 } }, 450);
    const goal = spin.symbolWin * spin.multiplier;
    run(300, (time, progress) => ({
      flash: progress < 0.4 ? 0.3 : 0,
      items: gridItems(grid),
      status: won(Math.round(total + (goal - total) * progress), { pulse: 1 }),
    }));
    total = goal;
  }

  if (spin.scatterWin > 0 || spin.freeSpinsWon > 0) {
    total += spin.scatterWin;
    // The label goes to a middle row where it covers no wolf, if there is one.
    const labelRow = [2, 1, 3, 0, 4].find(row => grid[2][row].id !== 'scatter' && grid[3][row].id !== 'scatter') ?? 2;
    const label = spin.scatterWin > 0 ? [{ text: `+${formatPoints(spin.scatterWin, bet)}`, x: GRID.x + GRID.w / 2, y: cellCenter(0, labelRow)[1] }] : null;
    const status = total > 0 ? won(total) : state.status;
    for (const strong of [1, 0, 1, 0]) {
      next({
        status,
        marks: label,
        dim: 0.6,
        items: gridItems(grid, cell => (cell.id === 'scatter' ? { front: true, glow: 1 + strong * 0.4, grow: 1 + strong * 0.14 } : {})),
      }, 140);
    }
  }

  // The final picture.
  const items = gridItems(grid, cell => (spin.freeSpinsWon && cell.id === 'scatter' ? { front: true, glow: 1 } : usesOrbs && cell.id === 'orb' ? { glow: 1 } : {}));
  const status = spin.win > 0
    ? won(spin.win)
    : { main: free ? 'No win' : 'No win this time', pill: free ? `Bonus ${formatPoints(spin.runningTotal, bet)}` : `Bet ${formatNumber(bet)}` };
  const last = { items, status, header: { ...state.header, left: left(spin.spinsLeft) } };
  const banner = bannerFor(spin, bet);
  if (banner) {
    for (const grow of [0.35, 0.85, 1.07]) next({ ...last, dim: 0.35, banner: { ...banner, grow } }, FRAME);
    next({ ...last, dim: 0.35, banner }, 1500);
  } else {
    const played = Math.round((spin.win > 0 ? 1000 : free ? 800 : 1150) / 10) * 10;
    next(last, played);
  }
  return state;
}

export function bannerFor(spin, bet) {
  const detail = spin.win > 0 ? formatPoints(spin.win, bet) : '';
  if (spin.runningTotal >= MAX_WIN) return { title: 'MAX WIN', detail, tier: 4 };
  if (spin.freeSpinsWon > 0) {
    return { title: `${spin.free ? '+' : ''}${spin.freeSpinsWon} FREE SPINS`, detail: detail && `+${detail}`, tier: spin.free ? 0 : 2 };
  }
  const tier = TIERS.find(([least]) => spin.win >= least);
  return tier ? { title: tier[1], detail, tier: tier[2] } : null;
}

// Long tumble chains are sped up until the spin fits the time limit. If that is
// not enough, some tumbles in the middle are left out.
export function playSpin({ spin, bet, show, frame = FRAME, limit = MAX_DURATION }) {
  const options = { pace: 1, frame, skip: 0 };
  const most = Math.max(0, spin.steps.length - 3);
  for (;;) {
    let length = 0;
    play(spin, bet, (state, delay) => { length += delay; }, options);
    if (length <= limit) break;
    if (options.pace > 0.4) options.pace *= 0.93;
    else if (options.skip < most) options.skip += 1;
    else break;
  }
  return play(spin, bet, show, options);
}

// Pictures that hold every colour the animation uses, to choose the palette from.
export function paletteStates(free) {
  const ids = ['crown', 'hourglass', 'ring', 'goblet', 'red', 'purple', 'yellow', 'green', 'blue', 'scatter'];
  const orbs = [2, 8, 15, 50, 500];
  const cells = [...ids.map(id => ({ id })), ...orbs.map(value => ({ id: 'orb', value }))];
  const grid = Array.from({ length: COLUMNS }, (_, column) => Array.from({ length: ROWS }, (__, row) => cells[(column * ROWS + row) % cells.length]));
  const header = { left: 'FREE SPIN 10', right: 'TOTAL ×100', pulse: 1 };
  const plain = { free, header: { ...header, pulse: 0 }, status: { main: '1,234', unit: 'Fur Points', pill: '×10', tone: 'orb' }, items: gridItems(grid) };
  const lit = gridItems(grid, (cell, column) => (column < 3 ? { front: true, plate: 1 } : column === 3 ? { glow: 1 } : {}));
  return [
    plain,
    plain,
    { ...plain, header, dim: 0.6, items: lit, marks: [{ text: '+123', x: 100, y: 100 }], status: { ...plain.status, tone: 'win' } },
    ...[0, 1, 2, 3, 4].map(tier => ({ ...plain, dim: 0.35, banner: { title: 'BIG WIN', detail: '1,234', tier } })),
  ];
}

