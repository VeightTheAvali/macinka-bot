import { SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, ROLE_IDS } from '../../lib/config.js';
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
  let roleSyncQueue = Promise.resolve();

  function getSortedCounts() {
    return Object.entries(counts)
      .sort(([userIdA, countA], [userIdB, countB]) => countB - countA || userIdA.localeCompare(userIdB));
  }

  async function synchronizeTopGoonerRole(guild) {
    if (!guild) throw new Error('The top gooner role can only be synchronized in a server.');

    const role = await guild.roles.fetch(ROLE_IDS.topGooner);
    if (!role) throw new Error(`Top gooner role ${ROLE_IDS.topGooner} was not found in this server.`);

    const members = await guild.members.fetch();
    const leaderId = getSortedCounts()[0]?.[0] ?? null;
    const currentHolders = [...members.values()].filter(member => member.roles.cache.has(role.id));

    for (const member of currentHolders) {
      if (member.id !== leaderId) {
        await member.roles.remove(role, 'No longer the top gooner');
      }
    }

    if (leaderId) {
      const leader = members.get(leaderId) || await guild.members.fetch(leaderId);
      if (!leader.roles.cache.has(role.id)) {
        await leader.roles.add(role, 'Top gooner on the leaderboard');
      }
    }
  }

  function queueTopGoonerRoleSync(guild) {
    const sync = roleSyncQueue.then(() => synchronizeTopGoonerRole(guild));
    roleSyncQueue = sync.catch(() => {});
    return sync;
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Goon command registration');
    await channel.guild.commands.create(goonCommand.toJSON());
    await channel.guild.commands.create(leaderboardCommand.toJSON());
    await queueTopGoonerRoleSync(channel.guild);
  }

  async function incrementGoonCount(interaction) {
    const userId = interaction.user.id;
    const count = (counts[userId] || 0) + 1;
    writeJsonState(statePath, { ...counts, [userId]: count });
    counts[userId] = count;
    try {
      await queueTopGoonerRoleSync(interaction.guild);
    } catch (error) {
      console.error('Failed to synchronize the top gooner role:', error);
      await interaction.editReply({
        content: `Your goon count is now **${count}**, but the top-gooner role could not be updated. Please notify an admin.`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    await interaction.editReply({
      content: `Goon count: **${count}**`,
      allowedMentions: { parse: [] },
    });
  }

  async function showLeaderboard(interaction) {
    const leaders = getSortedCounts().slice(0, 10);
    const content = leaders.length
      ? `**Goon leaderboard**\n${leaders.map(([userId, count], index) => (
        `${index + 1}. <@${userId}> — **${count}**`
      )).join('\n')}`
      : 'The goon leaderboard is empty. Use `/goon` to get started.';

    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;
    const handlers = {
      [goonCommand.name]: incrementGoonCount,
      [leaderboardCommand.name]: showLeaderboard,
    };
    const handler = handlers[interaction.commandName];
    if (!handler) return;

    console.log(`Received /${interaction.commandName}.`);
    await interaction.deferReply();
    try {
      await handler(interaction);
    } catch (error) {
      console.error(`Failed to execute /${interaction.commandName}:`, error);
      await interaction.editReply({
        content: `Could not complete /${interaction.commandName}. Please try again later.`,
        allowedMentions: { parse: [] },
      });
    }
  }

  return { initialize: registerCommands, handleInteraction };
}
