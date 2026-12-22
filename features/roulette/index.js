import { randomInt as cryptoRandomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { COLORS, addBetOption, decideWin, resultColor, resultText, takeBet } from '../fur-points/bets.js';
import { BETS, COLOR_EMOJI, POCKETS, color, numberBet, spinWheel } from './wheel.js';

export const rouletteCommand = addBetOption(new SlashCommandBuilder()
  .setName('roulette')
  .setDescription('Bet Fur Points on the roulette wheel'))
  .addStringOption(option => option.setName('on').setDescription('What to bet on (or pick a number instead)')
    .addChoices(...Object.entries(BETS).map(([value, bet]) => ({ name: `${bet.label}, pays ×${bet.payout}`, value }))))
  .addIntegerOption(option => option.setName('number').setDescription('A single number from 0 to 36, pays ×36')
    .setMinValue(0).setMaxValue(POCKETS - 1));

export function createRouletteFeature(client, { furPoints, randomInt = cryptoRandomInt, spinMs = 2_000 } = {}) {
  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Roulette command registration');
    await channel.guild.commands.create(rouletteCommand.toJSON());
  }

  function embed(text, embedColor, bet, choice) {
    return new EmbedBuilder()
      .setColor(embedColor)
      .setTitle('🎡 Roulette')
      .setDescription(text)
      .setFooter({ text: `Bet: ${bet} on ${choice.label}, pays ×${choice.payout}` });
  }

  async function play(interaction) {
    const on = interaction.options.getString('on');
    const number = interaction.options.getInteger('number');
    if ((on === null) === (number === null)) {
      await interaction.reply({
        content: 'Pick one thing to bet on: either `on` (like red or even) or a single `number` from 0 to 36.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const choice = on === null ? numberBet(number) : BETS[on];
    const bet = await takeBet(interaction, furPoints);
    if (bet === null) return;
    // Settled before anything is shown, so a failed reply can't leave the bet hanging.
    const win = decideWin(furPoints.winChance(interaction.user.id), randomInt);
    const landed = spinWheel(choice, win, randomInt);
    const payout = choice.wins(landed) ? bet * choice.payout : 0;
    const balance = furPoints.settle(interaction.user.id, bet, payout, 'roulette');

    await interaction.reply({ embeds: [embed('The wheel is spinning...', COLORS.playing, bet, choice)] });
    await sleep(spinMs);
    const pocket = `# ${COLOR_EMOJI[color(landed)]} ${landed}`;
    await interaction.editReply({
      embeds: [embed(`${pocket}\n${resultText(bet, payout, balance)}`, resultColor(bet, payout), bet, choice)],
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== rouletteCommand.name) return;
    console.log('Received /roulette.');
    void play(interaction).catch(error => console.error('Failed to handle /roulette:', error));
  }

  return { initialize: registerCommands, handleInteraction, play };
}
