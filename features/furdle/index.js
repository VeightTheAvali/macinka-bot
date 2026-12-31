import { AttachmentBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, DEVELOPER_ROLE_NAME } from '../../lib/config.js';
import { isDeveloper } from '../../lib/developers.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { createDailyStore } from './daily.js';
import {
  MAX_GUESSES, MAX_RAW_LENGTH, applyGuess, createGame, mergeNames, parseNameList, validateNames,
  renderBoard, renderKeyboard, KEYBOARD_LEGEND, shareText, validateGuess,
} from './game.js';

const DAILY_STATE_PATH = fileURLToPath(new URL('../../.furdle-daily.json', import.meta.url));
const NAMES_PATH = fileURLToPath(new URL('./names.json', import.meta.url));
const SNAPSHOTS_PATH = fileURLToPath(new URL('../../.furdle-name-history.json', import.meta.url));
// The bot's "reply with a .txt file" message starts with this, so replies can be recognised after a restart.
export const UPLOAD_PROMPT_MARKER = '📄 **Furdle name upload**';
const MAX_FILE_BYTES = 100_000;
const MAX_NAME_SNAPSHOTS = 20;
const MAX_VISIBLE_SNAPSHOTS = 8;
const MAX_MESSAGE_LENGTH = 2000;

export const furdleCommand = new SlashCommandBuilder()
  .setName('furdle')
  .setDescription('Daily fursuiter name guessing game, Wordle style')
  .addSubcommand(subcommand => subcommand
    .setName('start')
    .setDescription("Start (or continue) today's Furdle"))
  .addSubcommand(subcommand => subcommand
    .setName('guess')
    .setDescription('Guess the fursuiter name')
    .addStringOption(option => option.setName('name').setDescription('Your guess').setRequired(true).setMaxLength(MAX_RAW_LENGTH)))
  .addSubcommand(subcommand => subcommand
    .setName('giveup')
    .setDescription('Give up and reveal the name'))
  .addSubcommand(subcommand => subcommand
    .setName('add')
    .setDescription('Add fursuiter names (or leave empty and reply with a .txt file)')
    .addStringOption(option => option
      .setName('names')
      .setDescription('Names separated by commas, e.g. Rexy, Nova, Akira Gold')
      .setMaxLength(1500)))
  .addSubcommand(subcommand => subcommand
    .setName('names')
    .setDescription('Moderators/Developers: list available Furdle names'))
  .addSubcommandGroup(group => group
    .setName('snapshot')
    .setDescription('View and restore Furdle name list snapshots')
    .addSubcommand(subcommand => subcommand
      .setName('save')
      .setDescription('Save a snapshot of the current name list'))
    .addSubcommand(subcommand => subcommand
      .setName('list')
      .setDescription('Show recent name list changes and snapshots'))
    .addSubcommand(subcommand => subcommand
      .setName('restore')
      .setDescription('Restore a name list snapshot')
      .addIntegerOption(option => option
        .setName('id')
        .setDescription('Snapshot ID to restore')
        .setMinValue(1)
        .setRequired(true))));

const COLORS = { playing: 0x5865f2, won: 0x57f287, lost: 0xed4245 };

function buildEmbed(game, note) {
  const title = {
    playing: `Furdle - ${game.answer.length} letters`,
    won: `Furdle - solved in ${game.guesses.length}/${MAX_GUESSES}!`,
    lost: `Furdle - the name was ${game.displayName}`,
  }[game.status];
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(COLORS[game.status])
    .setDescription(renderBoard(game));
  if (game.status === 'playing') {
    embed.addFields(
      { name: 'How to guess', value: `Type \`/furdle guess name:\` followed by a ${game.answer.length}-letter name, e.g. \`/furdle guess name:Roxy\`.` },
      { name: 'Keyboard', value: `${renderKeyboard(game)}\n${KEYBOARD_LEGEND}` },
    );
  } else if (game.guesses.length > 0) {
    embed.addFields({ name: 'Keyboard', value: `${renderKeyboard(game)}\n${KEYBOARD_LEGEND}` });
  }
  if (note) embed.setFooter({ text: note });
  return embed;
}

function truncateList(items, max = 900) {
  const text = items.join(', ');
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function canListNames(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true
    || isDeveloper(interaction);
}

export function buildNamesReply(names) {
  const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const header = `Available Furdle names (**${sorted.length}**):`;
  const inline = `${header}\n${sorted.join(', ')}`;
  if (inline.length <= MAX_MESSAGE_LENGTH) {
    return { content: inline, flags: MessageFlags.Ephemeral };
  }
  return {
    content: `${header} The list is too long for one message, so it is attached as a file.`,
    files: [new AttachmentBuilder(Buffer.from(`${sorted.join('\n')}\n`, 'utf8'), { name: 'furdle-names.txt' })],
    flags: MessageFlags.Ephemeral,
  };
}

export function formatAddResult({ names, added, duplicates, invalid }) {
  const lines = [`Added **${added.length}** name${added.length === 1 ? '' : 's'}. The list now has ${names.length}.`];
  if (added.length) lines.push(`✅ ${truncateList(added)}`);
  if (duplicates.length) lines.push(`🔁 Already on the list (skipped): ${truncateList(duplicates)}`);
  if (invalid.length) lines.push(`⚠️ Not added: ${truncateList(invalid.map(({ name, error }) => `${name} (${error})`))}`);
  return lines.join('\n');
}

async function loadSnapshotHistory(path) {
  const history = await readJsonState(path);
  if (history === null) return { nextId: 1, snapshots: [] };
  if (!Number.isInteger(history.nextId) || history.nextId < 1 || !Array.isArray(history.snapshots)) {
    throw new Error('Furdle name snapshot history has an invalid format.');
  }
  for (const snapshot of history.snapshots) {
    const restoredNames = Array.isArray(snapshot?.names) ? mergeNames([], snapshot.names) : null;
    if (
      !Number.isInteger(snapshot?.id)
      || typeof snapshot.createdAt !== 'string'
      || Number.isNaN(Date.parse(snapshot.createdAt))
      || !restoredNames
      || restoredNames.names.length === 0
      || restoredNames.invalid.length > 0
      || restoredNames.duplicates.length > 0
      || !Array.isArray(snapshot.addedNames)
    ) {
      throw new Error('Furdle name snapshot history contains an invalid snapshot.');
    }
  }
  const highestId = history.snapshots.reduce((highest, snapshot) => Math.max(highest, snapshot.id), 0);
  return {
    nextId: Math.max(history.nextId, highestId + 1),
    snapshots: history.snapshots.slice(-MAX_NAME_SNAPSHOTS),
  };
}

function formatSnapshotList(snapshots) {
  if (snapshots.length === 0) return 'No Furdle name snapshots have been saved yet.';

  const recent = snapshots.slice(-MAX_VISIBLE_SNAPSHOTS).reverse();
  const lines = recent.map(snapshot => {
    const actor = snapshot.actorId ? `<@${snapshot.actorId}>` : snapshot.actorTag;
    let change = 'manual snapshot';
    if (snapshot.action === 'add') {
      const names = snapshot.addedNames.slice(0, 3).join(', ');
      const remaining = snapshot.addedNames.length - 3;
      change = `add: ${snapshot.addedNames.length} name${snapshot.addedNames.length === 1 ? '' : 's'}`;
      if (names) change += ` (${names}${remaining > 0 ? `, +${remaining} more` : ''})`;
    } else if (snapshot.action === 'restore') {
      change = `before restoring #${snapshot.targetId}`;
    }
    return `**#${snapshot.id}** <t:${Math.floor(Date.parse(snapshot.createdAt) / 1000)}:R> by ${actor} — ${change}`;
  });
  const olderCount = snapshots.length - recent.length;
  const header = olderCount > 0
    ? `Recent Furdle name list changes (showing ${recent.length} of ${snapshots.length}):`
    : 'Recent Furdle name list changes:';
  return `${header}\n${lines.join('\n')}`;
}

export async function createFurdleFeature(client, {
  namesPath = NAMES_PATH,
  snapshotsPath = SNAPSHOTS_PATH,
  dailyPath = DAILY_STATE_PATH,
  getDate = () => getLocalDateTime().date,
  random = Math.random,
  fetchImpl = fetch,
  now = () => new Date(),
  furPoints = null,
} = {}) {
  let names = validateNames(await readJsonState(namesPath));
  const daily = await createDailyStore({ path: dailyPath, getDate, random });
  // Additions run one at a time so two uploads can't overwrite each other.
  let writeQueue = Promise.resolve();

  function queueWrite(task) {
    const run = writeQueue.then(task);
    writeQueue = run.catch(() => {});
    return run;
  }

  async function saveSnapshot({ names: currentNames, actor, action, addedNames = [], targetId }) {
    const history = await loadSnapshotHistory(snapshotsPath);
    const snapshot = {
      id: history.nextId,
      createdAt: now().toISOString(),
      actorId: actor.id ?? null,
      actorTag: actor.tag ?? actor.username ?? actor.id ?? 'unknown',
      action,
      addedNames,
      names: currentNames,
    };
    if (targetId !== undefined) snapshot.targetId = targetId;
    history.nextId += 1;
    history.snapshots = [...history.snapshots, snapshot].slice(-MAX_NAME_SNAPSHOTS);
    await writeJsonState(snapshotsPath, history);
    return snapshot;
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Furdle command registration');
    await channel.guild.commands.create(furdleCommand.toJSON());
  }

  function addNames(incoming, actor = {}) {
    return queueWrite(async () => {
      const result = mergeNames(names, incoming);
      await saveSnapshot({ names, actor, action: 'add', addedNames: result.added });
      if (result.added.length) {
        await writeJsonState(namesPath, result.names);
        names = result.names;
      }
      return result;
    });
  }

  function saveManualSnapshot(actor) {
    return queueWrite(() => saveSnapshot({ names, actor, action: 'manual' }));
  }

  function listSnapshots() {
    return queueWrite(async () => (await loadSnapshotHistory(snapshotsPath)).snapshots);
  }

  function restoreSnapshot(id, actor) {
    return queueWrite(async () => {
      const history = await loadSnapshotHistory(snapshotsPath);
      const target = history.snapshots.find(snapshot => snapshot.id === id);
      if (!target) return null;

      const rollback = await saveSnapshot({
        names,
        actor,
        action: 'restore',
        targetId: id,
      });
      await writeJsonState(namesPath, target.names);
      names = target.names;
      return { snapshot: target, rollback, names: target.names };
    });
  }

  const saveGame = (userId, game) => daily.saveGame(names, userId, game);

  async function finish(interaction, game) {
    await saveGame(interaction.user.id, game);
    const points = game.status === 'won' && furPoints
      ? await furPoints.award('furdle', getDate(), interaction.user.id).catch(error => {
        console.error('Failed to award Furdle Fur Points:', error);
        return 0;
      })
      : 0;
    await interaction.reply({ embeds: [buildEmbed(game, points ? `+${points} Fur Points 🐾` : undefined)], flags: MessageFlags.Ephemeral });
    // Post the spoiler-free result grid publicly.
    await interaction.followUp({ content: `<@${interaction.user.id}>\n${shareText(game)}`, allowedMentions: { users: [] } });
  }

  async function handleAdd(interaction) {
    const text = interaction.options.getString('names');
    if (!text) {
      // Public message so people can reply to it with a file.
      await interaction.reply(`${UPLOAD_PROMPT_MARKER}\nReply to this message with a **.txt** file of fursuiter names, one name per line. Duplicates are skipped automatically.`);
      return;
    }
    const actor = { id: interaction.user.id, tag: interaction.user.tag };
    const result = await addNames(parseNameList(text), actor);
    console.log(`Furdle: ${interaction.user.tag} (${interaction.user.id}) added ${result.added.length} names: ${result.added.join(', ') || '(none)'}.`);
    await interaction.reply({ content: formatAddResult(result), flags: MessageFlags.Ephemeral });
  }

  async function handleNames(interaction) {
    if (!canListNames(interaction)) {
      await interaction.reply({
        content: `You need the Manage Messages permission or the ${DEVELOPER_ROLE_NAME} role to list Furdle names.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply(buildNamesReply(names));
  }

  async function handleSnapshot(interaction, subcommand) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      await interaction.reply({ content: 'You need the Manage Messages permission to manage Furdle name snapshots.', flags: MessageFlags.Ephemeral });
      return;
    }

    const actor = { id: interaction.user.id, tag: interaction.user.tag };
    if (subcommand === 'save') {
      const snapshot = await saveManualSnapshot(actor);
      await interaction.reply({ content: `Saved Furdle name list snapshot **#${snapshot.id}**.`, flags: MessageFlags.Ephemeral });
      return;
    }
    if (subcommand === 'list') {
      const snapshots = await listSnapshots();
      await interaction.reply({
        content: formatSnapshotList(snapshots),
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const id = interaction.options.getInteger('id', true);
    const restored = await restoreSnapshot(id, actor);
    if (!restored) {
      await interaction.reply({ content: `Furdle name snapshot **#${id}** was not found.`, flags: MessageFlags.Ephemeral });
      return;
    }
    console.log(`Furdle: ${interaction.user.tag} (${interaction.user.id}) restored name snapshot #${id}.`);
    await interaction.reply({
      content: `Restored snapshot **#${id}** (${restored.names.length} names). The previous list was saved as **#${restored.rollback.id}**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handle(interaction) {
    const userId = interaction.user.id;
    const subcommand = interaction.options.getSubcommand();

    if (interaction.options.getSubcommandGroup(false) === 'snapshot') {
      await handleSnapshot(interaction, subcommand);
      return;
    }

    if (subcommand === 'add') {
      await handleAdd(interaction);
      return;
    }

    if (subcommand === 'names') {
      await handleNames(interaction);
      return;
    }

    const dailyNames = names;
    let game = await daily.getGame(dailyNames, userId);

    if (subcommand === 'start') {
      if (!game) {
        game = createGame((await daily.today(dailyNames)).name);
        await daily.saveGame(dailyNames, userId, game);
      }
      const note = game.status === 'playing'
        ? "Everyone gets the same name today. Spaces and symbols in names are ignored."
        : "You already played today's Furdle. A new name comes tomorrow!";
      await interaction.reply({ embeds: [buildEmbed(game, note)], flags: MessageFlags.Ephemeral });
      return;
    }

    if (!game) {
      await interaction.reply({ content: "You haven't started today's Furdle. Use `/furdle start` first.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (game.status !== 'playing') {
      await interaction.reply({ content: "You already finished today's Furdle. A new name comes tomorrow!", embeds: [buildEmbed(game)], flags: MessageFlags.Ephemeral });
      return;
    }

    if (subcommand === 'giveup') {
      game.status = 'lost';
      game.gaveUp = true;
      await finish(interaction, game);
      return;
    }

    const guess = interaction.options.getString('name', true);
    const error = validateGuess(guess, game.answer);
    if (error) {
      await interaction.reply({ embeds: [buildEmbed(game, error)], flags: MessageFlags.Ephemeral });
      return;
    }

    applyGuess(game, guess);
    await saveGame(userId, game);
    if (game.status !== 'playing') {
      await finish(interaction, game);
      return;
    }
    const left = MAX_GUESSES - game.guesses.length;
    await interaction.reply({
      embeds: [buildEmbed(game, `${left} ${left === 1 ? 'guess' : 'guesses'} left`)],
      flags: MessageFlags.Ephemeral,
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== furdleCommand.name) return;
    return handle(interaction).catch(error => {
      console.error('Failed to handle /furdle:', error);
    });
  }

  async function handleUpload(message) {
    if (message.author.bot || !message.reference?.messageId) return;
    const files = [...message.attachments.values()].filter(file => file.name?.toLowerCase().endsWith('.txt'));
    if (files.length === 0) return;

    const referenced = await message.fetchReference().catch(() => null);
    if (!referenced || referenced.author.id !== client.user?.id || !referenced.content.startsWith(UPLOAD_PROMPT_MARKER)) return;

    const incoming = [];
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        await message.reply(`${file.name} is too big (max ${MAX_FILE_BYTES / 1000} KB).`);
        return;
      }
      const response = await fetchImpl(file.url);
      if (!response.ok) throw new Error(`Downloading ${file.name} failed with HTTP ${response.status}.`);
      incoming.push(...parseNameList(await response.text()));
    }

    const result = await addNames(incoming, { id: message.author.id, tag: message.author.tag });
    console.log(`Furdle: ${message.author.tag} (${message.author.id}) added ${result.added.length} names from a file: ${result.added.join(', ') || '(none)'}.`);
    await message.reply({ content: formatAddResult(result), allowedMentions: { repliedUser: false } });
  }

  function handleMessageCreate(message) {
    return handleUpload(message).catch(error => {
      console.error('Failed to handle Furdle name upload:', error);
      void message.reply('Sorry, I could not read that file.').catch(() => {});
    });
  }

  return { initialize: registerCommands, handleInteraction, handleMessageCreate, addNames, daily };
}
