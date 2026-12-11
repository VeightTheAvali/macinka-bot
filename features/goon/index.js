import { SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const GOON_STATE_PATH = fileURLToPath(new URL('../../.goon-counter.json', import.meta.url));

export const goonCommand = new SlashCommandBuilder()
  .setName('goon')
  .setDescription('Add one to your goon count');

export const leaderboardCommand = new SlashCommandBuilder()
  .setName('leaderboard')
  .setDescription('Show the goon leaderboard');

function loadCounts(path) {
  const saved = readJsonState(path);
  if (saved === null) return {};
  if (
    typeof saved !== 'object'
    || Array.isArray(saved)
    || Object.entries(saved).some(([userId, count]) => (
      !/^\d+$/.test(userId)
      || !Number.isSafeInteger(count)
      || count < 0
    ))
  ) {
    throw new Error('Saved goon counter data must map Discord user IDs to non-negative integer counts.');
  }
  return saved;
}

export function createGoonFeature(client, { statePath = GOON_STATE_PATH } = {}) {
  const counts = loadCounts(statePath);

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Goon command registration');
    await channel.guild.commands.create(goonCommand.toJSON());
    await channel.guild.commands.create(leaderboardCommand.toJSON());
  }

  async function incrementGoonCount(interaction) {
    const userId = interaction.user.id;
    counts[userId] = (counts[userId] || 0) + 1;
    writeJsonState(statePath, counts);
    await interaction.reply({
      content: `Goon count: **${counts[userId]}**`,
      allowedMentions: { parse: [] },
    });
  }

  async function showLeaderboard(interaction) {
    const leaders = Object.entries(counts)
      .sort(([userIdA, countA], [userIdB, countB]) => countB - countA || userIdA.localeCompare(userIdB))
      .slice(0, 10);
    const content = leaders.length
      ? `**Goon leaderboard**\n${leaders.map(([userId, count], index) => (
        `${index + 1}. <@${userId}> — **${count}**`
      )).join('\n')}`
      : 'The goon leaderboard is empty. Use `/goon` to get started.';

    await interaction.reply({ content, allowedMentions: { parse: [] } });
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === goonCommand.name) {
      await incrementGoonCount(interaction);
    } else if (interaction.commandName === leaderboardCommand.name) {
      await showLeaderboard(interaction);
    }
  }

  return { initialize: registerCommands, handleInteraction };
}
