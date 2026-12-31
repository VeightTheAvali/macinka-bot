import { randomInt as cryptoRandomInt } from 'node:crypto';
import { setTimeout as defaultSleep } from 'node:timers/promises';
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { CHANNELS, FUR_POINTS_MAX_BET } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  COLORS, addBetOption, points, resultColor, resultText, takeBet, times,
} from '../fur-points/bets.js';
import { ANTE_STEP, FREE_SPINS, costOf, fairPayout, playRound } from './machine.js';
import { renderSpin } from './render.js';
import { PAYTABLE_FIELDS, gridText } from './text.js';

const MODES = {
  normal: 'normal',
  ante: 'ante (+25%, double the chance of free spins)',
  buy: 'buy free spins (100× the bet)',
};
const TITLE = '⚡ Pawlympus';
const AGAIN = 'pawlympus:again';
const PAYTABLE = 'pawlympus:paytable';
// Many extra free spins would take too long to watch, so the rest is skipped after this many spins.
export const MAX_SHOWN_SPINS = 40;
// Discord lets a message be edited for 15 minutes after the command. This leaves time for the last spin.
const MAX_SHOW_MS = 12 * 60_000;
const BONUS_INTRO_MS = 2_500;
// How long each emoji grid stays when there is no picture.
const TEXT_STEP_MS = 1_500;

export const pawlympusCommand = addBetOption(new SlashCommandBuilder()
  .setName('pawlympus')
  .setDescription('Tumbling slot of the thunder wolf: 8 matching symbols anywhere pay Fur Points'))
  .addStringOption(option => option.setName('mode').setDescription('How to play (default: normal)')
    .addChoices(...Object.entries(MODES).map(([value, name]) => ({ name, value }))));

// Discord keeps the old files on an edit unless `attachments` is there. discord.js adds
// the new files to that array, so every message needs a new one.
function message(embed, { file, components = [] } = {}) {
  if (file) embed.setImage(`attachment://${file.name}`);
  return { embeds: [embed], files: file ? [file] : [], attachments: [], components };
}

export function createPawlympusFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  render = renderSpin,
  play = playRound,
  sleep = defaultSleep,
  now = () => Date.now(),
} = {}) {
  // Members with a round on screen.
  const running = new Set();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Pawlympus command registration');
    await channel.guild.commands.create(pawlympusCommand.toJSON());
  }

  const tell = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  // Never rejects, because a picture is made while the spin before it is still playing.
  async function draw(spin, bet, needPng = true) {
    try {
      return await render({ spin, bet, needPng });
    } catch (error) {
      console.error('Failed to draw a Pawlympus spin:', error);
      return null;
    }
  }

  function buttons({ userId, bet, mode }) {
    return [new ActionRowBuilder().addComponents(
      // Everything needed to play again is in the ID, so the button still works after a restart.
      new ButtonBuilder().setCustomId(`${AGAIN}:${userId}:${bet}:${mode}`).setLabel('Spin again').setEmoji('⚡').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(PAYTABLE).setLabel('Paytable').setStyle(ButtonStyle.Secondary),
    )];
  }

  function embed(game, text, color = COLORS.playing) {
    const extra = game.mode === 'normal' ? '' : ` · ${game.mode}, cost: ${game.cost}`;
    return new EmbedBuilder().setTitle(TITLE).setColor(color).setDescription(text).setFooter({ text: `Bet: ${game.bet}${extra}` });
  }

  // The text while a spin plays. It only knows the spins before it, so it can't spoil this one.
  function status(before) {
    if (!before) return 'Spinning...';
    const total = before.totalMultiplier ? ` · Total multiplier: **×${before.totalMultiplier}**` : '';
    return `Free spin **${before.number + 1}** of ${before.number + before.spinsLeft}${total}\nWon so far: **${times(before.runningTotal)}**`;
  }

  function summary({ round, cost, payout, balance }, skipped) {
    const lines = [];
    const free = round.spins.filter(spin => spin.free);
    if (skipped) lines.push(`That was a long one, so the last ${skipped === 1 ? 'spin was' : `${skipped} spins were`} skipped.`);
    if (free.length) {
      lines.push(
        `**${free.length}** free spins played`,
        `Total multiplier: **×${free.at(-1).totalMultiplier || 1}**`,
        `Best spin: **${times(Math.max(...free.map(spin => spin.win)))}**`,
      );
    }
    if (round.capped) lines.push('🏆 **You reached the biggest win possible!**');
    if (round.total) lines.push(`The round paid **${times(round.total)}** your bet: ${points(payout)}.`);
    lines.push(resultText(cost, payout, balance));
    return lines.join('\n');
  }

  async function show(interaction, game) {
    const { bet, round: { spins } } = game;
    const edit = (text, options) => interaction.editReply(message(embed(game, text, options?.color), options));
    // `text` on top of the last frame of a spin, so its GIF doesn't play again.
    const still = (text, spin, picture, options) => (picture
      ? edit(text, { ...options, file: new AttachmentBuilder(picture.png, { name: 'pawlympus.png' }) })
      : edit(`${gridText(spin.steps.at(-1).grid)}\n\n${text}`, options));
    const deadline = now() + MAX_SHOW_MS;

    const needsStill = spinIndex => spinIndex === spins.length - 1 || (!spins[spinIndex].free && spins.length > 1);
    let index = 0;
    let picture = await draw(spins[0], bet, needsStill(0));
    for (;;) {
      const spin = spins[index];
      const text = status(spins[index - 1]);
      let playing;
      if (picture) {
        await edit(text, { file: new AttachmentBuilder(picture.gif, { name: `pawlympus-${index}.gif` }) });
        playing = sleep(picture.durationMs);
      } else {
        if (spin.steps.length > 1) {
          await edit(`${gridText(spin.steps[0].grid)}\n\n${text}`);
          await sleep(TEXT_STEP_MS);
        }
        await edit(`${gridText(spin.steps.at(-1).grid)}\n\n${text}`);
        playing = sleep(TEXT_STEP_MS);
      }
      // After a skip only the very last spin is drawn, for the final picture.
      const skip = index + 1 >= MAX_SHOWN_SPINS || now() >= deadline;
      const next = skip ? spins.length - 1 : index + 1;
      const nextPicture = next > index && next < spins.length ? draw(spins[next], bet, needsStill(next)) : null;
      await playing;
      if (!spin.free && spins.length > 1) {
        await still(`# 🐺 ${FREE_SPINS} free spins!`, spin, picture);
        await sleep(BONUS_INTRO_MS);
      }
      if (nextPicture) picture = await nextPicture;
      if (!nextPicture || skip) break;
      index = next;
    }
    await still(summary(game, spins.length - 1 - index), spins.at(-1), picture, {
      color: resultColor(game.cost, game.payout),
      components: buttons(game),
    });
  }

  // `respond` answers the interaction before the first picture is ready, which can take longer than Discord waits.
  async function start(interaction, bet, mode, respond) {
    const userId = interaction.user.id;
    if (mode === 'ante' && bet % ANTE_STEP) {
      const lower = bet - bet % ANTE_STEP;
      const options = [lower, lower + ANTE_STEP].filter(option => option > 0 && option <= FUR_POINTS_MAX_BET);
      await tell(interaction, `The ante costs a quarter of your bet, so the bet has to be a multiple of ${ANTE_STEP}`
        + `${options.length ? `, for example **${options.join('** or **')}**` : ''}.`);
      return;
    }
    const cost = costOf(bet, mode);
    if (mode === 'buy' && cost > FUR_POINTS_MAX_BET) {
      const most = Math.floor(FUR_POINTS_MAX_BET / costOf(1, 'buy'));
      await tell(interaction, `Buying free spins costs 100 times your bet, here ${points(cost)}. A round can cost at most ${points(FUR_POINTS_MAX_BET)}, `
        + (most ? `so the highest bet for this mode is **${most}**.` : "so free spins can't be bought right now."));
      return;
    }
    if (running.has(userId)) {
      await tell(interaction, 'Your last Pawlympus round is still playing. Wait until it ends.');
      return;
    }
    running.add(userId);
    try {
      // Played before the points are held, so nothing can go wrong between holding and settling them.
      const round = play(mode, randomInt);
      const payout = fairPayout(bet, round.total, randomInt);
      if (await takeBet(interaction, furPoints, cost) === null) return;
      // Settled before anything is shown, so a failed reply can't leave the bet hanging.
      const balance = furPoints.settle(userId, cost, payout, 'pawlympus');
      const game = { userId, bet, mode, cost, round, payout, balance };
      try {
        await respond(game);
        await show(interaction, game);
      } catch (error) {
        console.error('Failed to show a Pawlympus round, but its points are settled:', error.message);
      }
    } finally {
      running.delete(userId);
    }
  }

  async function again(interaction) {
    const [userId, betText, mode, ...rest] = interaction.customId.slice(AGAIN.length + 1).split(':');
    if (userId !== interaction.user.id) {
      await tell(interaction, "This isn't your round. Start your own with /pawlympus.");
      return;
    }
    // The ID comes from outside, and the biggest bet may have changed since the button was sent.
    const bet = /^[1-9]\d*$/.test(betText) ? Number(betText) : 0;
    if (rest.length || !Object.hasOwn(MODES, mode) || bet < 1 || bet > FUR_POINTS_MAX_BET) {
      await tell(interaction, "This button doesn't work anymore. Start a new round with /pawlympus.");
      return;
    }
    // Takes the old result and its buttons away at once.
    await start(interaction, bet, mode, game => interaction.update(message(embed(game, 'Spinning...'))));
  }

  async function handle(interaction) {
    if (interaction.isButton?.()) {
      if (interaction.customId === PAYTABLE) {
        const paytable = new EmbedBuilder().setColor(COLORS.playing).setTitle(`${TITLE} paytable`).addFields(PAYTABLE_FIELDS);
        await interaction.reply({ embeds: [paytable], flags: MessageFlags.Ephemeral });
      } else if (interaction.customId.startsWith(`${AGAIN}:`)) {
        await again(interaction);
      }
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === pawlympusCommand.name) {
      console.log('Received /pawlympus.');
      await start(interaction, interaction.options.getInteger('bet'), interaction.options.getString('mode') ?? 'normal', () => interaction.deferReply());
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a Pawlympus interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
