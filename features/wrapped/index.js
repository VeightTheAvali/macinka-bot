import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { isDeveloper } from '../../lib/developers.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import {
  buildPersonalSlides, buildServerSlides, buildWrappedSnapshot, isWrappedWindow,
} from './snapshot.js';

const ROOT = new URL('../../', import.meta.url);
const STATE_PATH = fileURLToPath(new URL('.wrapped-snapshots.json', ROOT));
const DEFAULT_SOURCE_PATHS = {
  serverStats: fileURLToPath(new URL('.server-stats.json', ROOT)),
  goon: fileURLToPath(new URL('.goon-counter.json', ROOT)),
  furPoints: fileURLToPath(new URL('.fur-points.json', ROOT)),
  furdle: fileURLToPath(new URL('.furdle-daily.json', ROOT)),
  trivia: fileURLToPath(new URL('.trivia-state.json', ROOT)),
  counting: fileURLToPath(new URL('.counting-state.json', ROOT)),
  quoteBoard: fileURLToPath(new URL('.quote-board.json', ROOT)),
  casino: fileURLToPath(new URL('.casino.json', ROOT)),
  commandUsage: fileURLToPath(new URL('.command-usage.json', ROOT)),
  wordleCache: fileURLToPath(new URL('.wordle-stats-cache.json', ROOT)),
  memesIndex: fileURLToPath(new URL('memes/library.json', ROOT)),
};

const PREFIX = 'wrapped';
const SESSION_TTL_MS = 30 * 60_000;

export const wrappedCommand = new SlashCommandBuilder()
  .setName('wrapped')
  .setDescription('Your Spotify-style Yearly Discord Wrapped (available Jan 1–15)')
  .addStringOption(option => option
    .setName('view')
    .setDescription('Personal or Server Wrapped (default: personal)')
    .addChoices(
      { name: 'Personal Wrapped', value: 'personal' },
      { name: 'Server Wrapped', value: 'server' },
    ))
  .addBooleanOption(option => option
    .setName('preview')
    .setDescription('Developers only: preview Wrapped outside Jan 1–15 without locking stats'));

function buildNavRow(sessionId, index, total, { canShare = false, shared = false } = {}) {
  const buttons = [
    new ButtonBuilder()
      .setCustomId(`${PREFIX}:prev:${sessionId}`)
      .setLabel('Back')
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(index <= 0),
    new ButtonBuilder()
      .setCustomId(`${PREFIX}:next:${sessionId}`)
      .setLabel(index + 1 >= total ? 'Done' : 'Next')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(index + 1 >= total),
  ];
  if (canShare) {
    buttons.push(new ButtonBuilder()
      .setCustomId(`${PREFIX}:share:${sessionId}`)
      .setLabel(shared ? 'Shared!' : 'Share Summary')
      .setEmoji('📤')
      .setStyle(ButtonStyle.Success)
      .setDisabled(shared));
  }
  return [new ActionRowBuilder().addComponents(buttons)];
}

export async function createWrappedFeature(client, {
  statePath = STATE_PATH,
  sourcePaths = DEFAULT_SOURCE_PATHS,
  now = () => new Date(),
} = {}) {
  const saved = await readJsonState(statePath);
  const snapshots = saved?.snapshots && typeof saved.snapshots === 'object' ? { ...saved.snapshots } : {};
  const sessions = new Map();
  let lockPromise = null;

  async function saveSnapshots() {
    await writeJsonState(statePath, { snapshots });
  }

  function pruneSessions() {
    const cutoff = now().getTime() - SESSION_TTL_MS;
    for (const [id, session] of sessions) {
      if (session.createdAt < cutoff) sessions.delete(id);
    }
  }

  // Locks the finished year's snapshot once on or after Jan 1. Never overwrites a locked year.
  async function ensureYearLocked(targetYear) {
    const key = String(targetYear);
    if (snapshots[key]) return snapshots[key];
    if (!lockPromise) {
      lockPromise = (async () => {
        if (snapshots[key]) return snapshots[key];
        const snapshot = await buildWrappedSnapshot({ year: targetYear, paths: sourcePaths, now });
        snapshots[key] = snapshot;
        await saveSnapshots();
        console.log(`Wrapped: locked immutable ${targetYear} snapshot at ${snapshot.lockedAt}.`);
        return snapshot;
      })().finally(() => {
        lockPromise = null;
      });
    }
    return lockPromise;
  }

  // Called periodically (every 30s) and at startup so stats lock right at midnight on Jan 1.
  async function checkSchedule() {
    const { date } = getLocalDateTime(now());
    if (!isWrappedWindow(date)) return false;
    const targetYear = Number(date.slice(0, 4)) - 1;
    if (snapshots[String(targetYear)]) return false;
    await ensureYearLocked(targetYear);
    return true;
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Wrapped command registration');
    await channel.guild.commands.create(wrappedCommand.toJSON());
    await checkSchedule();
  }

  async function handleCommand(interaction) {
    const { date } = getLocalDateTime(now());
    const currentYear = Number(date.slice(0, 4));
    const inWindow = isWrappedWindow(date);
    const preview = interaction.options.getBoolean?.('preview') === true;

    if (!inWindow) {
      if (!preview || !isDeveloper(interaction)) {
        await interaction.reply({
          content: `🎁 **Yearly Wrapped** is only available during the first half of January (**Jan 1–15**). Come back on **January 1, ${currentYear + 1}** to unwrap your **${currentYear}** Wrapped!`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const view = interaction.options.getString?.('view') ?? 'personal';
    const snapshot = inWindow
      ? await ensureYearLocked(currentYear - 1)
      : await buildWrappedSnapshot({ year: currentYear, paths: sourcePaths, now });

    const deck = view === 'server'
      ? buildServerSlides(snapshot)
      : buildPersonalSlides(snapshot, interaction.user);

    pruneSessions();
    const sessionId = randomBytes(6).toString('hex');
    sessions.set(sessionId, {
      ownerId: interaction.user.id,
      slides: deck.slides,
      summaryEmbed: deck.summaryEmbed,
      index: 0,
      canShare: view === 'personal',
      shared: false,
      createdAt: now().getTime(),
    });

    await interaction.editReply({
      content: !inWindow ? '*(Developer preview — stats are not locked until Jan 1)*' : undefined,
      embeds: [deck.slides[0]],
      components: buildNavRow(sessionId, 0, deck.slides.length, { canShare: view === 'personal' }),
      allowedMentions: { parse: [] },
    });
  }

  async function handleButton(interaction) {
    const [, action, sessionId] = interaction.customId.split(':');
    const session = sessions.get(sessionId);
    if (!session) {
      await interaction.reply({
        content: 'This Wrapped session has expired. Run `/wrapped` again to reopen it!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.user.id !== session.ownerId) {
      await interaction.reply({
        content: 'Run `/wrapped` to view your own Wrapped!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'prev') {
      session.index = Math.max(0, session.index - 1);
      await interaction.update({
        embeds: [session.slides[session.index]],
        components: buildNavRow(sessionId, session.index, session.slides.length, {
          canShare: session.canShare,
          shared: session.shared,
        }),
      });
      return;
    }

    if (action === 'next') {
      session.index = Math.min(session.slides.length - 1, session.index + 1);
      await interaction.update({
        embeds: [session.slides[session.index]],
        components: buildNavRow(sessionId, session.index, session.slides.length, {
          canShare: session.canShare,
          shared: session.shared,
        }),
      });
      return;
    }

    if (action === 'share' && session.canShare && !session.shared) {
      session.shared = true;
      await interaction.update({
        embeds: [session.slides[session.index]],
        components: buildNavRow(sessionId, session.index, session.slides.length, {
          canShare: true,
          shared: true,
        }),
      });
      await interaction.followUp({
        content: `🎁 <@${session.ownerId}> shared their Yearly Wrapped!`,
        embeds: [session.summaryEmbed],
        allowedMentions: { parse: [] },
      });
    }
  }

  function handleInteraction(interaction) {
    if (interaction.isChatInputCommand?.() && interaction.commandName === wrappedCommand.name) {
      console.log('Received /wrapped.');
      return handleCommand(interaction).catch(error => {
        console.error('Failed to handle /wrapped:', error);
      });
    }
    if (interaction.isButton?.() && interaction.customId?.startsWith(`${PREFIX}:`)) {
      return handleButton(interaction).catch(error => {
        console.error('Failed to handle /wrapped button:', error);
      });
    }
  }

  return {
    initialize: registerCommands,
    handleInteraction,
    checkSchedule,
    getSnapshot: year => snapshots[String(year)] ?? null,
  };
}
