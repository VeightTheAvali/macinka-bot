import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { MAX_WRONG, createGame, drawGallows, guess, maskedWord } from './game.js';

const WORD_FILES = {
  cs: fileURLToPath(new URL('./words-cs.json', import.meta.url)),
  en: fileURLToPath(new URL('./words-en.json', import.meta.url)),
};
const LANGUAGE_NAMES = { cs: 'čeština', en: 'English' };

export const hangmanCommand = new SlashCommandBuilder()
  .setName('hangman')
  .setDescription('Guess the word before the stick figure is hanged')
  .addSubcommand(subcommand => subcommand.setName('start').setDescription('Start a game in this channel')
    .addStringOption(option => option.setName('language').setDescription('Word language (default: čeština)').addChoices(
      { name: 'čeština', value: 'cs' },
      { name: 'English', value: 'en' },
    )))
  .addSubcommand(subcommand => subcommand.setName('guess').setDescription('Guess a letter or the whole word')
    .addStringOption(option => option.setName('guess').setDescription('A letter or the whole word').setRequired(true).setMaxLength(30)))
  .addSubcommand(subcommand => subcommand.setName('stop').setDescription('Give up and reveal the word'));

// Word lists are read each game so edits apply without a restart.
export function loadWords(language) {
  const words = JSON.parse(readFileSync(WORD_FILES[language], 'utf8'));
  return words.filter(word => typeof word === 'string' && /^\p{L}{3,}$/u.test(word));
}

export function buildBoard(game, note) {
  const colors = { won: 0x2ECC71, lost: 0xE74C3C, playing: 0x3498DB };
  const status = game.over ? (game.solvedBy ? 'won' : 'lost') : 'playing';
  const embed = new EmbedBuilder()
    .setColor(colors[status])
    .setTitle(`🪢 Hangman (${LANGUAGE_NAMES[game.language]})`)
    .setDescription(`${note ? `${note}\n` : ''}\`\`\`\n${drawGallows(game.wrong.length)}\n\`\`\`\n\`${maskedWord(game)}\``)
    .addFields({ name: 'Wrong', value: game.wrong.length ? game.wrong.map(item => item.toUpperCase()).join(', ') : '-' });
  if (!game.over) embed.setFooter({ text: `${MAX_WRONG - game.wrong.length} tries left · /hangman guess · accents don't matter` });
  return embed;
}

export function createHangmanFeature(client, { random = Math.random, words = loadWords } = {}) {
  const games = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Hangman command registration');
    await channel.guild.commands.create(hangmanCommand.toJSON());
  }

  async function start(interaction) {
    const current = games.get(interaction.channelId);
    if (current && !current.over) {
      await interaction.reply({ content: 'A game is already running here.', embeds: [buildBoard(current)], flags: MessageFlags.Ephemeral });
      return;
    }
    const language = interaction.options.getString('language') ?? 'cs';
    const list = words(language);
    const game = createGame(list[Math.floor(random() * list.length)], language);
    games.set(interaction.channelId, game);
    await interaction.reply({ embeds: [buildBoard(game, `<@${interaction.user.id}> started a game. The word has **${[...game.word].length}** letters.`)], allowedMentions: { parse: [] } });
  }

  async function makeGuess(interaction) {
    const game = games.get(interaction.channelId);
    if (!game || game.over) {
      await interaction.reply({ content: 'No game here. Start one with `/hangman start`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const value = interaction.options.getString('guess');
    const { result } = guess(game, value, interaction.user.id);
    if (result === 'invalid') {
      await interaction.reply({ content: 'Guess one letter or the whole word, letters only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (result === 'repeat') {
      await interaction.reply({ content: `**${value.toUpperCase()}** was already guessed.`, flags: MessageFlags.Ephemeral });
      return;
    }
    const who = `<@${interaction.user.id}>`;
    const notes = {
      hit: `${who} guessed **${value.toUpperCase()}** ✅`,
      miss: `${who} guessed **${value.toUpperCase()}** ❌`,
      won: `🎉 ${who} got it! The word was **${game.word.toUpperCase()}**.`,
      lost: `💀 Hanged. The word was **${game.word.toUpperCase()}**.`,
    };
    if (game.over) games.delete(interaction.channelId);
    await interaction.reply({ embeds: [buildBoard(game, notes[result])], allowedMentions: { parse: [] } });
  }

  async function stop(interaction) {
    const game = games.get(interaction.channelId);
    if (!game) {
      await interaction.reply({ content: 'No game is running here.', flags: MessageFlags.Ephemeral });
      return;
    }
    game.over = true;
    games.delete(interaction.channelId);
    await interaction.reply({ embeds: [buildBoard(game, `<@${interaction.user.id}> gave up. The word was **${game.word.toUpperCase()}**.`)], allowedMentions: { parse: [] } });
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== hangmanCommand.name) return;
    const subcommand = interaction.options.getSubcommand();
    console.log(`Received /hangman ${subcommand}.`);
    const handler = { start, guess: makeGuess, stop }[subcommand];
    try {
      await handler(interaction);
    } catch (error) {
      console.error(`Failed to execute /hangman ${subcommand}:`, error);
    }
  }

  return { initialize: registerCommands, handleInteraction: interaction => void handleInteraction(interaction), games };
}
