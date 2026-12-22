const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export const POCKETS = 37;
export const NUMBER_PAYOUT = 36;

export function color(number) {
  if (number === 0) return 'green';
  return RED.has(number) ? 'red' : 'black';
}

export const COLOR_EMOJI = { red: '🔴', black: '⚫', green: '🟢' };

// Payouts multiply the bet and include it. Zero loses every one of these.
export const BETS = {
  red: { label: 'red', payout: 2, wins: n => color(n) === 'red' },
  black: { label: 'black', payout: 2, wins: n => color(n) === 'black' },
  even: { label: 'even', payout: 2, wins: n => n > 0 && n % 2 === 0 },
  odd: { label: 'odd', payout: 2, wins: n => n % 2 === 1 },
  low: { label: '1 to 18', payout: 2, wins: n => n >= 1 && n <= 18 },
  high: { label: '19 to 36', payout: 2, wins: n => n >= 19 },
  dozen1: { label: '1st dozen (1 to 12)', payout: 3, wins: n => n >= 1 && n <= 12 },
  dozen2: { label: '2nd dozen (13 to 24)', payout: 3, wins: n => n >= 13 && n <= 24 },
  dozen3: { label: '3rd dozen (25 to 36)', payout: 3, wins: n => n >= 25 },
};

// Where the ball lands. With `win` true or false it only picks pockets where `bet` wins, or loses.
export function spinWheel(bet, win, randomInt) {
  if (win === null) return randomInt(POCKETS);
  const pockets = Array.from({ length: POCKETS }, (_, number) => number).filter(number => bet.wins(number) === win);
  return pockets[randomInt(pockets.length)];
}

export function numberBet(number) {
  return { label: `number ${number}`, payout: NUMBER_PAYOUT, wins: n => n === number };
}
