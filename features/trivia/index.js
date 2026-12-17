import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS, TRIVIA_POST_TIME } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { findFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { LETTERS, POINTS, answerRound, fromOpenTdb, leaderboard, makeRound } from './trivia.js';

const STATE_PATH = fileURLToPath(new URL('../../.trivia-state.json', import.meta.url));
const QUESTIONS_PATH = fileURLToPath(new URL('./questions.json', import.meta.url));
const OPEN_TDB_URL = 'https://opentdb.com/api.php?amount=1&type=multiple&encode=url3986';
export const TRIVIA_CHANNEL_NAME = /^(trivia|kv[ií]z)$/i;
const COLOR = 0x9B59B6;
const DIFFICULTY_LABEL = { easy: 'easy', medium: 'medium', hard: 'hard' };

export const triviaCommand = new SlashCommandBuilder()
  .setName('trivia')
  .setDescription('Daily trivia question')
  .addSubcommand(subcommand => subcommand.setName('today').setDescription("Answer today's question"))
  .addSubcommand(subcommand => subcommand.setName('leaderboard').setDescription('Top trivia players'))
  .addSubcommand(subcommand => subcommand.setName('new').setDescription('Moderators: close today\'s question and post a new one now'));

async function fetchQuestion() {
  const response = await fetch(OPEN_TDB_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Open Trivia DB answered HTTP ${response.status}`);
  const body = await response.json();
  if (body.response_code !== 0 || !body.results?.[0]) throw new Error(`Open Trivia DB response code ${body.response_code}`);
  return fromOpenTdb(body.results[0]);
}

function localQuestion(random) {
  const questions = JSON.parse(readFileSync(QUESTIONS_PATH, 'utf8'));
  return questions[Math.floor(random() * questions.length)];
}

export function buildQuestionEmbed(round) {
  const answered = Object.keys(round.answers).length;
  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('🧠 Daily trivia')
    .setDescription(`**${round.question}**\n\n${round.choices.map((choice, index) => `**${LETTERS[index]}** ${choice}`).join('\n')}`)
    .addFields(
      { name: 'Category', value: round.category, inline: true },
      { name: 'Difficulty', value: `${DIFFICULTY_LABEL[round.difficulty]} (${POINTS[round.difficulty]} pt, +1 for the first right answer)`, inline: true },
    )
    .setFooter({ text: `${answered} answered · one try each · the answer is revealed with the next question` });
}

export function buildQuestionButtons(round, { reveal = false } = {}) {
  const buttons = round.choices.map((choice, index) => {
    const label = `${LETTERS[index]}: ${choice}`;
    return new ButtonBuilder()
      .setCustomId(`trivia:${round.date}:${index}`)
      .setLabel(label.length > 80 ? `${label.slice(0, 77)}...` : label)
      .setStyle(reveal && index === round.correctIndex ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(reveal);
  });
  return [new ActionRowBuilder().addComponents(buttons)];
}

export function buildRevealEmbed(round) {
  const total = Object.keys(round.answers).length;
  const first = round.correctUsers[0];
  return buildQuestionEmbed(round)
    .setColor(0x95A5A6)
    .addFields({
      name: 'Answer',
      value: `**${LETTERS[round.correctIndex]}: ${round.choices[round.correctIndex]}**\n${round.correctUsers.length}/${total} got it right${first ? `, first was <@${first}>` : ''}.`,
    })
    .setFooter({ text: 'Closed' });
}

export async function createTriviaFeature(client, {
  statePath = STATE_PATH,
  channelId = CHANNELS.trivia,
  postTime = TRIVIA_POST_TIME,
  random = Math.random,
  getQuestion = fetchQuestion,
  now = () => new Date(),
  furPoints = null,
} = {}) {
  const saved = await readJsonState(statePath);
  const state = {
    current: saved?.current ?? null,
    scores: saved?.scores && typeof saved.scores === 'object' ? saved.scores : {},
  };
  let posting = null;

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function homeChannel() {
    return getTextChannel(client, CHANNELS.wordleOutput, 'Trivia');
  }

  async function registerCommands() {
    const channel = await homeChannel();
    await channel.guild.commands.create(triviaCommand.toJSON());
  }

  async function triviaChannel() {
    const home = await homeChannel();
    return (await findFeatureChannel(home.guild, channelId, TRIVIA_CHANNEL_NAME)) ?? home;
  }

  async function closeRound(round) {
    if (!round?.messageId) return;
    try {
      const channel = await client.channels.fetch(round.channelId);
      const message = await channel.messages.fetch(round.messageId);
      await message.edit({ embeds: [buildRevealEmbed(round)], components: buildQuestionButtons(round, { reveal: true }), allowedMentions: { parse: [] } });
    } catch (error) {
      console.error('Failed to reveal the previous trivia answer:', error.message);
    }
  }

  async function postQuestion(date) {
    let question;
    try {
      question = await getQuestion();
    } catch (error) {
      console.error('Trivia: using a built-in question because', error.message);
      question = localQuestion(random);
    }
    const previous = state.current;
    const round = makeRound(question, date, random);
    const channel = await triviaChannel();
    await closeRound(previous);
    const message = await channel.send({
      embeds: [buildQuestionEmbed(round)],
      components: buildQuestionButtons(round),
      allowedMentions: { parse: [] },
    });
    round.messageId = message.id;
    round.channelId = channel.id;
    state.current = round;
    await save();
    console.log(`Posted the trivia question for ${date}.`);
    return round;
  }

  function postOnce(date) {
    posting ||= postQuestion(date).finally(() => {
      posting = null;
    });
    return posting;
  }

  async function checkSchedule() {
    const { date, time } = getLocalDateTime(now());
    if (state.current?.date === date || time < postTime) return;
    try {
      await postOnce(date);
    } catch (error) {
      console.error('Failed to post the daily trivia question:', error);
    }
  }

  async function handleButton(interaction) {
    const [, date, choiceText] = interaction.customId.split(':');
    const round = state.current;
    if (!round || round.date !== date) {
      await interaction.reply({ content: 'This question is closed. Try `/trivia today`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const result = answerRound(round, state.scores, interaction.user.id, Number(choiceText));
    if (result.status === 'already') {
      await interaction.reply({ content: 'You already answered today. Come back tomorrow!', flags: MessageFlags.Ephemeral });
      return;
    }
    await save();
    const furPointsWon = result.status === 'correct' && furPoints
      ? await furPoints.award('trivia', round.date, interaction.user.id).catch(error => {
        console.error('Failed to award Trivia Fur Points:', error);
        return 0;
      })
      : 0;
    const text = result.status === 'correct'
      ? `✅ Correct! +${result.points} pt${result.first ? ' (first!)' : ''}${furPointsWon ? `, +${furPointsWon} Fur Points 🐾` : ''}. Streak: ${result.streak} day${result.streak === 1 ? '' : 's'}.`
      : '❌ Wrong. The answer is revealed with the next question.';
    await interaction.reply({ content: text, flags: MessageFlags.Ephemeral });

    // Keep the answer count on the public question up to date.
    const message = interaction.message?.id === round.messageId
      ? interaction.message
      : await client.channels.fetch(round.channelId).then(channel => channel.messages.fetch(round.messageId)).catch(() => null);
    await message?.edit({ embeds: [buildQuestionEmbed(round)], components: buildQuestionButtons(round) }).catch(error => {
      console.error('Failed to update the trivia answer count:', error.message);
    });
  }

  async function handleCommand(interaction) {
    const subcommand = interaction.options.getSubcommand();
    console.log(`Received /trivia ${subcommand}.`);
    if (subcommand === 'today') {
      const round = state.current;
      if (!round) {
        await interaction.reply({ content: `No question yet. The first one comes at ${postTime}.`, flags: MessageFlags.Ephemeral });
        return;
      }
      const answered = Object.hasOwn(round.answers, interaction.user.id);
      await interaction.reply({
        embeds: [buildQuestionEmbed(round)],
        components: answered ? [] : buildQuestionButtons(round),
        content: answered ? 'You already answered this one.' : undefined,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (subcommand === 'leaderboard') {
      const top = leaderboard(state.scores);
      const medals = ['🥇', '🥈', '🥉'];
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle('🧠 Trivia leaderboard')
        .setDescription(top.map(([id, score], index) => (
          `${medals[index] || `${index + 1}.`} <@${id}> — **${score.points}** pt · ${score.correct}/${score.answered} right · best streak ${score.bestStreak}`
        )).join('\n') || 'Nobody has answered yet.');
      await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
      return;
    }
    if (subcommand === 'new') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
        await interaction.reply({ content: 'You need the Manage Messages permission for this.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const round = await postOnce(getLocalDateTime(now()).date);
      await interaction.editReply({ content: `Posted a new question in <#${round.channelId}>.` });
    }
  }

  async function handleInteraction(interaction) {
    try {
      if (interaction.isButton?.() && interaction.customId.startsWith('trivia:')) {
        await handleButton(interaction);
      } else if (interaction.isChatInputCommand?.() && interaction.commandName === triviaCommand.name) {
        await handleCommand(interaction);
      }
    } catch (error) {
      console.error('Failed to handle a trivia interaction:', error);
    }
  }

  return { initialize: registerCommands, checkSchedule, handleInteraction: i => void handleInteraction(i), state };
}
