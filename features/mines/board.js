export const TILES = 20;
export const MAX_MINES = 10;
// A game pays out by itself at this multiplier (×500), so one lucky board can't break the economy.
export const MAX_MULTIPLIER = 50_000;
const PAYBACK_PERCENT = 97;

// The multiplier in hundredths after `opened` safe tiles: 97% divided by the chance to get there.
export function multiplier(mines, opened) {
  if (opened === 0) return 100;
  let fair = 1;
  for (let i = 0; i < opened; i += 1) fair *= (TILES - i) / (TILES - mines - i);
  // The tiny addition keeps a result like 193.9999999 from losing a hundredth.
  return Math.min(MAX_MULTIPLIER, Math.floor(PAYBACK_PERCENT * fair + 1e-9));
}

export function placeMines(count, randomInt) {
  const mines = new Set();
  while (mines.size < count) mines.add(randomInt(TILES));
  return mines;
}
