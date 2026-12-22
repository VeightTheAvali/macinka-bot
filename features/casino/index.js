import { fileURLToPath } from 'node:url';
import { FUR_POINTS_JACKPOT_PERCENT, FUR_POINTS_MAX_BET } from '../../lib/config.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.casino.json', import.meta.url));
// Games against the bot. In the others the points go to another member, so there is no cut.
const HOUSE_GAMES = new Set(['slots', 'roulette', 'blackjack', 'crash', 'mines', 'higherlower', 'race']);
// The jackpot never starts below this many points.
const JACKPOT_SEED = 100;
// Bets this big win the whole jackpot. Smaller ones win a share, so betting 1 point over and over isn't the best way to get it.
export const FULL_JACKPOT_BET = Math.min(100, FUR_POINTS_MAX_BET);

export async function createCasinoFeature(client, {
  furPoints,
  statePath = STATE_PATH,
  jackpotPercent = FUR_POINTS_JACKPOT_PERCENT,
  seed = JACKPOT_SEED,
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    // In hundredths of a point, so the cut of a small bet isn't rounded away.
    jackpot: Number.isSafeInteger(saved.jackpot) ? saved.jackpot : seed * 100,
  };

  function save() {
    void writeJsonState(statePath, state).catch(error => console.error('Failed to save the casino:', error));
  }

  function jackpot() {
    return Math.floor(state.jackpot / 100);
  }

  // Takes what a jackpot spin with this bet wins out of the jackpot and returns it.
  function claimJackpot(bet) {
    const won = Math.floor(jackpot() * Math.min(bet, FULL_JACKPOT_BET) / FULL_JACKPOT_BET);
    state.jackpot = Math.max(state.jackpot - won * 100, seed * 100);
    save();
    return won;
  }

  furPoints.onRound(({ game, stake, payout }) => {
    if (HOUSE_GAMES.has(game) && payout < stake) state.jackpot += (stake - payout) * jackpotPercent;
    save();
  });

  return { jackpot, claimJackpot };
}
