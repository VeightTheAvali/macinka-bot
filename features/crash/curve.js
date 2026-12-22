// Multipliers are whole hundredths: 100 is ×1.00.
export const MAX_MULTIPLIER = 10_000;
const PAYBACK_PERCENT = 97;
const PRECISION = 1_000_000;
// ×2 after about 6 seconds, ×10 after 19, ×100 after 38.
const GROWTH_PER_MS = 0.00012;

// The chance to get to a multiplier m is 97% / m, so 97% of bets is paid back on average
// whenever the player cashes out.
export function crashPoint(randomInt) {
  const draw = randomInt(PRECISION) + 1;
  return Math.min(MAX_MULTIPLIER, Math.max(100, Math.floor(PAYBACK_PERCENT * PRECISION / draw)));
}

export const multiplierAt = ms => Math.min(MAX_MULTIPLIER, Math.floor(100 * Math.exp(GROWTH_PER_MS * ms)));

export const msUntil = multiplier => Math.log(multiplier / 100) / GROWTH_PER_MS;
