import { EmbedBuilder, MessageFlags, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, ROLE_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { computeSeasonStats, rankFromElo } from './ranks.js';

const GOON_STATE_PATH = fileURLToPath(new URL('../../.goon-counter.json', import.meta.url));
const LEADERBOARD_COLOR = 0xF1C40F;

export const goonCommand = new SlashCommandBuilder()
  .setName('goon')
  .setDescription('Track and manage goon counts')
  .addSubcommand(subcommand => subcommand
    .setName('use')
    .setDescription('Add one to your goon count'))
  .addSubcommand(subcommand => subcommand
    .setName('stats')
    .setDescription('Show personal goon stats, consistency rank, ELO, and yearly history')
    .addUserOption(option => option.setName('user').setDescription('Member to view stats for (default: yourself)')))
  .addSubcommand(subcommand => subcommand
    .setName('leaderboard')
    .setDescription('Show the goon leaderboard and ranks'))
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

// leaders is [userId, count] pairs, highest count first. Everyone tied for first gets the crown.
export function buildLeaderboardEmbed(leaders, { season, ranks } = {}) {
  const lines = leaders.map(([userId, count], index) => {
    const stat = ranks?.[userId];
    const rankSuffix = stat ? ` · ${stat.rank.emoji} ${stat.rank.label} (${stat.elo} ELO)` : '';
    if (count === leaders[0][1]) return `👑 **<@${userId}> — ${count}**${rankSuffix}`;
    const place = { 1: '🥈', 2: '🥉' }[index] || `${index + 1}.`;
    return `${place} <@${userId}> — ${count}${rankSuffix}`;
  });
  const embed = new EmbedBuilder()
    .setColor(LEADERBOARD_COLOR)
    .setTitle('🏆 Goon Leaderboard')
    .setDescription(lines.join('\n'));
  if (season) {
    embed.setFooter({ text: `Season ${season} · Resets Jan 1 · Use /goon stats for full details` });
  }
  return embed;
}

export function buildStatsEmbed({ user, currentYear, current, yearly }) {
  const displayName = user.displayName ?? user.username ?? user.tag ?? user.id;
  const totalGoons = yearly.reduce((sum, entry) => sum + entry.count, 0);
  const peakEntry = yearly.reduce((best, entry) => (entry.elo > best.elo ? entry : best), current);
  const peakRank = peakEntry.rank ?? rankFromElo(peakEntry.elo);

  const historyLines = yearly.map(entry => {
    const tag = entry.year === currentYear ? `**${entry.year}** *(current)*` : `**${entry.year}**`;
    const rank = entry.rank ?? rankFromElo(entry.elo);
    return `${tag} — **${entry.count}** goon${entry.count === 1 ? '' : 's'} · ${rank.emoji} ${rank.label} (**${entry.elo}** ELO)`;
  });

  const embed = new EmbedBuilder()
    .setColor(current.rank.color)
    .setTitle(`📊 Goon Stats — ${displayName}`)
    .addFields(
      { name: `Season ${currentYear} Rank`, value: `**${current.rank.fullLabel}**\nELO: **${current.elo}**`, inline: true },
      { name: `Season ${currentYear} Goons`, value: `**${current.count}**`, inline: true },
      { name: 'Consistency', value: `**${current.consistency}%** (${current.activeDays} active day${current.activeDays === 1 ? '' : 's'})`, inline: true },
      { name: 'Streaks', value: `Current: **${current.currentStreak}d** 🔥 · Best: **${current.bestStreak}d** 🏆`, inline: true },
      { name: 'Career Total', value: `**${totalGoons}** goon${totalGoons === 1 ? '' : 's'}`, inline: true },
      { name: 'Peak Rank', value: `${peakRank.emoji} **${peakRank.label}** (${peakEntry.elo} ELO · ${peakEntry.year})`, inline: true },
      { name: 'Yearly History', value: historyLines.length ? historyLines.join('\n') : 'No activity recorded yet.' },
    )
    .setFooter({ text: 'Ranks are based on consistency, active days, streaks & weekly regularity · Resets every Jan 1' });
  return embed;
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

function isValidSeasons(seasons) {
  if (seasons === undefined) return true;
  return typeof seasons === 'object'
    && seasons !== null
    && !Array.isArray(seasons)
    && Object.entries(seasons).every(([year, data]) => (
      /^\d{4}$/.test(year)
      && data
      && typeof data === 'object'
      && isValidCounts(data.counts)
      && (data.ranks === undefined || (typeof data.ranks === 'object' && data.ranks !== null && !Array.isArray(data.ranks)))
    ));
}

async function loadState(path, defaultSeason) {
  const saved = await readJsonState(path);
  if (saved === null) return { season: defaultSeason, counts: {}, history: {}, seasons: {} };

  if (Object.hasOwn(saved, 'counts') || Object.hasOwn(saved, 'history')) {
    if (!isValidCounts(saved.counts) || !isValidHistory(saved.history) || !isValidSeasons(saved.seasons)) {
      throw new Error('Saved goon counter data must contain valid counts and timestamp history.');
    }
    const season = Number.isInteger(saved.season) ? saved.season : defaultSeason;
    return {
      season,
      counts: saved.counts,
      history: saved.history,
      seasons: saved.seasons ?? {},
    };
  }

  if (!isValidCounts(saved)) {
    throw new Error('Saved goon counter data must map Discord user IDs to non-negative integer counts.');
  }
  return { season: defaultSeason, counts: saved, history: {}, seasons: {} };
}

export async function createGoonFeature(client, {
  statePath = GOON_STATE_PATH,
  now = () => new Date(),
} = {}) {
  const getCurrentLocal = () => getLocalDateTime(now());
  const getCurrentYear = () => Number(getCurrentLocal().date.slice(0, 4));

  let { season, counts, history, seasons } = await loadState(statePath, getCurrentYear());
  let roleSyncQueue = Promise.resolve();

  async function saveState(updatedCounts, updatedHistory = history, updatedSeason = season, updatedSeasons = seasons) {
    await writeJsonState(statePath, {
      season: updatedSeason,
      counts: updatedCounts,
      history: updatedHistory,
      seasons: updatedSeasons,
    });
    counts = updatedCounts;
    history = updatedHistory;
    season = updatedSeason;
    seasons = updatedSeasons;
  }

  function buildArchivedSeason(year, yearCounts) {
    const userIds = new Set([
      ...Object.keys(yearCounts),
      ...Object.keys(history).filter(id => (history[id] || []).some(ts => getLocalDateTime(ts).date.startsWith(`${year}-`))),
    ]);
    const archivedCounts = {};
    const archivedRanks = {};
    for (const userId of userIds) {
      const count = yearCounts[userId] || 0;
      const stats = computeSeasonStats({
        year,
        count,
        timestamps: history[userId] || [],
        referenceDate: `${year}-12-31`,
      });
      if (count > 0 || stats.activeDays > 0) {
        archivedCounts[userId] = count;
        archivedRanks[userId] = {
          elo: stats.elo,
          tier: stats.rank.tier,
          division: stats.rank.division,
          lp: stats.rank.lp,
          label: stats.rank.label,
          activeDays: stats.activeDays,
          bestStreak: stats.bestStreak,
          consistency: stats.consistency,
        };
      }
    }
    return { counts: archivedCounts, ranks: archivedRanks };
  }

  // Archives the finished year and resets counts to 0 when a new calendar year begins.
  async function ensureCurrentSeason(guild = null) {
    const year = getCurrentYear();
    if (season >= year) return false;

    const updatedSeasons = {
      ...seasons,
      [String(season)]: buildArchivedSeason(season, counts),
    };
    await saveState({}, history, year, updatedSeasons);
    console.log(`Goon season reset: archived ${year - 1} (season ${season}) and started season ${year}.`);

    if (guild) {
      try {
        await queueTopGoonerRoleSync(guild);
      } catch (error) {
        console.error('Failed to synchronize the top gooner role after seasonal reset:', error);
      }
    }
    return true;
  }

  function getSortedCounts() {
    return Object.entries(counts)
      .sort(([userIdA, countA], [userIdB, countB]) => countB - countA || userIdA.localeCompare(userIdB));
  }

  async function fetchGuildMembers(guild) {
    if (guild.memberCount > 0 && guild.members?.cache?.size >= guild.memberCount) {
      return guild.members.cache;
    }
    try {
      return await guild.members.fetch();
    } catch (error) {
      const retrySeconds = error?.data?.retry_after;
      if (error?.name === 'GatewayRateLimitError' && Number.isFinite(retrySeconds)) {
        const delayMs = Math.ceil(retrySeconds * 1000) + 250;
        console.warn(`Goon role sync rate-limited (opcode 8); retrying in ${Math.ceil(retrySeconds)}s.`);
        await new Promise(resolve => {
          const timer = setTimeout(resolve, delayMs);
          timer.unref?.();
        });
        if (guild.memberCount > 0 && guild.members?.cache?.size >= guild.memberCount) {
          return guild.members.cache;
        }
        return guild.members.fetch();
      }
      throw error;
    }
  }

  async function synchronizeTopGoonerRole(guild) {
    if (!guild) throw new Error('The top gooner role can only be synchronized in a server.');

    const role = await guild.roles.fetch(ROLE_IDS.topGooner);
    if (!role) throw new Error(`Top gooner role ${ROLE_IDS.topGooner} was not found in this server.`);

    const leaderId = getSortedCounts()[0]?.[0] ?? null;
    if (leaderId && role.members?.has(leaderId) && role.members.size === 1) return;
    if (!leaderId && role.members?.size === 0 && guild.memberCount > 0 && guild.members?.cache?.size >= guild.memberCount) return;

    const members = await fetchGuildMembers(guild);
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

  function getUserYearlyStats(userId) {
    const { date } = getCurrentLocal();
    const currentYear = Number(date.slice(0, 4));
    const userTimestamps = history[userId] || [];
    const current = computeSeasonStats({
      year: currentYear,
      count: counts[userId] || 0,
      timestamps: userTimestamps,
      referenceDate: date,
    });

    const pastYears = new Set(Object.keys(seasons).map(Number));
    for (const ts of userTimestamps) {
      const tsYear = Number(getLocalDateTime(ts).date.slice(0, 4));
      if (tsYear < currentYear) pastYears.add(tsYear);
    }

    const yearly = [current];
    for (const year of [...pastYears].sort((a, b) => b - a)) {
      if (year >= currentYear) continue;
      const archived = seasons[String(year)];
      const archivedCount = archived?.counts?.[userId];
      const archivedRank = archived?.ranks?.[userId];
      if (archivedCount !== undefined || archivedRank !== undefined) {
        const count = archivedCount ?? 0;
        const elo = archivedRank?.elo ?? computeSeasonStats({
          year,
          count,
          timestamps: userTimestamps,
          referenceDate: `${year}-12-31`,
        }).elo;
        yearly.push({
          year,
          count,
          elo,
          rank: rankFromElo(elo),
        });
      } else {
        const computed = computeSeasonStats({
          year,
          count: userTimestamps.filter(ts => getLocalDateTime(ts).date.startsWith(`${year}-`)).length,
          timestamps: userTimestamps,
          referenceDate: `${year}-12-31`,
        });
        if (computed.count > 0 || computed.activeDays > 0) yearly.push(computed);
      }
    }

    return { currentYear, current, yearly };
  }

  // Moves up to `amount` points from one member to another (used for /duel bets).
  // Returns how many points were moved.
  async function transferCount(fromId, toId, amount, guild) {
    await ensureCurrentSeason(guild);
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
    const resetOccurred = await ensureCurrentSeason(channel.guild);
    if (!resetOccurred) {
      // Run in the background so a Gateway opcode 8 rate limit does not block bulk command registration.
      void queueTopGoonerRoleSync(channel.guild).catch(error => {
        console.error('Failed to synchronize the top gooner role on startup:', error);
      });
    }
  }

  async function checkSchedule() {
    if (season >= getCurrentYear()) return false;
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Goon seasonal reset').catch(() => null);
    return ensureCurrentSeason(channel?.guild ?? null);
  }

  async function incrementGoonCount(interaction) {
    await ensureCurrentSeason(interaction.guild);
    const userId = interaction.user.id;
    const count = (counts[userId] || 0) + 1;
    const updatedHistory = {
      ...history,
      [userId]: [...(history[userId] || []), now().toISOString()],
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

  async function showStats(interaction) {
    await ensureCurrentSeason(interaction.guild);
    const targetUser = interaction.options.getUser('user') ?? interaction.user;
    const stats = getUserYearlyStats(targetUser.id);
    const embed = buildStatsEmbed({ user: targetUser, ...stats });
    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  }

  async function changeGoonCount(interaction) {
    await ensureCurrentSeason(interaction.guild);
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
    await ensureCurrentSeason(interaction.guild);
    const leaders = getSortedCounts().slice(0, 10);
    const { date } = getCurrentLocal();
    const currentYear = Number(date.slice(0, 4));
    const ranks = Object.fromEntries(leaders.map(([userId, count]) => [
      userId,
      computeSeasonStats({
        year: currentYear,
        count,
        timestamps: history[userId] || [],
        referenceDate: date,
      }),
    ]));
    const reply = leaders.length
      ? { embeds: [buildLeaderboardEmbed(leaders, { season, ranks })] }
      : { content: 'The goon leaderboard is empty. Use `/goon use` to get started.' };

    await interaction.editReply({ ...reply, allowedMentions: { parse: [] } });
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== goonCommand.name) return;
    const subcommand = interaction.options.getSubcommand();
    const goonHandlers = {
      use: incrementGoonCount,
      stats: showStats,
      leaderboard: showLeaderboard,
      reset: changeGoonCount,
      decrease: changeGoonCount,
      increase: changeGoonCount,
      set: changeGoonCount,
    };
    const handler = goonHandlers[subcommand];
    if (!handler) return;

    console.log(`Received /${interaction.commandName} ${subcommand}.`);
    const isManagementCommand = !['use', 'stats', 'leaderboard'].includes(subcommand);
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

  return {
    initialize: registerCommands,
    handleInteraction,
    checkSchedule,
    getCount,
    transferCount,
    getUserYearlyStats,
  };
}
