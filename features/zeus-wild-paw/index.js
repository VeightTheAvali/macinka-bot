import { randomInt as cryptoRandomInt } from 'node:crypto';
import { setTimeout as defaultSleep } from 'node:timers/promises';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import {
  COLORS, addBetOption, points, resultColor, resultText, takeBet, times,
} from '../fur-points/bets.js';
import {
  BONUS_ORBS, SYMBOLS, WRATH_CYCLE, fairPayout, payTableFields, playBaseSpin, playFreeSpins, renderGrid,
} from './machine.js';

const STATE_PATH = fileURLToPath(new URL('../../.zeus-wild-paw.json', import.meta.url));
const TITLE = '⚡ Zeus Wild Paw';
const AGAIN = 'zeuswildpaw:again';
const ORB = 'zeuswildpaw:orb';
const PAYTABLE = 'zeuswildpaw:paytable';
const FREE_STEP_MS = 1_100;
const MAX_SHOWN_FREE_SPINS = 20;

export const zeusWildPawCommand = addBetOption(new SlashCommandBuilder()
  .setName('zeuswildpaw')
  .setDescription('5×4 40-line slot with Wrath of Zeus lightning frames and Free Spins'));

function spinButtons(userId, bet) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${AGAIN}:${userId}:${bet}`)
      .setLabel('Spin again')
      .setEmoji('⚡')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(PAYTABLE)
      .setLabel('Paytable')
      .setStyle(ButtonStyle.Secondary),
  )];
}

function orbButtons(userId) {
  return [new ActionRowBuilder().addComponents(
    ...Object.values(BONUS_ORBS).map(orb => new ButtonBuilder()
      .setCustomId(`${ORB}:${userId}:${orb.id}`)
      .setLabel(orb.label)
      .setEmoji('⚡')
      .setStyle(ButtonStyle.Primary)),
  )];
}

function summarizeHits(wins) {
  if (!wins.length) return null;
  const best = wins.reduce((top, hit) => (hit.pay > top.pay ? hit : top), wins[0]);
  const sym = SYMBOLS[best.symbol];
  return `${wins.length} winning line${wins.length === 1 ? '' : 's'} (best: ${best.count}× ${sym.emoji} ${sym.name})`;
}

export async function createZeusWildPawFeature(client, {
  furPoints,
  statePath = STATE_PATH,
  randomInt = cryptoRandomInt,
  sleep = defaultSleep,
  stepMs = FREE_STEP_MS,
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    wrath: saved.wrath && typeof saved.wrath === 'object' ? saved.wrath : {},
    pendingBonus: saved.pendingBonus && typeof saved.pendingBonus === 'object' ? saved.pendingBonus : {},
  };
  let writeQueue = Promise.resolve();
  // Members currently watching a free-spins sequence.
  const running = new Set();

  function save() {
    const snapshot = structuredClone(state);
    const run = writeQueue.then(() => writeJsonState(statePath, snapshot));
    writeQueue = run.catch(() => {});
    return run;
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Zeus Wild Paw command registration');
    await channel.guild.commands.create(zeusWildPawCommand.toJSON());
  }

  function getWrath(userId, bet) {
    const entry = state.wrath[userId]?.[String(bet)];
    if (!entry || typeof entry !== 'object') return { spinCount: 0, frames: [] };
    return {
      spinCount: Number.isInteger(entry.spinCount) ? entry.spinCount : 0,
      frames: Array.isArray(entry.frames) ? entry.frames : [],
    };
  }

  function setWrath(userId, bet, spinCount, frames) {
    state.wrath[userId] ??= {};
    if (spinCount === 0 && frames.length === 0) {
      delete state.wrath[userId][String(bet)];
    } else {
      state.wrath[userId][String(bet)] = { spinCount, frames };
    }
  }

  const tell = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  function buildBaseEmbed({ bet, result, payout, balance }) {
    const highlighted = result.triggeredWrath ? result.wrathWilds : result.framesAfter;
    const lines = [renderGrid(result.grid, highlighted), ''];

    if (result.triggeredWrath) {
      lines.push(result.wrathWilds.length
        ? `⚡ **WRATH OF ZEUS! (10/${WRATH_CYCLE})** — **${result.wrathWilds.length}** lightning frame${result.wrathWilds.length === 1 ? '' : 's'} turned into 🐾 Wild Paws!`
        : `⚡ **WRATH OF ZEUS! (10/${WRATH_CYCLE})** — No lightning frames were locked this cycle.`);
    } else {
      const addedNote = result.newFrames.length ? ` (+${result.newFrames.length} new!)` : '';
      lines.push(`⚡ **Wrath of Zeus:** Spin **${result.spinNumber}/${WRATH_CYCLE}** · **${result.framesAfter.length}** frame${result.framesAfter.length === 1 ? '' : 's'} locked${addedNote}`);
    }

    const hitLine = summarizeHits(result.wins);
    if (hitLine) lines.push(`🎯 ${hitLine}`);
    if (result.capped) lines.push('🏆 **MAX WIN (1,000×) reached!**');
    if (result.total > 0) lines.push(`Paid **${times(result.total)}** your bet: ${points(payout)}.`);
    lines.push(resultText(bet, payout, balance));

    if (result.triggeredBonus) {
      lines.push('', '🏛️ **3× BONUS! Free Spins triggered!** Pick a Lightning Orb below:');
    }

    const color = result.triggeredBonus ? COLORS.win : resultColor(bet, payout);
    return new EmbedBuilder()
      .setTitle(TITLE)
      .setColor(color)
      .setDescription(lines.join('\n'))
      .setFooter({ text: `Bet: ${bet} · 40 paylines · Frames saved per bet size` });
  }

  async function handleBaseSpin(interaction, bet) {
    const userId = interaction.user.id;
    if (running.has(userId)) {
      await tell(interaction, 'Your Free Spins round is still playing.');
      return;
    }
    const pending = state.pendingBonus[userId];
    if (pending) {
      await interaction.reply({
        content: `🏛️ You still have an unclaimed **Zeus Wild Paw** Free Spins bonus (bet: **${pending.bet}**)! Pick a Lightning Orb first:`,
        components: orbButtons(userId),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const staked = await takeBet(interaction, furPoints, bet);
    if (staked === null) return;

    const currentWrath = getWrath(userId, staked);
    const result = playBaseSpin({
      spinCount: currentWrath.spinCount,
      frames: currentWrath.frames,
      randomInt,
    });
    const payout = fairPayout(staked, result.total, randomInt);
    const balance = furPoints.settle(userId, staked, payout, 'zeuswildpaw');

    setWrath(userId, staked, result.nextSpinCount, result.framesAfter);
    if (result.triggeredBonus) {
      state.pendingBonus[userId] = { bet: staked };
    }
    await save();

    const embed = buildBaseEmbed({ bet: staked, result, payout, balance });
    const components = result.triggeredBonus ? orbButtons(userId) : spinButtons(userId, staked);
    await interaction.reply({ embeds: [embed], components });
  }

  async function handleOrbChoice(interaction, ownerId, orbId) {
    if (interaction.user.id !== ownerId) {
      await tell(interaction, 'Only the player who triggered this bonus can pick a Lightning Orb.');
      return;
    }
    const pending = state.pendingBonus[ownerId];
    if (!pending) {
      await tell(interaction, 'This Free Spins bonus has already been played.');
      return;
    }
    if (running.has(ownerId)) {
      await tell(interaction, 'Your Free Spins round is already playing.');
      return;
    }

    running.add(ownerId);
    try {
      const bet = pending.bet;
      delete state.pendingBonus[ownerId];
      await save();

      const bonus = playFreeSpins({ orbId, randomInt });
      const payout = fairPayout(bet, bonus.total, randomInt);
      // Free spins have 0 stake; settle credits the full bonus payout immediately.
      const balance = furPoints.settle(ownerId, 0, payout, 'zeuswildpaw');

      await interaction.deferUpdate();

      const totalSpins = bonus.spins.length;
      const shownCount = Math.min(totalSpins, MAX_SHOWN_FREE_SPINS);
      for (let i = 0; i < shownCount; i += 1) {
        const spin = bonus.spins[i];
        const lines = [
          renderGrid(spin.grid, spin.struck),
          '',
          `⚡ **Free Spin ${spin.number}/${totalSpins}** (${bonus.orb.label})`,
          `Lightning struck **${spin.struck.length}** 🐾 Wilds!`,
        ];
        if (spin.retriggered) lines.push(`🏛️ **RETRIGGER! +${bonus.orb.spins} Free Spins!**`);
        const hitLine = summarizeHits(spin.wins);
        if (hitLine) lines.push(`🎯 ${hitLine} (+${times(spin.win)})`);
        lines.push(`Bonus total so far: **${times(spin.runningTotal)}**`);

        const stepEmbed = new EmbedBuilder()
          .setTitle(`${TITLE} — Free Spins`)
          .setColor(COLORS.playing)
          .setDescription(lines.join('\n'))
          .setFooter({ text: `Bet: ${bet} · Free Spins` });
        await interaction.editReply({ embeds: [stepEmbed], components: [] });
        if (i + 1 < shownCount && stepMs > 0) await sleep(stepMs);
      }

      const lastSpin = bonus.spins.at(-1);
      const summaryLines = [
        renderGrid(lastSpin.grid, lastSpin.struck),
        '',
        `⚡ **Free Spins Complete!** (${bonus.orb.label})`,
        `**${totalSpins}** free spins played${bonus.retriggers ? ` (${bonus.retriggers} retrigger${bonus.retriggers === 1 ? '' : 's'}!)` : ''}`,
      ];
      if (totalSpins > shownCount) {
        summaryLines.push(`*(Skipped showing the last ${totalSpins - shownCount} spins to keep things snappy.)*`);
      }
      if (bonus.capped) summaryLines.push('🏆 **MAX WIN (1,000×) reached!**');
      summaryLines.push(
        `Total bonus win: **${times(bonus.total)}** your bet — ${points(payout)}!`,
        `Balance: **${balance}** 🐾`,
      );

      const finalEmbed = new EmbedBuilder()
        .setTitle(`${TITLE} — Free Spins Summary`)
        .setColor(payout > 0 ? COLORS.win : COLORS.push)
        .setDescription(summaryLines.join('\n'))
        .setFooter({ text: `Bet: ${bet} · 40 paylines · Wrath of Zeus resumes on next base spin` });

      await interaction.editReply({ embeds: [finalEmbed], components: spinButtons(ownerId, bet) });
    } finally {
      running.delete(ownerId);
    }
  }

  async function handleButton(interaction) {
    const id = interaction.customId;
    if (id === PAYTABLE) {
      await interaction.reply({
        embeds: [new EmbedBuilder().setTitle(`${TITLE} — Paytable`).setColor(COLORS.playing).addFields(...payTableFields())],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (id.startsWith(`${AGAIN}:`)) {
      const [, , ownerId, betText] = id.split(':');
      if (interaction.user.id !== ownerId) {
        await tell(interaction, 'Use `/zeuswildpaw` to start your own spin.');
        return;
      }
      const bet = Number(betText);
      if (!Number.isSafeInteger(bet) || bet < 1) return;
      await handleBaseSpin(interaction, bet);
      return;
    }
    if (id.startsWith(`${ORB}:`)) {
      const [, , ownerId, orbId] = id.split(':');
      if (!BONUS_ORBS[orbId]) return;
      await handleOrbChoice(interaction, ownerId, orbId);
    }
  }

  function handleInteraction(interaction) {
    if (interaction.isChatInputCommand?.() && interaction.commandName === zeusWildPawCommand.name) {
      console.log('Received /zeuswildpaw.');
      return handleBaseSpin(interaction, interaction.options.getInteger('bet')).catch(error => {
        console.error('Failed to handle /zeuswildpaw:', error);
      });
    }
    if (interaction.isButton?.() && interaction.customId?.startsWith('zeuswildpaw:')) {
      return handleButton(interaction).catch(error => {
        console.error('Failed to handle Zeus Wild Paw button:', error);
      });
    }
  }

  function flush() {
    return writeQueue;
  }

  return { initialize: registerCommands, handleInteraction, flush };
}
