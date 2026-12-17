import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS, E621_CHANNEL_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';

const API_URL = 'https://e621.net/posts.json';
// e621 rejects requests without a descriptive User-Agent.
const USER_AGENT = 'macinka-bot/1.0 (Discord bot; https://github.com/VeightTheAvali/macinka-bot)';
// e621 allows about one request per second.
const MIN_REQUEST_GAP_MS = 1_000;
const PAGE_SIZE = 20;
// e621 caps a search at 40 tags; leave room for the blacklist and rating.
const MAX_USER_TAGS = 10;
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
// Always excluded, whatever the channel or the extra blacklist says.
export const HARD_BLACKLIST = ['young', 'cub', 'loli', 'shota', 'child', 'toddler', 'baby'];
// Extra tags to hide, comma or space separated, e.g. E621_BLACKLIST=gore,scat
const EXTRA_BLACKLIST = (process.env.E621_BLACKLIST || '').split(/[\s,]+/).map(tag => tag.trim().toLowerCase()).filter(Boolean);

export const e621Command = new SlashCommandBuilder()
  .setName('e621')
  .setDescription('Post a random e621 image (only in the e621 channels)')
  .addStringOption(option => option
    .setName('tags')
    .setDescription('Space-separated tags, e.g. wolf solo')
    .setMaxLength(200));

// Builds the search: user tags (rating tags are dropped outside NSFW channels),
// the blacklist as negated tags, and random order.
export function buildTags(input, { nsfw, blacklist = EXTRA_BLACKLIST } = {}) {
  const userTags = String(input || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .filter(tag => !tag.startsWith('order:'))
    .filter(tag => nsfw || !/^-?rating:/.test(tag))
    .slice(0, MAX_USER_TAGS);
  const blocked = [...new Set([...HARD_BLACKLIST, ...blacklist])];
  const tags = [...userTags, ...blocked.map(tag => `-${tag}`), 'order:random'];
  if (!nsfw) tags.push('rating:s');
  return tags.join(' ');
}

function allPostTags(post) {
  return Object.values(post.tags ?? {}).flat().map(tag => String(tag).toLowerCase());
}

// Picks the first post that has a file, is safe when it must be, and has no blocked tag.
export function pickPost(posts, { nsfw, blacklist = EXTRA_BLACKLIST } = {}) {
  const blocked = new Set([...HARD_BLACKLIST, ...blacklist]);
  return posts.find(post => post?.file?.url
    && (nsfw || post.rating === 's')
    && !allPostTags(post).some(tag => blocked.has(tag))) ?? null;
}

const RATING = { s: 'Safe', q: 'Questionable', e: 'Explicit' };

export function buildPostEmbed(post, requestedTags) {
  const url = `https://e621.net/posts/${post.id}`;
  const artists = (post.tags?.artist ?? []).filter(tag => !['conditional_dnp', 'sound_warning', 'unknown_artist'].includes(tag));
  const embed = new EmbedBuilder()
    .setColor(0x00549E)
    .setTitle(`e621 post #${post.id}`)
    .setURL(url)
    .setFooter({ text: `${RATING[post.rating] ?? post.rating} · score ${post.score?.total ?? 0} · ❤ ${post.fav_count ?? 0}${requestedTags ? ` · ${requestedTags}` : ''}`.slice(0, 2048) });
  if (artists.length) embed.addFields({ name: 'Artist', value: artists.slice(0, 5).join(', ') });
  const ext = String(post.file.ext || '').toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) {
    embed.setImage(post.file.url);
  } else {
    // Videos and flash can't go in an embed image; the sample is a still preview.
    if (post.sample?.url) embed.setImage(post.sample.url);
    embed.setDescription(`This post is a **${ext || 'file'}**. [Open it on e621](${url}).`);
  }
  return embed;
}

export function isAllowedChannel(channel, allowedIds = E621_CHANNEL_IDS) {
  if (!channel) return false;
  return allowedIds.includes(channel.id) || allowedIds.includes(channel.parentId);
}

export function createE621Feature(client, { allowedChannelIds = E621_CHANNEL_IDS, fetch: fetchImpl = globalThis.fetch, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  let nextRequestAt = 0;
  let queue = Promise.resolve();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'e621 command registration');
    await channel.guild.commands.create(e621Command.toJSON());
  }

  // Requests go out one at a time, at least a second apart.
  function search(tags) {
    const run = queue.then(async () => {
      const wait = nextRequestAt - now();
      if (wait > 0) await sleep(wait);
      nextRequestAt = now() + MIN_REQUEST_GAP_MS;
      const url = `${API_URL}?${new URLSearchParams({ tags, limit: String(PAGE_SIZE) })}`;
      const response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
      if (!response.ok) throw new Error(`e621 answered ${response.status}`);
      const body = await response.json();
      return Array.isArray(body?.posts) ? body.posts : [];
    });
    queue = run.catch(() => {});
    return run;
  }

  async function findPost(input, nsfw) {
    const posts = await search(buildTags(input, { nsfw }));
    return pickPost(posts, { nsfw });
  }

  async function handleCommand(interaction) {
    const input = interaction.options.getString('tags') ?? '';
    // Threads inherit the NSFW flag from their parent channel.
    const channel = interaction.channel;
    if (!isAllowedChannel(channel, allowedChannelIds)) {
      await interaction.reply({
        content: `/e621 only works in ${allowedChannelIds.map(id => `<#${id}>`).join(', ')}.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }
    const nsfw = Boolean(channel?.nsfw ?? channel?.parent?.nsfw);
    await interaction.deferReply();
    try {
      const post = await findPost(input, nsfw);
      if (!post) {
        await interaction.editReply(`Nothing found for \`${input || 'random'}\`${nsfw ? '' : ' (only safe posts outside NSFW channels)'}.`);
        return;
      }
      await interaction.editReply({ embeds: [buildPostEmbed(post, input.trim())] });
    } catch (error) {
      console.error('Failed to fetch from e621:', error);
      await interaction.editReply('e621 did not answer. Try again in a moment.');
    }
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== e621Command.name) return;
    console.log('Received /e621.');
    void handleCommand(interaction).catch(error => {
      console.error('Failed to reply to /e621:', error);
    });
  }

  return { initialize: registerCommands, handleInteraction, findPost };
}
