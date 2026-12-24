import { MessageFlags } from 'discord.js';
import { FUR_POINTS_MAX_BET } from '../../lib/config.js';
import { FUR } from './index.js';

export function addBetOption(command) {
  return command.addIntegerOption(option => option
    .setName('bet')
    .setDescription('Fur Points to bet')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(FUR_POINTS_MAX_BET));
}

export const points = amount => `**${amount}** Fur Point${amount === 1 ? '' : 's'}`;

// Holds the bet. Returns it, or null after telling the member they can't afford it.
export async function takeBet(interaction, furPoints, bet = interaction.options.getInteger('bet')) {
  const userId = interaction.user.id;
  if (furPoints.hold(userId, bet)) return bet;
  const available = furPoints.available(userId);
  const inPlay = furPoints.balance(userId) - available;
  await interaction.reply({
    content: `You only have ${points(available)} to bet${inPlay > 0 ? ` (${inPlay} more in unfinished games)` : ''}. `
      + 'Earn more by solving the Furdle, a Wordle or the daily Trivia, or claim your /daily bonus.',
    flags: MessageFlags.Ephemeral,
  });
  return null;
}

// "You won 20 Fur Points. Balance: 35 🐾"
export function resultText(stake, payout, balance) {
  let outcome = `You lost ${points(stake - payout)}.`;
  if (payout > stake) outcome = `You won ${points(payout - stake)}!`;
  else if (payout === stake) outcome = 'You got your bet back.';
  return `${outcome} Balance: **${balance}** ${FUR}`;
}

// Decides a round before it is played when an admin set the win chance (a percentage).
// Returns true for a win, false for no win, or null to leave it to the game's normal odds.
export function decideWin(chance, randomInt) {
  return chance === null ? null : randomInt(100) < chance;
}

export const COLORS = { playing: 0xE67E22, win: 0x2ECC71, push: 0x95A5A6, lose: 0xE74C3C };

export function resultColor(stake, payout) {
  if (payout > stake) return COLORS.win;
  return payout === stake ? COLORS.push : COLORS.lose;
}

// Multipliers are whole hundredths (150 = ×1.50), so payouts never suffer from rounding errors.
export const times = hundredths => `×${(hundredths / 100).toFixed(2)}`;

export const payoutFor = (bet, hundredths) => Math.floor(bet * hundredths / 100);
