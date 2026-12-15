import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { isFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { applyCount, emptyCountingState, fillRoast, parseCount } from './game.js';

const STATE_PATH = fileURLToPath(new URL('../../.counting-state.json', import.meta.url));
const ROASTS_PATH = fileURLToPath(new URL('./roasts.json', import.meta.url));
const DOUBLE_ROASTS_PATH = fileURLToPath(new URL('./roasts-double.json', import.meta.url));
export const COUNTING_CHANNEL_NAME = /^(counting|po[cč][ií]t[aá]n[ií])$/i;

export const countingCommand = new SlashCommandBuilder()
  .setName('counting')
  .setDescription('Show the counting channel score, record and biggest streak breakers');

// Roasts are read each time so edits to the JSON apply without a restart.
function loadRoasts(path) {
  try {
    const roasts = JSON.parse(readFileSync(path, 'utf8'));
    if (Array.isArray(roasts) && roasts.length) return roasts;
  } catch (error) {
    console.error(`Failed to read roasts from ${path}:`, error.message);
  }
  return ['{user} ruined it at {streak}. Back to 1.'];
}

function milestoneEmoji(number) {
  if (number % 1000 === 0) return '🎉';
  if (number % 100 === 0) return '💯';
  if (number === 69) return '😏';
  if (number === 420) return '🌿';
  return '✅';
}

export async function createCountingFeature(client, {
  statePath = STATE_PATH,
  channelId = CHANNELS.counting,
  random = Math.random,
} = {}) {
  const saved = await readJsonState(statePath);
  const state = { ...emptyCountingState(), ...(saved && typeof saved === 'object' ? saved : {}) };
  let queue = Promise.resolve();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Counting command registration');
    await channel.guild.commands.create(countingCommand.toJSON());
  }

  async function handleCount(message) {
    const number = parseCount(message.content);
    if (number === null) return;
    const previous = state.current;
    const result = applyCount(state, message.author.id, number);
    await writeJsonState(statePath, state);

    if (result.ok) {
      await message.react(result.record && result.streak > 1 && result.streak % 10 === 0 ? '🏆' : milestoneEmoji(number));
      return;
    }

    await message.react('❌');
    if (result.streak === 0) {
      await message.reply({ content: 'We start at **1**.', allowedMentions: { parse: [] } });
      return;
    }
    const roasts = loadRoasts(result.reason === 'double' ? DOUBLE_ROASTS_PATH : ROASTS_PATH);
    const roast = fillRoast(roasts[Math.floor(random() * roasts.length)], {
      userId: message.author.id,
      next: previous + 1,
      streak: result.streak,
    });
    await message.reply({
      content: `${roast}\nRecord: **${state.highScore}**`,
      allowedMentions: { users: [message.author.id] },
    });
  }

  function handleMessageCreate(message) {
    if (!message.guild || message.author?.bot || !isFeatureChannel(message.channel, channelId, COUNTING_CHANNEL_NAME)) return;
    queue = queue.then(() => handleCount(message)).catch(error => {
      console.error('Counting failed to handle a message:', error);
    });
    return queue;
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== countingCommand.name) return;
    console.log('Received /counting.');
    const ruiners = Object.entries(state.ruined).sort(([, a], [, b]) => b - a).slice(0, 5);
    const counters = Object.entries(state.counted).sort(([, a], [, b]) => b - a).slice(0, 5);
    const embed = new EmbedBuilder()
      .setColor(0x2ECC71)
      .setTitle('🔢 Counting')
      .addFields(
        { name: 'Current', value: `${state.current} (next: **${state.current + 1}**)`, inline: true },
        { name: 'Record', value: String(state.highScore), inline: true },
        { name: 'Top counters', value: counters.map(([id, n]) => `<@${id}> — ${n}`).join('\n') || '-' },
        { name: 'Hall of shame', value: ruiners.map(([id, n]) => `<@${id}> — ruined ${n}×`).join('\n') || '-' },
      );
    await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(error => {
      console.error('Failed to reply to /counting:', error);
    });
  }

  return { initialize: registerCommands, handleMessageCreate, handleInteraction: i => void handleInteraction(i) };
}
