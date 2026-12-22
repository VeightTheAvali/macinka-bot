const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

// A full shuffled deck. `randomInt(n)` returns a whole number from 0 to n - 1.
export function shuffledDeck(randomInt) {
  const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Best total: one ace counts as 11 when that doesn't go over 21.
export function total(cards) {
  let sum = 0;
  for (const { rank } of cards) {
    if (rank === 'A') sum += 1;
    else sum += Number(rank) || 10;
  }
  return cards.some(card => card.rank === 'A') && sum + 10 <= 21 ? sum + 10 : sum;
}

export const isBlackjack = cards => cards.length === 2 && total(cards) === 21;

export const show = cards => cards.map(({ rank, suit }) => `\`${rank}${suit}\``).join(' ');

// Returns what happened and the payout, which includes the stake.
export function outcome(player, dealer, stake) {
  if (isBlackjack(player) && isBlackjack(dealer)) return { text: 'You both have blackjack.', payout: stake };
  if (isBlackjack(player)) return { text: 'Blackjack!', payout: stake + Math.floor(stake * 1.5) };
  if (isBlackjack(dealer)) return { text: 'The dealer has blackjack.', payout: 0 };
  const mine = total(player);
  const theirs = total(dealer);
  if (mine > 21) return { text: 'Bust!', payout: 0 };
  if (theirs > 21) return { text: 'The dealer busts!', payout: stake * 2 };
  if (mine > theirs) return { text: `${mine} beats ${theirs}.`, payout: stake * 2 };
  if (mine < theirs) return { text: `${theirs} beats ${mine}.`, payout: 0 };
  return { text: `Push, you both have ${mine}.`, payout: stake };
}
