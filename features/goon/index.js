import { EmbedBuilder, MessageFlags, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, ROLE_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const GOON_STATE_PATH = fileURLToPath(new URL('../../.goon-counter.json', import.meta.url));
const LEADERBOARD_COLOR = 0xF1C40F;

export const goonCommand = new SlashCommandBuilder()
  .setName('goon')
  .setDescription('Track and manage goon counts')
  .addSubcommand(subcommand => subcommand
    .setName('use')
    .setDescription('Add one to your goon count'))
  .addSubcommand(subcommand => subcommand
    .setName('reset')
    .setDescription("Reset a member's goon count")
    .addUserOption(option => option.setName('user').setDescription('Member whose count to reset').setRequired(true)))
  .addSubcommand(subcommand => subcommand
    .setName('decrease')
    .setDescription("Decrease a member's goon count")
    .addUserOption(option => option.setName('user').setDescription('Member whose count to decrease').setRequired(true))
    .addIntegerOption(option => option.setName('amount').setDescription('Amount to subtract').setMinValue(1).setRequired(true)))
  .addSubcommand(subcommand => subcommand
    .setName('increase')
    .setDescription("Increase a member's goon count")
    .addUserOption(option => option.setName('user').setDescription('Member whose count to increase').setRequired(true))
    .addIntegerOption(option => option.setName('amount').setDescription('Amount to add').setMinValue(1).setRequired(true)))
  .addSubcommand(subcommand => subcommand
    .setName('set')
    .setDescription("Set a member's goon count")
    .addUserOption(option => option.setName('user').setDescription('Member whose count to set').setRequired(true))
    .addIntegerOption(option => option.setName('amount').setDescription('New goon count').setMinValue(0).setRequired(true)));

export const leaderboardCommand = new SlashCommandBuilder()
  .setName('leaderboard')
  .setDescription('Show the goon leaderboard');

// leaders is [userId, count] pairs, highest count first. Everyone tied for first gets the crown.
export function buildLeaderboardEmbed(leaders) {
  const lines = leaders.map(([userId, count], index) => {
    if (count === leaders[0][1]) return `👑 **<@${userId}> — ${count}**`;
    const place = { 1: '🥈', 2: '🥉' }[index] || `${index + 1}.`;
    return `${place} <@${userId}> — ${count}`;
  });
  return new EmbedBuilder()
    .setColor(LEADERBOARD_COLOR)
    .setTitle('🏆 Goon Leaderboard')
    .setDescription(lines.join('\n'));
}

function isValidCounts(counts) {
  return typeof counts === 'object'
    && counts !== null
    && !Array.isArray(counts)
    && Object.entries(counts).every(([userId, count]) => (
      /^\d+$/.test(userId)
      && Number.isSafeInteger(count)
      && count >= 0
    ));
}

function isValidHistory(history) {
  return typeof history === 'object'
    && history !== null
    && !Array.isArray(history)
    && Object.entries(history).every(([userId, timestamps]) => (
      /^\d+$/.test(userId)
      && Array.isArray(timestamps)
      && timestamps.every(timestamp => (
        typeof timestamp === 'string'
        && Number.isFinite(Date.parse(timestamp))
      ))
    ));
}

async function loadState(path) {
  const saved = await readJsonState(path);
  if (saved === null) return { counts: {}, history: {} };

  if (Object.hasOwn(saved, 'counts') || Object.hasOwn(saved, 'history')) {
    if (!isValidCounts(saved.counts) || !isValidHistory(saved.history)) {
      throw new Error('Saved goon counter data must contain valid counts and timestamp history.');
    }
    return { counts: saved.counts, history: saved.history };
  }

  if (!isValidCounts(saved)) {
    throw new Error('Saved goon counter data must map Discord user IDs to non-negative integer counts.');
  }
  return { counts: saved, history: {} };
}

export async function createGoonFeature(client, { statePath = GOON_STATE_PATH } = {}) {
  let { counts, history } = await loadState(statePath);
  let roleSyncQueue = Promise.resolve();

  async function saveState(updatedCounts, updatedHistory = history) {
    await writeJsonState(statePath, { counts: updatedCounts, history: updatedHistory });
    counts = updatedCounts;
    history = updatedHistory;
  }

  function getSortedCounts() {
    return Object.entries(counts)
      .sort(([userIdA, countA], [userIdB, countB]) => countB - countA || userIdA.localeCompare(userIdB));
  }

  async function synchronizeTopGoonerRole(guild) {
    if (!guild) throw new Error('The top gooner role can only be synchronized in a server.');

    const role = await guild.roles.fetch(ROLE_IDS.topGooner);
    if (!role) throw new Error(`Top gooner role ${ROLE_IDS.topGooner} was not found in this server.`);

    const leaderId = getSortedCounts()[0]?.[0] ?? null;
    if (leaderId && role.members?.has(leaderId) && role.members.size === 1) return;

    const members = await guild.members.fetch();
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

  function getCount(userId) {
    return counts[userId] || 0;
  }

  // Moves up to `amount` points from one member to another (used for /duel bets).
  // Returns how many points were moved.
  async function transferCount(fromId, toId, amount, guild) {
    const available = counts[fromId] || 0;
    const moved = Math.min(amount, available);
    if (moved <= 0 || fromId === toId) return 0;
    const updatedCounts = { ...counts, [toId]: (counts[toId] || 0) + moved };
    if (available === moved) {
      delete updatedCounts[fromId];
    } else {
      updatedCounts[fromId] = available - moved;
    }
    await saveState(updatedCounts);
    try {
      await queueTopGoonerRoleSync(guild);
    } catch (error) {
      console.error('Failed to synchronize the top gooner role after a transfer:', error);
    }
    return moved;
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
    const updatedHistory = {
      ...history,
      [userId]: [...(history[userId] || []), new Date().toISOString()],
    };
    await saveState({ ...counts, [userId]: count }, updatedHistory);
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

  async function changeGoonCount(interaction) {
    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageMessages)) {
      await interaction.editReply({
        content: "You need the Manage Messages permission to change another member's goon count.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();
    const targetId = interaction.options.getUser('user').id;
    const currentCount = counts[targetId] || 0;
    const amount = subcommand === 'reset' ? 0 : interaction.options.getInteger('amount');
    let updatedCount;

    if (subcommand === 'reset' || subcommand === 'set') {
      updatedCount = amount;
    } else if (subcommand === 'increase') {
      updatedCount = currentCount + amount;
    } else {
      if (amount > currentCount) {
        await interaction.editReply({
          content: `Cannot decrease <@${targetId}>'s count below zero (current count: **${currentCount}**).`,
          allowedMentions: { parse: [] },
        });
        return;
      }
      updatedCount = currentCount - amount;
    }

    if (!Number.isSafeInteger(updatedCount)) {
      await interaction.editReply({
        content: 'That change would exceed the supported count range.',
        allowedMentions: { parse: [] },
      });
      return;
    }

    const updatedCounts = { ...counts };
    if (updatedCount === 0) {
      delete updatedCounts[targetId];
    } else {
      updatedCounts[targetId] = updatedCount;
    }
    await saveState(updatedCounts);

    try {
      await queueTopGoonerRoleSync(interaction.guild);
    } catch (error) {
      console.error('Failed to synchronize the top gooner role:', error);
      await interaction.editReply({
        content: `The count for <@${targetId}> is now **${updatedCount}**, but the top-gooner role could not be updated. Please notify an admin.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const result = subcommand === 'reset'
      ? `Reset <@${targetId}>'s goon count to **0**.`
      : `Updated <@${targetId}>'s goon count to **${updatedCount}**.`;
    await interaction.editReply({ content: result, allowedMentions: { parse: [] } });
  }

  async function showLeaderboard(interaction) {
    const leaders = getSortedCounts().slice(0, 10);
    const reply = leaders.length
      ? { embeds: [buildLeaderboardEmbed(leaders)] }
      : { content: 'The goon leaderboard is empty. Use `/goon use` to get started.' };

    await interaction.editReply({ ...reply, allowedMentions: { parse: [] } });
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;
    const isGoonCommand = interaction.commandName === goonCommand.name;
    const subcommand = isGoonCommand ? interaction.options.getSubcommand() : null;
    const goonHandlers = {
      use: incrementGoonCount,
      reset: changeGoonCount,
      decrease: changeGoonCount,
      increase: changeGoonCount,
      set: changeGoonCount,
    };
    const handlers = {
      [leaderboardCommand.name]: showLeaderboard,
    };
    const handler = isGoonCommand ? goonHandlers[subcommand] : handlers[interaction.commandName];
    if (!handler) return;

    console.log(`Received /${interaction.commandName}${subcommand ? ` ${subcommand}` : ''}.`);
    const isManagementCommand = isGoonCommand && subcommand !== 'use';
    await interaction.deferReply(isManagementCommand ? { flags: MessageFlags.Ephemeral } : undefined);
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

  return { initialize: registerCommands, handleInteraction, getCount, transferCount };
}
