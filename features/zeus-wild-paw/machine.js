// Zeus Wild Paw — 5x4 slot with 40 paylines, Wrath of Zeus 10-spin lightning frames,
// and Bonus Free Spins with 3 Lightning Orb choices (based on SYNOT Zeus Wild Thunder).

export const COLS = 5;
export const ROWS = 4;
export const WRATH_CYCLE = 10;
// Max win cap: 1000x total bet (100,000 hundredths).
export const MAX_WIN = 100_000;
export const MAX_FREE_SPINS = 60;

// All 40 fixed paylines (row indices 0..3 from left reel 0 to right reel 4).
export const PAYLINES = [
  [1, 1, 1, 1, 1], // 1
  [2, 2, 2, 2, 2], // 2
  [0, 0, 0, 0, 0], // 3
  [3, 3, 3, 3, 3], // 4
  [1, 2, 3, 2, 1], // 5
  [2, 1, 0, 1, 2], // 6
  [1, 0, 0, 0, 1], // 7
  [2, 3, 3, 3, 2], // 8
  [0, 1, 2, 3, 3], // 9
  [3, 2, 1, 0, 0], // 10
  [1, 1, 2, 1, 1], // 11
  [2, 2, 1, 2, 2], // 12
  [0, 0, 1, 0, 0], // 13
  [3, 3, 2, 3, 3], // 14
  [1, 2, 1, 2, 1], // 15
  [2, 1, 2, 1, 2], // 16
  [0, 0, 0, 1, 0], // 17
  [3, 3, 3, 2, 3], // 18
  [0, 1, 2, 1, 0], // 19
  [3, 2, 1, 2, 3], // 20
  [0, 0, 1, 1, 0], // 21
  [3, 3, 2, 2, 3], // 22
  [0, 1, 0, 1, 0], // 23
  [3, 2, 3, 2, 3], // 24
  [1, 2, 2, 2, 1], // 25
  [2, 1, 1, 1, 2], // 26
  [1, 1, 0, 1, 1], // 27
  [2, 2, 3, 2, 2], // 28
  [1, 0, 1, 0, 1], // 29
  [2, 3, 2, 3, 2], // 30
  [0, 1, 1, 1, 0], // 31
  [3, 2, 2, 2, 3], // 32
  [1, 0, 1, 2, 1], // 33
  [2, 3, 2, 1, 2], // 34
  [0, 1, 0, 0, 0], // 35
  [3, 2, 3, 3, 3], // 36
  [0, 1, 1, 0, 0], // 37
  [3, 2, 2, 3, 3], // 38
  [1, 2, 1, 0, 1], // 39
  [2, 1, 2, 3, 2], // 40
];

// Paytable in hundredths of total bet (e.g. 500 = 5.00x, 5 = 0.05x).
export const SYMBOLS = {
  wild: { id: 'wild', emoji: '🐾', name: 'Wild Paw', pays: { 2: 5, 3: 50, 4: 125, 5: 500 } },
  zeus: { id: 'zeus', emoji: '🐺', name: 'Zeus Wolf', pays: { 2: 5, 3: 50, 4: 125, 5: 500 } },
  hera: { id: 'hera', emoji: '🦊', name: 'Hera Fox', pays: { 3: 15, 4: 75, 5: 200 } },
  aphrodite: { id: 'aphrodite', emoji: '🐱', name: 'Aphrodite Cat', pays: { 3: 15, 4: 75, 5: 200 } },
  helmet: { id: 'helmet', emoji: '🪖', name: 'Helmet', pays: { 3: 10, 4: 50, 5: 150 } },
  harp: { id: 'harp', emoji: '🪕', name: 'Harp', pays: { 3: 10, 4: 50, 5: 150 } },
  vase: { id: 'vase', emoji: '🏺', name: 'Vase', pays: { 3: 10, 4: 50, 5: 150 } },
  fruit: { id: 'fruit', emoji: '🍇', name: 'Fruit Bowl', pays: { 3: 10, 4: 50, 5: 150 } },
  ace: { id: 'ace', emoji: '♠️', name: 'A', pays: { 3: 5, 4: 25, 5: 75 } },
  king: { id: 'king', emoji: '♥️', name: 'K', pays: { 3: 5, 4: 25, 5: 75 } },
  queen: { id: 'queen', emoji: '♦️', name: 'Q', pays: { 3: 5, 4: 25, 5: 75 } },
  jack: { id: 'jack', emoji: '♣️', name: 'J', pays: { 3: 5, 4: 25, 5: 75 } },
  ten: { id: 'ten', emoji: '🔟', name: '10', pays: { 3: 5, 4: 25, 5: 75 } },
  bonus: { id: 'bonus', emoji: '🏛️', name: 'Bonus', pays: {} },
  lightning: { id: 'lightning', emoji: '⚡', name: 'Lightning', pays: {} },
};

// Free Spins Lightning Orb choices: more spins with fewer wilds vs. fewer spins with more wilds,
// tuned to similar expected RTP regardless of choice.
export const BONUS_ORBS = {
  steady: { id: 'steady', label: '15 Spins · 3–5 Wilds', spins: 15, minWilds: 3, maxWilds: 5 },
  balanced: { id: 'balanced', label: '10 Spins · 4–6 Wilds', spins: 10, minWilds: 4, maxWilds: 6 },
  storm: { id: 'storm', label: '5 Spins · 6–7 Wilds', spins: 5, minWilds: 6, maxWilds: 7 },
};

// Weighted symbol tables. Bonus only appears on reels 2, 3, 4 (columns 1, 2, 3).
// Lightning only appears in the base game.
const BASE_WEIGHTS = [
  ['wild', 2],
  ['zeus', 6],
  ['hera', 9],
  ['aphrodite', 9],
  ['helmet', 11],
  ['harp', 11],
  ['vase', 11],
  ['fruit', 11],
  ['ace', 20],
  ['king', 20],
  ['queen', 20],
  ['jack', 20],
  ['ten', 20],
  ['lightning', 8],
];

const FREE_WEIGHTS = [
  ['wild', 2],
  ['zeus', 7],
  ['hera', 9],
  ['aphrodite', 9],
  ['helmet', 11],
  ['harp', 11],
  ['vase', 11],
  ['fruit', 11],
  ['ace', 18],
  ['king', 18],
  ['queen', 18],
  ['jack', 18],
  ['ten', 18],
];

// Per-reel chance of placing one Bonus symbol on reels 2, 3, 4 (columns 1, 2, 3).
const BONUS_CHANCE_BASE = 22; // out of 100 per bonus reel -> ~1.06% trigger chance (1 in ~94 spins)
const BONUS_CHANCE_FREE = 16; // out of 100 per bonus reel -> ~0.41% retrigger chance per free spin

function buildTable(weights) {
  let total = 0;
  const entries = weights.map(([id, weight]) => {
    total += weight;
    return [id, total];
  });
  return { entries, total };
}

const BASE_TABLE = buildTable(BASE_WEIGHTS);
const FREE_TABLE = buildTable(FREE_WEIGHTS);

function drawSymbol(table, randomInt) {
  const roll = randomInt(table.total);
  for (const [id, cutoff] of table.entries) {
    if (roll < cutoff) return id;
  }
  return table.entries.at(-1)[0];
}

export function generateGrid({ free = false, randomInt }) {
  const table = free ? FREE_TABLE : BASE_TABLE;
  const bonusChance = free ? BONUS_CHANCE_FREE : BONUS_CHANCE_BASE;
  const grid = Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => drawSymbol(table, randomInt)));

  // At most one Bonus symbol per middle reel (columns 1, 2, 3).
  for (const col of [1, 2, 3]) {
    if (randomInt(100) < bonusChance) {
      const row = randomInt(ROWS);
      grid[col][row] = 'bonus';
    }
  }
  return grid;
}

export function countBonus(grid) {
  let count = 0;
  for (const col of [1, 2, 3]) {
    if (grid[col].includes('bonus')) count += 1;
  }
  return count;
}

// Evaluates a single payline left-to-right; returns the highest paying win on that line, or null.
export function evaluateLine(grid, line, lineIndex) {
  const lineSymbols = line.map((row, col) => grid[col][row]);

  // 1) Pure Wild run from the left.
  let wildCount = 0;
  while (wildCount < COLS && lineSymbols[wildCount] === 'wild') wildCount += 1;
  const wildPay = SYMBOLS.wild.pays[wildCount] ?? 0;

  // 2) First non-wild symbol from the left (if it can be substituted by Wild).
  let target = null;
  for (const sym of lineSymbols) {
    if (sym === 'wild') continue;
    if (sym === 'bonus' || sym === 'lightning') break;
    target = sym;
    break;
  }

  let symbolCount = 0;
  let symbolPay = 0;
  if (target) {
    for (const sym of lineSymbols) {
      if (sym === target || sym === 'wild') symbolCount += 1;
      else break;
    }
    symbolPay = SYMBOLS[target].pays[symbolCount] ?? 0;
  }

  // Only the highest win on the payline is paid.
  if (wildPay === 0 && symbolPay === 0) return null;
  if (wildPay >= symbolPay) {
    return { line: lineIndex + 1, symbol: 'wild', count: wildCount, pay: wildPay };
  }
  return { line: lineIndex + 1, symbol: target, count: symbolCount, pay: symbolPay };
}

export function evaluateGrid(grid) {
  const wins = [];
  let total = 0;
  for (let i = 0; i < PAYLINES.length; i += 1) {
    const hit = evaluateLine(grid, PAYLINES[i], i);
    if (hit) {
      wins.push(hit);
      total += hit.pay;
    }
  }
  const capped = total > MAX_WIN;
  return { wins, total: capped ? MAX_WIN : total, capped };
}

export const cellKey = (col, row) => `${col},${row}`;

// Plays one base-game spin, updating Wrath of Zeus frames and counter (1..10).
export function playBaseSpin({ spinCount = 0, frames = [], randomInt }) {
  const grid = generateGrid({ free: false, randomInt });
  const nextSpin = (spinCount % WRATH_CYCLE) + 1;
  const frameSet = new Set(frames);
  const newFrames = [];

  for (let col = 0; col < COLS; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      if (grid[col][row] === 'lightning') {
        const key = cellKey(col, row);
        if (!frameSet.has(key)) {
          frameSet.add(key);
          newFrames.push(key);
        }
      }
    }
  }

  const triggeredWrath = nextSpin === WRATH_CYCLE;
  const finalGrid = grid.map(column => [...column]);
  const wrathWilds = [];
  if (triggeredWrath) {
    for (const key of frameSet) {
      const [col, row] = key.split(',').map(Number);
      // Transform all Lightning Frames into Wilds on the 10th spin.
      finalGrid[col][row] = 'wild';
      wrathWilds.push(key);
    }
  }

  const bonusCount = countBonus(finalGrid);
  const triggeredBonus = bonusCount === 3;
  const evaluation = evaluateGrid(finalGrid);

  return {
    rawGrid: grid,
    grid: finalGrid,
    spinNumber: nextSpin,
    nextSpinCount: triggeredWrath ? 0 : nextSpin,
    framesBefore: [...frames],
    framesAfter: triggeredWrath ? [] : [...frameSet],
    newFrames,
    triggeredWrath,
    wrathWilds,
    triggeredBonus,
    ...evaluation,
  };
}

// Plays an entire Free Spins bonus for the chosen Lightning Orb.
export function playFreeSpins({ orbId, randomInt }) {
  const orb = BONUS_ORBS[orbId] ?? BONUS_ORBS.balanced;
  const spins = [];
  let remaining = orb.spins;
  let total = 0;
  let capped = false;
  let retriggers = 0;

  while (remaining > 0 && spins.length < MAX_FREE_SPINS && !capped) {
    remaining -= 1;
    const grid = generateGrid({ free: true, randomInt });

    // Eligible cells for lightning wilds (do not overwrite Bonus symbols).
    const candidates = [];
    for (let col = 0; col < COLS; col += 1) {
      for (let row = 0; row < ROWS; row += 1) {
        if (grid[col][row] !== 'bonus') candidates.push([col, row]);
      }
    }

    const wildTarget = orb.minWilds + randomInt(orb.maxWilds - orb.minWilds + 1);
    const struck = [];
    for (let i = 0; i < wildTarget && candidates.length > 0; i += 1) {
      const pick = randomInt(candidates.length);
      const [col, row] = candidates.splice(pick, 1)[0];
      grid[col][row] = 'wild';
      struck.push(cellKey(col, row));
    }

    const retriggered = countBonus(grid) === 3;
    if (retriggered) {
      retriggers += 1;
      remaining = Math.min(remaining + orb.spins, MAX_FREE_SPINS - spins.length - 1);
    }

    const evaluation = evaluateGrid(grid);
    const nextTotal = total + evaluation.total;
    const spinWin = nextTotal > MAX_WIN ? MAX_WIN - total : evaluation.total;
    total = Math.min(MAX_WIN, nextTotal);
    if (total >= MAX_WIN) capped = true;

    spins.push({
      number: spins.length + 1,
      grid,
      struck,
      retriggered,
      wins: evaluation.wins,
      win: spinWin,
      runningTotal: total,
    });
  }

  return { orb, spins, retriggers, total, capped };
}

// Rounds fractional points fairly using the remainder as a probability (same as Pawlympus).
export function fairPayout(bet, hundredths, randomInt) {
  const exact = bet * hundredths;
  return Math.floor(exact / 100) + (randomInt(100) < exact % 100 ? 1 : 0);
}

const NBSP = '\u00A0';

// Renders the 5x4 grid inside per-row inline code spans so `[`, `]`, and NBSP
// share the exact same monospace width while Discord still renders full-color Twemoji.
export function renderGrid(grid, framedKeys = []) {
  const framed = new Set(framedKeys);
  const rows = [];
  for (let row = 0; row < ROWS; row += 1) {
    const cells = [];
    for (let col = 0; col < COLS; col += 1) {
      const emoji = SYMBOLS[grid[col][row]].emoji;
      cells.push(framed.has(cellKey(col, row)) ? `[${emoji}]` : `${NBSP}${emoji}${NBSP}`);
    }
    rows.push(`\`${cells.join(NBSP)}\``);
  }
  return rows.join('\n');
}

export function payTableFields() {
  return [
    {
      name: 'High Symbols (5× / 4× / 3× / 2×)',
      value: [
        '🐾 **Wild Paw** — 5× / 1.25× / 0.50× / 0.05× (substitutes all except 🏛️ & ⚡)',
        '🐺 **Zeus Wolf** — 5× / 1.25× / 0.50× / 0.05×',
        '🦊 **Hera Fox**, 🐱 **Aphrodite Cat** — 2× / 0.75× / 0.15×',
      ].join('\n'),
    },
    {
      name: 'Mid & Low Symbols (5× / 4× / 3×)',
      value: [
        '🪖 **Helmet**, 🪕 **Harp**, 🏺 **Vase**, 🍇 **Fruit Bowl** — 1.50× / 0.50× / 0.10×',
        '♠️ **A**, ♥️ **K**, ♦️ **Q**, ♣️ **J**, 🔟 **10** — 0.75× / 0.25× / 0.05×',
      ].join('\n'),
    },
    {
      name: '⚡ Wrath of Zeus (10-spin cycle)',
      value: '⚡ **Lightning** symbols leave a `[frame]` on their cell. On spin **10/10**, every locked frame turns into a 🐾 **Wild Paw**! Progress is saved per bet size.',
    },
    {
      name: '🏛️ Bonus Free Spins',
      value: '3× 🏛️ on reels 2, 3, 4 trigger Free Spins. Pick a Lightning Orb (15 spins w/ 3–5 wilds, 10 spins w/ 4–6 wilds, or 5 spins w/ 6–7 wilds). Retriggerable!',
    },
  ];
}
