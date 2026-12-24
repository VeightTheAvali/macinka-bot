import { fileURLToPath } from 'node:url';
import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { CHANNELS, FUR_POINTS_JACKPOT_PERCENT, FUR_POINTS_MAX_BET } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { points } from '../fur-points/bets.js';

const STATE_PATH = fileURLToPath(new URL('../../.casino.json', import.meta.url));
// Games against the bot. In the others the points go to another member, so there is no cut.
const HOUSE_GAMES = new Set(['slots', 'roulette', 'blackjack', 'crash', 'mines', 'higherlower', 'race', 'pawlympus']);
// The jackpot never starts below this many points.
const JACKPOT_SEED = 100;
// Bets this big win the whole jackpot. Smaller ones win a share, so betting 1 point over and over isn't the best way to get it.
export const FULL_JACKPOT_BET = Math.min(100, FUR_POINTS_MAX_BET);

// A losing streak shorter than this isn't bad luck yet.
const MIN_UNLUCKY_STREAK = 3;
const GAME_NAMES = {
  slots: 'slots', roulette: 'roulette', blackjack: 'blackjack', crash: 'crash', mines: 'mines',
  higherlower: 'higher or lower', race: 'the race', pawlympus: 'Pawlympus', pot: 'the pot', coinflip: 'a coinflip',
};

export const casinoCommand = new SlashCommandBuilder()
  .setName('casino')
  .setDescription("This week's biggest win, biggest loss and unluckiest player")
  .addStringOption(option => option.setName('week').setDescription('Which week (default: this week)').addChoices(
    { name: 'this week', value: 'this' },
    { name: 'last week', value: 'last' },
  ));

// The Monday that starts the week of `when`, like "2026-12-21", in the bot's timezone.
export function weekStart(when, weeksAgo = 0) {
  const day = new Date(`${getLocalDateTime(when).date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7 - weeksAgo * 7);
  return day.toISOString().slice(0, 10);
}

export async function createCasinoFeature(client, {
  furPoints,
  statePath = STATE_PATH,
  jackpotPercent = FUR_POINTS_JACKPOT_PERCENT,
  seed = JACKPOT_SEED,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    // In hundredths of a point, so the cut of a small bet isn't rounded away.
    jackpot: Number.isSafeInteger(saved.jackpot) ? saved.jackpot : seed * 100,
    // Per week (by its Monday) and member: biggest win and loss, current and longest losing streak.
    weeks: saved.weeks && typeof saved.weeks === 'object' ? saved.weeks : {},
  };

  function save() {
    void writeJsonState(statePath, state).catch(error => console.error('Failed to save the casino:', error));
  }

  function jackpot() {
    return Math.floor(state.jackpot / 100);
  }

  // Takes what a jackpot spin with this bet wins out of the jackpot and returns it.
  function claimJackpot(bet) {
    const won = Math.floor(jackpot() * Math.min(bet, FULL_JACKPOT_BET) / FULL_JACKPOT_BET);
    state.jackpot = Math.max(state.jackpot - won * 100, seed * 100);
    save();
    return won;
  }

  function record({ game, userId, stake, payout }) {
    const week = weekStart(now());
    const lastWeek = weekStart(now(), 1);
    for (const key of Object.keys(state.weeks)) {
      if (key !== week && key !== lastWeek) delete state.weeks[key];
    }
    const member = (state.weeks[week] ??= {})[userId] ??= { win: null, loss: null, streak: 0, worstStreak: 0 };
    if (payout > stake) {
      member.streak = 0;
      if (payout - stake > (member.win?.points ?? 0)) member.win = { points: payout - stake, game };
    } else if (payout < stake) {
      member.streak += 1;
      member.worstStreak = Math.max(member.worstStreak, member.streak);
      if (stake - payout > (member.loss?.points ?? 0)) member.loss = { points: stake - payout, game };
    }
  }

  furPoints.onRound(round => {
    const { game, stake, payout } = round;
    record(round);
    if (HOUSE_GAMES.has(game) && payout < stake) state.jackpot += (stake - payout) * jackpotPercent;
    save();
  });

  // The member with the highest `score`, or null when nobody has one.
  function top(members, score) {
    const [best] = Object.entries(members).filter(([, member]) => score(member) > 0)
      .sort(([, a], [, b]) => score(b) - score(a));
    return best ? { userId: best[0], ...best[1] } : null;
  }

  function embed(weeksAgo = 0) {
    const members = state.weeks[weekStart(now(), weeksAgo)] ?? {};
    const win = top(members, member => member.win?.points ?? 0);
    const loss = top(members, member => member.loss?.points ?? 0);
    const unlucky = top(members, member => (member.worstStreak >= MIN_UNLUCKY_STREAK ? member.worstStreak : 0));
    return new EmbedBuilder()
      .setColor(0xC27C0E)
      .setTitle(`🎰 Casino, ${weeksAgo ? 'last' : 'this'} week`)
      .addFields(
        { name: '🤑 Biggest win', value: win ? `${furPoints.label(win.userId)} won ${points(win.win.points)} in ${GAME_NAMES[win.win.game]}` : 'Nobody has won yet.' },
        { name: '💸 Biggest loss', value: loss ? `${furPoints.label(loss.userId)} lost ${points(loss.loss.points)} in ${GAME_NAMES[loss.loss.game]}` : 'Nobody has lost yet.' },
        { name: '🐈‍⬛ Unluckiest player', value: unlucky ? `${furPoints.label(unlucky.userId)} lost **${unlucky.worstStreak}** bets in a row` : `Nobody has lost ${MIN_UNLUCKY_STREAK} bets in a row.` },
        { name: '💰 Slots jackpot right now', value: points(jackpot()) },
      )
      .setFooter({ text: 'A new week starts on Monday.' });
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Casino command registration');
    await channel.guild.commands.create(casinoCommand.toJSON());
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== casinoCommand.name) return;
    console.log('Received /casino.');
    const weeksAgo = interaction.options.getString('week') === 'last' ? 1 : 0;
    void interaction.reply({ embeds: [embed(weeksAgo)], allowedMentions: { parse: [] } })
      .catch(error => console.error('Failed to handle /casino:', error));
  }

  return { initialize: registerCommands, handleInteraction, jackpot, claimJackpot, embed };
}
