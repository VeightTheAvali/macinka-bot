import { show } from '../blackjack/cards.js';

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♠', '♥', '♦', '♣'];
const PAYBACK_PERCENT = 97;
// A game pays out by itself at this multiplier (×500).
export const MAX_MULTIPLIER = 50_000;

// Every card is drawn from a full deck, so the odds only depend on the card on the table.
export const drawCard = randomInt => ({ rank: RANKS[randomInt(RANKS.length)], suit: SUITS[randomInt(SUITS.length)] });

export const showCard = card => show([card]);

export function isRight(guess, card, next) {
  const difference = RANKS.indexOf(next.rank) - RANKS.indexOf(card.rank);
  return guess === 'higher' ? difference > 0 : difference < 0;
}

// The multiplier in hundredths after one more right guess, or null when that guess can't be right.
export function multiplierAfter(multiplier, guess, card) {
  const position = RANKS.indexOf(card.rank);
  const winning = guess === 'higher' ? RANKS.length - 1 - position : position;
  if (winning === 0) return null;
  return Math.min(MAX_MULTIPLIER, Math.floor(multiplier * PAYBACK_PERCENT * RANKS.length / (100 * winning)));
}
