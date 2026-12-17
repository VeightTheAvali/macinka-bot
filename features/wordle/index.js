import { AttachmentBuilder, MessageFlags } from 'discord.js';
import { CHANNELS, DEVELOPER_ROLE_NAME, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { loadWordleCache, saveWordleCache } from './cache.js';
import { devStatsCommand, myStatsCommand } from './command.js';
import { createPlayerStatsEmbed, createWordleStatsEmbeds, createWordleStatusEmbed } from './embed.js';
import { fetchWordleResultMessages, isWordleResultsMessage, toWordleResult } from './messages.js';
import { calculateWordleStats, getResultDate, parseWordleResultText } from './stats.js';

const WORDLE_SOURCE_CHANNEL_ID = CHANNELS.wordleSource;
const WORDLE_OUTPUT_CHANNEL_ID = CHANNELS.wordleOutput;
const WORDLE_STATS_STATE_PATH = new URL('../../.wordle-stats-state.json', import.meta.url);

// Solved (not failed) results in a post: [{ userId, puzzleId }], one per member.
export function solvedWordleResults(result, timeZone = WEATHER_TIMEZONE) {
  if (!result) return [];
  const puzzleId = getResultDate(result.createdTimestamp, timeZone);
  const solved = parseWordleResultText(result.content).filter(entry => entry.guesses !== null);
  return [...new Set(solved.map(entry => entry.userId))].map(userId => ({ userId, puzzleId }));
}

export async function createWordleFeature(client, { furPoints = null } = {}) {
  let latestStats = null;
  let wordleStatsMessage = null;
  let wordleStatsRefreshTimer = null;
  let wordleStatsRefreshInProgress = false;
  let wordleStatsRefreshQueued = false;

  const savedWordleStats = await loadWordleStatsState();
  let cache = await loadWordleCache(WORDLE_SOURCE_CHANNEL_ID);
  // Edits and deletions seen while running: message ID to new result, or null to remove it.
  const pendingChanges = new Map();

  async function loadWordleStatsState() {
    const state = await readJsonState(WORDLE_STATS_STATE_PATH);
    if (state && (typeof state.channelId !== 'string' || typeof state.messageId !== 'string')) {
      throw new Error('Saved Wordle stats state must include channelId and messageId.');
    }
    return state;
  }

  async function getWordleSourceChannel() {
    const channel = await client.channels.fetch(WORDLE_SOURCE_CHANNEL_ID);
    if (!channel?.isTextBased() || typeof channel.messages?.fetch !== 'function') {
      throw new Error(`Wordle source channel ${WORDLE_SOURCE_CHANNEL_ID} cannot fetch messages.`);
    }
    return channel;
  }

  async function resolveWordleDisplayNames(stats) {
    await Promise.all(stats.players.map(async player => {
      if (player.displayName) return;
      try {
        const user = await client.users.fetch(player.userId);
        player.displayName = user.globalName || user.username;
      } catch (error) {
        if (error.code === 10013) {
          player.displayName = `Unknown player (${player.userId.slice(-4)})`;
          console.warn(`Could not resolve Wordle player ${player.userId}.`);
          return;
        }
        console.error(`Could not resolve Wordle player ${player.userId}:`, error);
        player.displayName = `Unknown player (${player.userId.slice(-4)})`;
      }
    }));
  }

  async function restoreWordleStatsMessage() {
    if (!savedWordleStats) return;
    if (savedWordleStats.channelId !== WORDLE_OUTPUT_CHANNEL_ID) {
      throw new Error('Saved Wordle stats message belongs to a different output channel.');
    }

    const channel = await getTextChannel(client, WORDLE_OUTPUT_CHANNEL_ID, 'Wordle stats output');
    try {
      wordleStatsMessage = await channel.messages.fetch(savedWordleStats.messageId);
    } catch (error) {
      if (error.code === 10008) {
        console.warn('Saved Wordle stats message was deleted; a replacement will be posted.');
        return;
      }
      throw error;
    }
  }

  async function saveWordleStatsMessageState() {
    await writeJsonState(WORDLE_STATS_STATE_PATH, {
      channelId: WORDLE_OUTPUT_CHANNEL_ID,
      messageId: wordleStatsMessage.id,
    });
  }

  async function updateWordleCache(sourceChannel) {
    const { results, lastMessageId } = await fetchWordleResultMessages(
      sourceChannel,
      cache?.lastMessageId
    );
    const byId = new Map((cache?.results || []).map(result => [result.id, result]));
    for (const result of results) byId.set(result.id, result);

    const changes = [...pendingChanges];
    for (const [id, result] of changes) {
      if (result) byId.set(id, result);
      else byId.delete(id);
    }

    cache = {
      channelId: WORDLE_SOURCE_CHANNEL_ID,
      updatedAt: new Date().toISOString(),
      lastMessageId,
      stats: cache?.stats,
      results: [...byId.values()],
    };
    await saveWordleCache(cache);
    for (const [id, result] of changes) {
      if (pendingChanges.get(id) === result) pendingChanges.delete(id);
    }
    return cache.results;
  }

  async function refreshWordleStats() {
    if (wordleStatsRefreshInProgress) {
      wordleStatsRefreshQueued = true;
      return;
    }

    wordleStatsRefreshInProgress = true;
    try {
      const sourceChannel = await getWordleSourceChannel();
      const outputChannel = await getTextChannel(client, WORDLE_OUTPUT_CHANNEL_ID, 'Wordle stats output');
      if (!wordleStatsMessage) {
        wordleStatsMessage = await outputChannel.send({
          embeds: [createWordleStatusEmbed(
            `Loading historical results from <#${WORDLE_SOURCE_CHANNEL_ID}>…`
          )],
          allowedMentions: { parse: [] },
        });
        await saveWordleStatsMessageState();
      }

      let messages;
      try {
        messages = await updateWordleCache(sourceChannel);
      } catch (error) {
        try {
          wordleStatsMessage = await wordleStatsMessage.edit({
            embeds: [createWordleStatusEmbed(
              'Could not load Wordle results. Check the bot logs and channel access.'
            )],
            allowedMentions: { parse: [] },
          });
        } catch (editError) {
          console.error('Failed to update the Wordle stats status message:', editError);
        }
        throw error;
      }
      const stats = calculateWordleStats(messages, WEATHER_TIMEZONE);
      await resolveWordleDisplayNames(stats);
      latestStats = stats;
      cache = { ...cache, stats };
      await saveWordleCache(cache);
      const embeds = createWordleStatsEmbeds(stats);
      const messageOptions = { embeds, allowedMentions: { parse: [] } };

      try {
        wordleStatsMessage = await wordleStatsMessage.edit(messageOptions);
      } catch (error) {
        if (error.code !== 10008) throw error;
        wordleStatsMessage = await outputChannel.send(messageOptions);
        await saveWordleStatsMessageState();
      }

      if (!wordleStatsMessage.pinned) {
        try {
          wordleStatsMessage = await wordleStatsMessage.pin('Keep the Wordle stats message available.');
        } catch (error) {
          console.error('Failed to pin the Wordle stats message:', error);
        }
      }
      console.log(`Updated Wordle stats from ${messages.length} result posts.`);
    } finally {
      wordleStatsRefreshInProgress = false;
      if (wordleStatsRefreshQueued) {
        wordleStatsRefreshQueued = false;
        scheduleWordleStatsRefresh();
      }
    }
  }

  function scheduleWordleStatsRefresh() {
    if (wordleStatsRefreshTimer) clearTimeout(wordleStatsRefreshTimer);
    wordleStatsRefreshTimer = setTimeout(() => {
      wordleStatsRefreshTimer = null;
      void refreshWordleStats().catch(error => {
        console.error('Failed to update Wordle stats:', error);
      });
    }, 1_500);
    wordleStatsRefreshTimer.unref();
  }

  async function registerCommands() {
    // Registering on the server (not globally) makes the command show up right away.
    const channel = await getTextChannel(client, WORDLE_OUTPUT_CHANNEL_ID, 'Wordle stats output');
    for (const command of [myStatsCommand, devStatsCommand]) {
      await channel.guild.commands.create(command.toJSON());
    }
  }

  async function replyWithPlayerStats(interaction) {
    // Acknowledge first: Discord gives up after 3 seconds without an answer.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const player = latestStats?.players.find(({ userId }) => userId === interaction.user.id);
    let reply;
    if (!latestStats) {
      reply = { content: 'Wordle stats are not loaded yet. Try again in a moment.' };
    } else if (!player) {
      reply = { content: 'No Wordle results found for you yet.' };
    } else {
      reply = { embeds: [createPlayerStatsEmbed(player)] };
    }
    await interaction.editReply(reply);
  }

  function isDeveloper(interaction) {
    return interaction.inCachedGuild() && interaction.member.roles.cache.some(
      role => role.name.toLowerCase() === DEVELOPER_ROLE_NAME.toLowerCase()
    );
  }

  async function replyWithSavedStats(interaction) {
    if (!isDeveloper(interaction)) {
      await interaction.reply({
        content: `You need the ${DEVELOPER_ROLE_NAME} role to use this command.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const saved = await loadWordleCache(WORDLE_SOURCE_CHANNEL_ID);
    if (!saved?.stats) {
      await interaction.editReply({ content: 'No stats have been saved yet. Try again in a moment.' });
      return;
    }
    await interaction.editReply({
      embeds: createWordleStatsEmbeds(saved.stats, saved.updatedAt),
      files: [new AttachmentBuilder(Buffer.from(JSON.stringify(saved, null, 2)), { name: 'wordle-stats-cache.json' })],
      allowedMentions: { parse: [] },
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;
    const reply = {
      [myStatsCommand.name]: replyWithPlayerStats,
      [devStatsCommand.name]: replyWithSavedStats,
    }[interaction.commandName];
    if (!reply) return;
    console.log(`Received /${interaction.commandName}.`);
    void reply(interaction).catch(error => {
      console.error(`Failed to reply to /${interaction.commandName}:`, error);
    });
  }

  async function initializeWordleStats() {
    try {
      await registerCommands();
    } catch (error) {
      console.error('Failed to register the slash commands:', error);
    }

    try {
      await restoreWordleStatsMessage();
      await refreshWordleStats();
    } catch (error) {
      console.error('Failed to initialize Wordle stats:', error);
    }

    // Players can become inactive even when nothing new is posted.
    setInterval(scheduleWordleStatsRefresh, 60 * 60 * 1000).unref();
  }

  // Only posts seen live are rewarded, so the history scan at startup never pays out.
  function rewardSolvers(message) {
    if (!furPoints || message.channelId !== WORDLE_SOURCE_CHANNEL_ID) return;
    for (const { userId, puzzleId } of solvedWordleResults(toWordleResult(message))) {
      void furPoints.award('wordle', puzzleId, userId).catch(error => {
        console.error('Failed to award Wordle Fur Points:', error);
      });
    }
  }

  function handleMessageCreate(message) {
    if (isWordleResultsMessage(message)) {
      scheduleWordleStatsRefresh();
      rewardSolvers(message);
    }
  }

  function isTracked(messageId) {
    return pendingChanges.has(messageId)
      || Boolean(cache?.results.some(result => result.id === messageId));
  }

  function queueChange(messageId, result) {
    // A refresh in progress may be reading this message, so keep the change for it too.
    if (!result && !isTracked(messageId) && !wordleStatsRefreshInProgress) return;
    pendingChanges.set(messageId, result);
    scheduleWordleStatsRefresh();
  }

  function handleMessageUpdate(before, after) {
    if (after.channelId !== WORDLE_SOURCE_CHANNEL_ID) return;
    void (async () => {
      const message = after.partial ? await after.fetch() : after;
      queueChange(message.id, toWordleResult(message));
      // The results post is edited as more people finish.
      rewardSolvers(message);
    })().catch(error => {
      console.error('Failed to read an edited Wordle message:', error);
    });
  }

  function handleMessageDelete(message) {
    if (message.channelId === WORDLE_SOURCE_CHANNEL_ID) queueChange(message.id, null);
  }

  return {
    initialize: initializeWordleStats,
    handleMessageCreate,
    handleMessageUpdate,
    handleMessageDelete,
    handleInteraction,
  };
}
