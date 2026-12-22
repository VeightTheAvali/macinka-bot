import { fileURLToPath } from 'node:url';
import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { points } from '../fur-points/bets.js';

const STATE_PATH = fileURLToPath(new URL('../../.daily-bonus.json', import.meta.url));
// Each day in a row adds this many points, until day MAX_BONUS_DAY.
const STREAK_BONUS = 2;
const MAX_BONUS_DAY = 7;

export const dailyCommand = new SlashCommandBuilder()
  .setName('daily')
  .setDescription('Claim free Fur Points every day. Days in a row pay more');

export const streakBonus = streak => (Math.min(streak, MAX_BONUS_DAY) - 1) * STREAK_BONUS;

export function previousDate(date) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

export async function createDailyFeature(client, { furPoints, statePath = STATE_PATH, now = () => Date.now() } = {}) {
  // { date, streak } of each member's last claim, by user ID.
  const claims = await readJsonState(statePath) || {};

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Daily bonus command registration');
    await channel.guild.commands.create(dailyCommand.toJSON());
  }

  async function claim(interaction) {
    const userId = interaction.user.id;
    const { date } = getLocalDateTime(now());
    const last = claims[userId];
    if (last?.date === date) {
      await interaction.reply({
        content: `You already claimed today's bonus. Come back after midnight to keep your streak of **${last.streak}**.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const streak = last?.date === previousDate(date) ? last.streak + 1 : 1;
    const amount = await furPoints.award('daily', date, userId, streakBonus(streak));
    if (!amount) {
      await interaction.reply({ content: 'There is no daily bonus to claim right now.', flags: MessageFlags.Ephemeral });
      return;
    }
    claims[userId] = { date, streak };
    void writeJsonState(statePath, claims).catch(error => console.error('Failed to save daily bonuses:', error));
    const more = streakBonus(streak + 1) - streakBonus(streak);
    await interaction.reply({
      content: `🎁 You got ${points(amount)}! Balance: **${furPoints.balance(userId)}** 🐾\n`
        + `🔥 Streak: **${streak}** day${streak === 1 ? '' : 's'}. ${more ? `Come back tomorrow for **${amount + more}**.` : 'This is the biggest bonus, come back tomorrow to keep it.'}`,
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== dailyCommand.name) return undefined;
    console.log('Received /daily.');
    return claim(interaction).catch(error => console.error('Failed to handle /daily:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
