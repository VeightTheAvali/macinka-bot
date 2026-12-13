import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';

const FORTUNES_PATH = fileURLToPath(new URL('./fortunes.json', import.meta.url));
// The same fortune won't come back until this many others were drawn (or the list is that short).
const RECENT_LIMIT = 30;

export const cookieCommand = new SlashCommandBuilder()
  .setName('cookie')
  .setDescription('Open a fortune cookie');

// Read on every use, so fortunes added to fortunes.json apply without a restart.
export function loadFortunes(path = FORTUNES_PATH) {
  const list = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(list)) throw new Error('fortunes.json must be a JSON array of strings.');
  return [...new Set(list.map(item => String(item).trim()).filter(Boolean))];
}

// Picks a fortune that isn't one of the recently drawn ones, when there is one left.
export function pickFortune(fortunes, recent, random = Math.random) {
  const fresh = fortunes.filter(fortune => !recent.includes(fortune));
  const pool = fresh.length ? fresh : fortunes;
  return pool[Math.floor(random() * pool.length)];
}

export function luckyNumbers(random = Math.random, count = 6, max = 49) {
  const numbers = new Set();
  while (numbers.size < count) numbers.add(1 + Math.floor(random() * max));
  return [...numbers].sort((a, b) => a - b);
}

export function createCookieFeature(client, { fortunesPath = FORTUNES_PATH, random = Math.random } = {}) {
  const recent = [];

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Cookie command registration');
    await channel.guild.commands.create(cookieCommand.toJSON());
  }

  function openCookie(user) {
    const fortunes = loadFortunes(fortunesPath);
    if (fortunes.length === 0) throw new Error('fortunes.json has no fortunes.');
    const fortune = pickFortune(fortunes, recent, random);
    recent.push(fortune);
    while (recent.length > Math.min(RECENT_LIMIT, fortunes.length - 1)) recent.shift();

    return new EmbedBuilder()
      .setColor(0xe8b04b)
      .setTitle('🥠 Fortune cookie')
      .setDescription(`*${fortune}*`)
      .addFields({ name: 'Lucky numbers', value: luckyNumbers(random).join(' · ') })
      .setFooter({ text: `Opened by ${user.displayName || user.username}` });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== cookieCommand.name) return;
    console.log('Received /cookie.');
    let reply;
    try {
      reply = { embeds: [openCookie(interaction.user)] };
    } catch (error) {
      console.error('Failed to open a fortune cookie:', error);
      reply = { content: 'The cookie crumbled. Try again in a moment.' };
    }
    void interaction.reply(reply).catch(error => {
      console.error('Failed to reply to /cookie:', error);
    });
  }

  return { initialize: registerCommands, handleInteraction, openCookie };
}
