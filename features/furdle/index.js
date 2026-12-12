import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  MAX_GUESSES, applyGuess, createGame, loadNames, pickName, renderBoard, shareText, validateGuess,
} from './game.js';

const NAMES_PATH = fileURLToPath(new URL('./names.json', import.meta.url));

export const furdleCommand = new SlashCommandBuilder()
  .setName('furdle')
  .setDescription('Guess the fursuiter name, Wordle style')
  .addSubcommand(subcommand => subcommand
    .setName('start')
    .setDescription('Start a new Furdle game'))
  .addSubcommand(subcommand => subcommand
    .setName('guess')
    .setDescription('Guess the fursuiter name')
    .addStringOption(option => option.setName('name').setDescription('Your guess').setRequired(true).setMaxLength(12)))
  .addSubcommand(subcommand => subcommand
    .setName('giveup')
    .setDescription('Give up and reveal the name'));

const COLORS = { playing: 0x5865f2, won: 0x57f287, lost: 0xed4245 };

function buildEmbed(game, note) {
  const title = {
    playing: `Furdle - ${game.answer.length} characters`,
    won: `Furdle - solved in ${game.guesses.length}/${MAX_GUESSES}!`,
    lost: `Furdle - the name was ${game.displayName}`,
  }[game.status];
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(COLORS[game.status])
    .setDescription(renderBoard(game));
  if (note) embed.setFooter({ text: note });
  return embed;
}

export function createFurdleFeature(client, { namesPath = NAMES_PATH, random = Math.random } = {}) {
  // One game per user, kept in memory; a restart clears unfinished games.
  const games = new Map();

  async function registerCommands() {
    // Validate the names file at startup so mistakes show up in the log.
    loadNames(namesPath);
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Furdle command registration');
    await channel.guild.commands.create(furdleCommand.toJSON());
  }

  function startGame(userId) {
    // Re-read the file each game so names added to names.json work without a restart.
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

  async function handle(interaction) {
    const userId = interaction.user.id;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'start') {
      const game = startGame(userId);
      await interaction.reply({
        embeds: [buildEmbed(game, 'Use /furdle guess to play. Starting again replaces your current game.')],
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

  return { initialize: registerCommands, handleInteraction, games };
}
