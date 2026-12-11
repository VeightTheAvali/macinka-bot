import { MessageFlags } from 'discord.js';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { myStatsCommand } from './command.js';
import { createPlayerStatsEmbed, createWordleStatsEmbeds, createWordleStatusEmbed } from './embed.js';
import { fetchWordleResultMessages, isWordleResultsMessage } from './messages.js';
import { calculateWordleStats } from './stats.js';

const WORDLE_SOURCE_CHANNEL_ID = CHANNELS.wordleSource;
const WORDLE_OUTPUT_CHANNEL_ID = CHANNELS.wordleOutput;
const WORDLE_STATS_STATE_PATH = new URL('../../.wordle-stats-state.json', import.meta.url);

export function createWordleFeature(client) {
  let latestStats = null;
  let wordleStatsMessage = null;
  let wordleStatsRefreshTimer = null;
  let wordleStatsRefreshInProgress = false;
  let wordleStatsRefreshQueued = false;

  const savedWordleStats = loadWordleStatsState();

  function loadWordleStatsState() {
    const state = readJsonState(WORDLE_STATS_STATE_PATH);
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

  function saveWordleStatsMessageState() {
    writeJsonState(WORDLE_STATS_STATE_PATH, {
      channelId: WORDLE_OUTPUT_CHANNEL_ID,
      messageId: wordleStatsMessage.id,
    });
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
        saveWordleStatsMessageState();
      }

      let messages;
      try {
        messages = await fetchWordleResultMessages(sourceChannel);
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
      const embeds = createWordleStatsEmbeds(stats);
      const messageOptions = { embeds, allowedMentions: { parse: [] } };

      try {
        wordleStatsMessage = await wordleStatsMessage.edit(messageOptions);
      } catch (error) {
        if (error.code !== 10008) throw error;
        wordleStatsMessage = await outputChannel.send(messageOptions);
        saveWordleStatsMessageState();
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
    await channel.guild.commands.create(myStatsCommand.toJSON());
  }

  async function replyWithPlayerStats(interaction) {
    const player = latestStats?.players.find(({ userId }) => userId === interaction.user.id);
    let reply;
    if (!latestStats) {
      reply = { content: 'Wordle stats are not loaded yet. Try again in a moment.' };
    } else if (!player) {
      reply = { content: 'No Wordle results found for you yet.' };
    } else {
      reply = { embeds: [createPlayerStatsEmbed(player)] };
    }
    await interaction.reply({ ...reply, flags: MessageFlags.Ephemeral });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== myStatsCommand.name) return;
    void replyWithPlayerStats(interaction).catch(error => {
      console.error('Failed to reply with Wordle stats:', error);
    });
  }

  async function initializeWordleStats() {
    try {
      await registerCommands();
    } catch (error) {
      console.error('Failed to register the /mystats command:', error);
    }

    try {
      await restoreWordleStatsMessage();
      await refreshWordleStats();
    } catch (error) {
      console.error('Failed to initialize Wordle stats:', error);
    }
  }

  function handleMessageCreate(message) {
    if (isWordleResultsMessage(message)) scheduleWordleStatsRefresh();
  }

  function handleMessageUpdate(before, after) {
    if (isWordleResultsMessage(before) || isWordleResultsMessage(after)) {
      scheduleWordleStatsRefresh();
    }
  }

  function handleMessageDelete(message) {
    if (message.channelId === WORDLE_SOURCE_CHANNEL_ID) scheduleWordleStatsRefresh();
  }

  return {
    initialize: initializeWordleStats,
    handleMessageCreate,
    handleMessageUpdate,
    handleMessageDelete,
    handleInteraction,
  };
}
