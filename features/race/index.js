import { randomInt as cryptoRandomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { betModal, readBetModal } from '../fur-points/bet-modal.js';
import { COLORS, addBetOption, payoutFor, points, takeBet, times } from '../fur-points/bets.js';
import { createLiveMessage } from '../fur-points/live.js';
import { RACERS, drawTrack, pickWinner, raceFrames } from './track.js';

const BETTING_MS = 30_000;
const FRAMES = 8;
const FRAME_MS = 1_500;

export const raceCommand = addBetOption(new SlashCommandBuilder()
  .setName('race')
  .setDescription('Start a furry race, or bet on the one that is about to start'))
  .addStringOption(option => option.setName('racer').setDescription('Who wins?').setRequired(true)
    .addChoices(...Object.entries(RACERS).map(([value, { emoji, name, payout }]) => ({
      name: `${emoji} ${name}, pays ${times(payout)}`, value,
    }))));

export function createRaceFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  bettingMs = BETTING_MS,
  frameMs = FRAME_MS,
  now = () => Date.now(),
} = {}) {
  // One race per channel, by channel ID.
  const races = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Race command registration');
    await channel.guild.commands.create(raceCommand.toJSON());
  }

  const betLines = race => [...race.bets].map(([userId, { bet, racer }]) => `${RACERS[racer].emoji} <@${userId}>: **${bet}**`).join('\n');

  function message(description, color, components = []) {
    return {
      // An embed description holds 4096 characters.
      embeds: [new EmbedBuilder().setColor(color).setTitle('🏁 Furry race').setDescription(description.slice(0, 4096))],
      components,
      allowedMentions: { parse: [] },
    };
  }

  function bettingView(race) {
    return message(
      `The race starts <t:${Math.ceil(race.startsAt / 1000)}:R>. Pick your racer!\n\n${betLines(race)}`,
      COLORS.playing,
      [new ActionRowBuilder().addComponents(Object.entries(RACERS).map(([key, { emoji, payout }]) => new ButtonBuilder()
        .setCustomId(`race:${key}`).setEmoji(emoji).setLabel(times(payout)).setStyle(ButtonStyle.Secondary)))],
    );
  }

  async function run(race) {
    race.running = true;
    const live = createLiveMessage(payload => race.interaction.editReply(payload));
    const winner = pickWinner(randomInt);
    const frames = raceFrames(winner, FRAMES, randomInt);
    try {
      for (const positions of frames.slice(0, -1)) {
        void live.frame(message(`${drawTrack(positions)}\n\n${betLines(race)}`, COLORS.playing));
        await sleep(frameMs);
      }
    } finally {
      races.delete(race.channelId);
      const results = [...race.bets].map(([userId, { bet, racer }]) => {
        const payout = racer === winner ? payoutFor(bet, RACERS[winner].payout) : 0;
        const balance = furPoints.settle(userId, bet, payout, 'race');
        return `${RACERS[racer].emoji} <@${userId}> ${payout ? `won ${points(payout - bet)}!` : `lost ${points(bet)}.`} Balance: **${balance}**`;
      });
      const { emoji, name } = RACERS[winner];
      await live.finish(message(
        `${drawTrack(frames.at(-1))}\n\n🏆 **${emoji} ${name} wins!**\n${results.join('\n')}`,
        results.some(line => line.includes(' won ')) ? COLORS.win : COLORS.lose,
      ));
    }
  }

  async function join(interaction, racer, bet, { mayStart }) {
    const race = races.get(interaction.channelId);
    const problem = (race?.running && 'This race is already running. Wait for the next one.')
      || (race?.bets.has(interaction.user.id) && 'You already bet on this race.')
      || (!race && !mayStart && 'Betting is over. Start a new race with /race.');
    if (problem) {
      await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
      return;
    }
    if (await takeBet(interaction, furPoints, bet) === null) return;
    if (race) {
      race.bets.set(interaction.user.id, { bet, racer });
      await interaction.reply({ content: `You bet ${points(bet)} on ${RACERS[racer].emoji} ${RACERS[racer].name}.`, flags: MessageFlags.Ephemeral });
      if (!race.running) await race.interaction.editReply(bettingView(race));
      return;
    }
    const started = {
      channelId: interaction.channelId, interaction, running: false,
      startsAt: now() + bettingMs, bets: new Map([[interaction.user.id, { bet, racer }]]),
    };
    races.set(started.channelId, started);
    try {
      await interaction.reply(bettingView(started));
    } catch (error) {
      races.delete(started.channelId);
      for (const [userId, entry] of started.bets) furPoints.settle(userId, entry.bet, entry.bet);
      throw error;
    }
    setTimeout(() => void run(started).catch(error => console.error('Failed to run a race:', error)), bettingMs);
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('race:')) {
      const { emoji, name } = RACERS[interaction.customId.split(':')[1]];
      await interaction.showModal(betModal(interaction.customId, `Bet on ${emoji} ${name}`));
    } else if (interaction.isModalSubmit?.() && interaction.customId.startsWith('race:')) {
      const bet = await readBetModal(interaction);
      if (bet !== null) await join(interaction, interaction.customId.split(':')[1], bet, { mayStart: false });
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === raceCommand.name) {
      console.log('Received /race.');
      await join(interaction, interaction.options.getString('racer'), interaction.options.getInteger('bet'), { mayStart: true });
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a race interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
