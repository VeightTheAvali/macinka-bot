import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, FUR_POINT_REWARDS, FUR_POINTS_MANAGER_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.fur-points.json', import.meta.url));
// Reward records older than this are forgotten; puzzles that old can't be rewarded again anyway.
const KEEP_AWARDS_MS = 60 * 86_400_000;
export const FUR = '🐾';
// Most points one /furpoints add can give, so a typo can't wreck the leaderboard.
export const MAX_GIFT = 10_000;

export const furPointsCommand = new SlashCommandBuilder()
  .setName('furpoints')
  .setDescription('Fur Points earned from Furdle, Wordle and Trivia')
  .addSubcommand(subcommand => subcommand.setName('balance').setDescription('Show Fur Points')
    .addUserOption(option => option.setName('member').setDescription('Whose points (default: yours)')))
  .addSubcommand(subcommand => subcommand.setName('leaderboard').setDescription('Show the top Fur Point earners'))
  .addSubcommand(subcommand => subcommand.setName('add').setDescription('Moderators: give Fur Points to a member')
    .addUserOption(option => option.setName('member').setDescription('Who gets the points').setRequired(true))
    .addIntegerOption(option => option.setName('points').setDescription('How many Fur Points to add')
      .setRequired(true).setMinValue(1).setMaxValue(MAX_GIFT))
    .addStringOption(option => option.setName('reason').setDescription('Why, shown in the message').setMaxLength(200)));

export async function createFurPointsFeature(client, {
  statePath = STATE_PATH,
  rewards = FUR_POINT_REWARDS,
  managerIds = FUR_POINTS_MANAGER_IDS,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    balances: saved.balances && typeof saved.balances === 'object' ? saved.balances : {},
    awarded: saved.awarded && typeof saved.awarded === 'object' ? saved.awarded : {},
  };
  let queue = Promise.resolve();
  // Points riding on games still in progress. Kept in memory only, so a restart gives them back.
  const held = new Map();

  async function save() {
    const cutoff = now() - KEEP_AWARDS_MS;
    for (const [key, at] of Object.entries(state.awarded)) {
      if (at < cutoff) delete state.awarded[key];
    }
    await writeJsonState(statePath, state);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Fur Points command registration');
    await channel.guild.commands.create(furPointsCommand.toJSON());
  }

  function balance(userId) {
    return state.balances[userId] ?? 0;
  }

  // Gives the reward for `source` ('furdle', 'wordle', 'trivia') once per member and puzzle.
  // Returns the points given, or 0 when this member was already rewarded for it.
  function award(source, puzzleId, userId) {
    const amount = rewards[source];
    if (!amount || !userId || puzzleId === undefined || puzzleId === null) return Promise.resolve(0);
    const run = queue.then(async () => {
      const key = `${source}:${puzzleId}:${userId}`;
      if (state.awarded[key]) return 0;
      state.awarded[key] = now();
      state.balances[userId] = balance(userId) + amount;
      await save();
      return amount;
    });
    queue = run.catch(error => console.error('Failed to save Fur Points:', error));
    return run;
  }

  // Adds points given by a moderator and returns the new balance once it is saved.
  function add(userId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) return Promise.reject(new Error('Fur Points to add must be a positive whole number.'));
    const run = queue.then(async () => {
      state.balances[userId] = balance(userId) + amount;
      await save();
      return balance(userId);
    });
    queue = run.catch(error => console.error('Failed to save Fur Points:', error));
    return run;
  }

  function canManage(interaction) {
    if (!interaction.inCachedGuild?.()) return false;
    return interaction.user.id === interaction.guild.ownerId
      || managerIds.some(id => id === interaction.user.id || interaction.member.roles.cache.has(id));
  }

  // What a member can still bet: their balance minus stakes in unfinished games.
  function available(userId) {
    return balance(userId) - (held.get(userId) ?? 0);
  }

  // Reserves a stake. Returns false, reserving nothing, when the member can't cover it.
  function hold(userId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > available(userId)) return false;
    held.set(userId, (held.get(userId) ?? 0) + amount);
    return true;
  }

  // Ends a game: releases the held stake and pays out `payout`, which includes the stake
  // (0 = lost, equal to the stake = push). Takes effect at once and is saved in the background.
  function settle(userId, stake, payout) {
    const left = (held.get(userId) ?? 0) - stake;
    if (left > 0) held.set(userId, left);
    else held.delete(userId);
    if (payout !== stake) {
      state.balances[userId] = balance(userId) + payout - stake;
      queue = queue.then(save).catch(error => console.error('Failed to save Fur Points:', error));
    }
    return balance(userId);
  }

  // Resolves once every change so far has been saved.
  function flush() {
    return queue;
  }

  function leaderboard(limit = 10) {
    return Object.entries(state.balances)
      .filter(([, points]) => points > 0)
      .sort(([idA, a], [idB, b]) => b - a || idA.localeCompare(idB))
      .slice(0, limit);
  }

  async function handleAdd(interaction) {
    if (!canManage(interaction)) {
      await interaction.reply({ content: 'Only moderators can give Fur Points.', flags: MessageFlags.Ephemeral });
      return;
    }
    const user = interaction.options.getUser('member');
    if (user.bot) {
      await interaction.reply({ content: "Bots can't have Fur Points.", flags: MessageFlags.Ephemeral });
      return;
    }
    const amount = interaction.options.getInteger('points');
    const reason = interaction.options.getString('reason');
    const total = await add(user.id, amount);
    console.log(`Fur Points: ${interaction.user.id} gave ${amount} to ${user.id}.`);
    await interaction.reply({
      content: `${FUR} <@${interaction.user.id}> gave <@${user.id}> **${amount}** Fur Point${amount === 1 ? '' : 's'}. Balance: **${total}**.`
        + (reason ? `\nReason: ${reason}` : ''),
      allowedMentions: { users: [user.id] },
    });
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'add') {
      await handleAdd(interaction);
      return;
    }
    if (subcommand === 'balance') {
      const user = interaction.options.getUser('member') ?? interaction.user;
      const self = user.id === interaction.user.id;
      await interaction.reply({
        content: `${FUR} ${self ? 'You have' : `<@${user.id}> has`} **${balance(user.id)}** Fur Points.`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    const medals = ['🥇', '🥈', '🥉'];
    const rows = leaderboard().map(([id, points], index) => `${medals[index] || `${index + 1}.`} <@${id}> — **${points}**`);
    const embed = new EmbedBuilder()
      .setColor(0xC27C0E)
      .setTitle(`${FUR} Fur Points leaderboard`)
      .setDescription(rows.length ? rows.join('\n') : 'Nobody has Fur Points yet. Solve a Furdle, Wordle or Trivia question!')
      .setFooter({ text: `Furdle +${rewards.furdle} · Wordle +${rewards.wordle} · Trivia +${rewards.trivia}` });
    await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== furPointsCommand.name) return;
    console.log(`Received /furpoints ${interaction.options.getSubcommand()}.`);
    void handle(interaction).catch(error => console.error('Failed to handle /furpoints:', error));
  }

  return { initialize: registerCommands, handleInteraction, award, add, balance, available, hold, settle, flush, leaderboard };
}
