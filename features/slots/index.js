import { randomInt as cryptoRandomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { COLORS, addBetOption, decideWin, resultColor, resultText, takeBet } from '../fur-points/bets.js';
import { multiplier, payTable, spinFor } from './machine.js';

export const slotsCommand = addBetOption(new SlashCommandBuilder()
  .setName('slots')
  .setDescription('Spin the slot machine for Fur Points'));

export function createSlotsFeature(client, { furPoints, randomInt = cryptoRandomInt, spinMs = 1_500 } = {}) {
  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Slots command registration');
    await channel.guild.commands.create(slotsCommand.toJSON());
  }

  function embed(reels, text, color, bet) {
    return new EmbedBuilder()
      .setColor(color)
      .setTitle('🎰 Slots')
      .setDescription(`# ${reels.join(' ')}\n${text}`)
      .addFields({ name: 'Payouts', value: payTable() })
      .setFooter({ text: `Bet: ${bet}` });
  }

  async function play(interaction) {
    const bet = await takeBet(interaction, furPoints);
    if (bet === null) return;
    // Settled before anything is shown, so a failed reply can't leave the bet hanging.
    const win = decideWin(furPoints.winChance(interaction.user.id), randomInt);
    const reels = spinFor(win, randomInt);
    const payout = bet * multiplier(reels);
    const balance = furPoints.settle(interaction.user.id, bet, payout);

    await interaction.reply({ embeds: [embed(['❔', '❔', '❔'], 'Spinning...', COLORS.playing, bet)] });
    await sleep(spinMs);
    const jackpot = reels.every(reel => reel === '🐾') ? '**JACKPOT!** ' : '';
    await interaction.editReply({
      embeds: [embed(reels, jackpot + resultText(bet, payout, balance), resultColor(bet, payout), bet)],
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== slotsCommand.name) return;
    console.log('Received /slots.');
    void play(interaction).catch(error => console.error('Failed to handle /slots:', error));
  }

  return { initialize: registerCommands, handleInteraction, play };
}
