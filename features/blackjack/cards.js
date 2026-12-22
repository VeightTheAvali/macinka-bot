const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

// Shuffles in place. `randomInt(n)` returns a whole number from 0 to n - 1.
export function shuffle(deck, randomInt) {
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function shuffledDeck(randomInt) {
  return shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit }))), randomInt);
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

export function dealerDraws(dealer, deck) {
  while (total(dealer) < 17) dealer.push(deck.pop());
}

// Plenty for every total: even the rarest dealer hand needed comes up in a few percent of shuffles.
const MAX_SHUFFLES = 2_000;

// Plays the dealer so the player wins (`win` true) or doesn't (false). Only cards the player
// hasn't seen change: the dealer's face-down card and the rest of the deck.
export function dealerDrawsFor(win, hand, randomInt) {
  const [upcard, facedown] = hand.dealer;
  const unseen = [facedown, ...hand.deck];
  for (let i = 0; i < MAX_SHUFFLES; i += 1) {
    const deck = shuffle([...unseen], randomInt);
    const dealer = [upcard, deck.pop()];
    // The dealer would have shown a blackjack right after the deal.
    if (isBlackjack(dealer)) continue;
    dealerDraws(dealer, deck);
    if (outcome(hand.player, dealer, hand.stake).payout > hand.stake === win) {
      Object.assign(hand, { dealer, deck });
      return;
    }
  }
  dealerDraws(hand.dealer, hand.deck);
}

// Takes the next card that doesn't put the player over 21, or the next card if they all do.
export function drawSafely(player, deck) {
  const index = deck.findLastIndex(card => total([...player, card]) <= 21);
  return index === -1 ? deck.pop() : deck.splice(index, 1)[0];
}
