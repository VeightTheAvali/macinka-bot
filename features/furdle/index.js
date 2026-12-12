import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { writeJsonState } from '../../lib/json-state.js';
import {
  MAX_GUESSES, MAX_RAW_LENGTH, applyGuess, createGame, loadNames, mergeNames, parseNameList, pickName,
  renderBoard, renderLetters, shareText, validateGuess,
} from './game.js';

const NAMES_PATH = fileURLToPath(new URL('./names.json', import.meta.url));
// The bot's "reply with a .txt file" message starts with this, so replies can be recognised after a restart.
export const UPLOAD_PROMPT_MARKER = '📄 **Furdle name upload**';
const MAX_FILE_BYTES = 100_000;

export const furdleCommand = new SlashCommandBuilder()
  .setName('furdle')
  .setDescription('Guess the fursuiter name, Wordle style')
  .addSubcommand(subcommand => subcommand
    .setName('start')
    .setDescription('Start a new Furdle game'))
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
      .setMaxLength(1500)));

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
  if (game.guesses.length > 0) embed.addFields({ name: 'Letters', value: renderLetters(game) });
  if (note) embed.setFooter({ text: note });
  return embed;
}

function truncateList(items, max = 900) {
  const text = items.join(', ');
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export function formatAddResult({ names, added, duplicates, invalid }) {
  const lines = [`Added **${added.length}** name${added.length === 1 ? '' : 's'}. The list now has ${names.length}.`];
  if (added.length) lines.push(`✅ ${truncateList(added)}`);
  if (duplicates.length) lines.push(`🔁 Already on the list (skipped): ${truncateList(duplicates)}`);
  if (invalid.length) lines.push(`⚠️ Not added: ${truncateList(invalid.map(({ name, error }) => `${name} (${error})`))}`);
  return lines.join('\n');
}

export function createFurdleFeature(client, {
  namesPath = NAMES_PATH,
  random = Math.random,
  fetchImpl = fetch,
} = {}) {
  // One game per user, kept in memory; a restart clears unfinished games.
  const games = new Map();
  // Additions run one at a time so two uploads can't overwrite each other.
  let writeQueue = Promise.resolve();

  async function registerCommands() {
    // Validate the names file at startup so mistakes show up in the log.
    loadNames(namesPath);
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Furdle command registration');
    await channel.guild.commands.create(furdleCommand.toJSON());
  }

  function addNames(incoming) {
    const run = writeQueue.then(() => {
      const result = mergeNames(loadNames(namesPath), incoming);
      if (result.added.length) writeJsonState(namesPath, result.names);
      return result;
    });
    writeQueue = run.catch(() => {});
    return run;
  }

  function startGame(userId) {
    // Re-read the file each game so new names work without a restart.
    const game = createGame(pickName(loadNames(namesPath), random));
    games.set(userId, game);
    return game;
  }

  async function finish(interaction, game) {
    games.delete(interaction.user.id);
    await interaction.reply({ embeds: [buildEmbed(game)], flags: MessageFlags.Ephemeral });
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
    const result = await addNames(parseNameList(text));
    console.log(`Furdle: ${interaction.user.tag} added ${result.added.length} names.`);
    await interaction.reply({ content: formatAddResult(result), flags: MessageFlags.Ephemeral });
  }

  async function handle(interaction) {
    const userId = interaction.user.id;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'add') {
      await handleAdd(interaction);
      return;
    }

    if (subcommand === 'start') {
      const game = startGame(userId);
      await interaction.reply({
        embeds: [buildEmbed(game, 'Use /furdle guess to play. Spaces and symbols in names are ignored. Starting again replaces your current game.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const game = games.get(userId);
    if (!game) {
      await interaction.reply({ content: 'You have no Furdle game running. Use `/furdle start` first.', flags: MessageFlags.Ephemeral });
      return;
    }

    if (subcommand === 'giveup') {
      game.status = 'lost';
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
    void handle(interaction).catch(error => {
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

    const result = await addNames(incoming);
    console.log(`Furdle: ${message.author.tag} added ${result.added.length} names from a file.`);
    await message.reply({ content: formatAddResult(result), allowedMentions: { repliedUser: false } });
  }

  function handleMessageCreate(message) {
    void handleUpload(message).catch(error => {
      console.error('Failed to handle Furdle name upload:', error);
      void message.reply('Sorry, I could not read that file.').catch(() => {});
    });
  }

  return { initialize: registerCommands, handleInteraction, handleMessageCreate, addNames, games };
}
