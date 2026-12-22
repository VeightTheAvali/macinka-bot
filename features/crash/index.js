import { randomInt as cryptoRandomInt } from 'node:crypto';
import { ActionRowBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  COLORS, addBetOption, payoutFor, resultColor, resultText, takeBet, times,
} from '../fur-points/bets.js';
import { createLiveMessage } from '../fur-points/live.js';
import { createSessions } from '../fur-points/sessions.js';
import { MAX_MULTIPLIER, crashPoint, msUntil, multiplierAt } from './curve.js';

// Discord slows a bot down when it edits messages much faster than this.
const FRAME_MS = 1_500;

export const crashCommand = addBetOption(new SlashCommandBuilder()
  .setName('crash')
  .setDescription('A multiplier climbs. Cash out your Fur Points before it crashes'))
  .addNumberOption(option => option.setName('auto').setDescription('Cash out by itself at this multiplier, e.g. 2')
    .setMinValue(1.01).setMaxValue(MAX_MULTIPLIER / 100));

export function createCrashFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  frameMs = FRAME_MS,
  now = () => performance.now(),
} = {}) {
  // Rounds end by crashing within a minute, so the session timeout never gets to run.
  const sessions = createSessions('crash', { onTimeout: () => {} });

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Crash command registration');
    await channel.guild.commands.create(crashCommand.toJSON());
  }

  function view(game) {
    const { result } = game;
    const embed = new EmbedBuilder()
      .setTitle('🚀 Crash')
      .setFooter({ text: `Bet: ${game.stake}${game.auto ? ` · cashes out at ${times(game.auto)}` : ''}` });
    if (result) {
      const { payout, balance, at } = result;
      const headline = payout
        ? `# 💰 ${times(at)}\n<@${game.userId}> cashed out. It would have ${game.point === MAX_MULTIPLIER ? 'gone all the way' : `crashed at ${times(game.point)}`}.`
        : `# 💥 ${times(at)}\n<@${game.userId}> crashed.`;
      embed.setColor(resultColor(game.stake, payout)).setDescription(`${headline}\n${resultText(game.stake, payout, balance)}`);
      return { embeds: [embed], components: [] };
    }
    const at = game.startedAt === null ? 100 : multiplierAt(now() - game.startedAt);
    embed.setColor(COLORS.playing)
      .setDescription(`# 🚀 ${times(at)}\nCash out now for **${payoutFor(game.stake, at)}**.`);
    return {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(sessions.button(game, 'cashout', 'Cash out', ButtonStyle.Success))],
    };
  }

  // Ends the round at multiplier `at`. `payout` 0 means it crashed.
  function finish(game, at, payout) {
    if (game.result) return Promise.resolve();
    clearTimeout(game.endTimer);
    clearInterval(game.frameTimer);
    sessions.close(game);
    game.result = { at, payout, balance: furPoints.settle(game.userId, game.stake, payout, 'crash') };
    return game.live.finish(view(game));
  }

  const crash = game => finish(game, game.point, 0);
  const cashOut = (game, at) => finish(game, at, payoutFor(game.stake, at));

  async function start(interaction) {
    if (await sessions.isBusy(interaction)) return;
    const stake = await takeBet(interaction, furPoints);
    if (stake === null) return;
    const auto = interaction.options.getNumber('auto');
    const game = sessions.open(interaction, {
      stake,
      auto: auto === null ? null : Math.round(auto * 100),
      point: crashPoint(randomInt),
      startedAt: null, result: null,
      live: createLiveMessage(payload => interaction.editReply(payload)),
    });
    try {
      await interaction.reply(view(game));
    } catch (error) {
      sessions.close(game);
      furPoints.settle(game.userId, stake, stake);
      throw error;
    }
    game.startedAt = now();
    const target = game.auto ?? MAX_MULTIPLIER;
    game.endTimer = game.point >= target
      ? setTimeout(() => void cashOut(game, target), msUntil(target))
      : setTimeout(() => void crash(game), msUntil(game.point));
    game.frameTimer = setInterval(() => void game.live.frame(view(game)), frameMs);
  }

  async function press(interaction) {
    const pressed = await sessions.press(interaction);
    if (!pressed) return;
    const { game } = pressed;
    const at = game.startedAt === null ? 100 : multiplierAt(now() - game.startedAt);
    // The crash timer can run a moment late, so the multiplier decides and not the timer.
    const done = at >= game.point && game.point < MAX_MULTIPLIER ? crash(game) : cashOut(game, at);
    await Promise.all([interaction.deferUpdate(), done]);
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('crash:')) {
      await press(interaction);
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === crashCommand.name) {
      console.log('Received /crash.');
      await start(interaction);
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a crash interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
