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

const NOT_ARTISTS = new Set(['conditional_dnp', 'sound_warning', 'unknown_artist', 'anonymous_artist']);

// e621 answers in two shapes: the current one (a bare array of posts with `files`,
// `stats` and a flat tag list) and the older `{ posts: [...] }` with `file`, `score`
// and tags grouped by category. Both become
// { id, rating, url, ext, previewUrl, tags, artists, score, favs }.
export function normalizePost(raw) {
  if (!raw || raw.id === undefined) return null;
  if (raw.files) {
    const { files } = raw;
    return {
      id: raw.id,
      rating: raw.rating,
      url: files.original?.url ?? null,
      ext: String(files.meta?.ext ?? '').toLowerCase(),
      size: files.meta?.size ?? 0,
      // The sample is at most ~850px and a fraction of the original's size, so it loads fast in Discord.
      previewUrl: files.sample?.webp ?? files.sample?.jpg ?? files.preview?.webp ?? files.preview?.jpg ?? null,
      tags: (Array.isArray(raw.tags) ? raw.tags : Object.values(raw.tags ?? {}).flat()).map(tag => String(tag).toLowerCase()),
      artists: [],
      score: raw.stats?.score?.total ?? 0,
      favs: raw.stats?.fav_count ?? 0,
    };
  }
  return {
    id: raw.id,
    rating: raw.rating,
    url: raw.file?.url ?? null,
    ext: String(raw.file?.ext ?? '').toLowerCase(),
    size: raw.file?.size ?? 0,
    previewUrl: raw.sample?.url ?? null,
    tags: Object.values(raw.tags ?? {}).flat().map(tag => String(tag).toLowerCase()),
    artists: (raw.tags?.artist ?? []).filter(tag => !NOT_ARTISTS.has(tag)),
    score: raw.score?.total ?? 0,
    favs: raw.fav_count ?? 0,
  };
}

export function postsFromResponse(body) {
  const list = Array.isArray(body) ? body : Array.isArray(body?.posts) ? body.posts : null;
  // Anything else means e621 changed its format again: fail loudly instead of looking empty.
  if (!list) throw new Error(`Unexpected e621 response: ${JSON.stringify(body).slice(0, 200)}`);
  return list.map(normalizePost).filter(Boolean);
}

// Picks the first post that has a file, is safe when it must be, and has no blocked tag.
export function pickPost(posts, { nsfw, blacklist = EXTRA_BLACKLIST } = {}) {
  const blocked = new Set([...HARD_BLACKLIST, ...blacklist]);
  return posts.find(post => post?.url
    && (nsfw || post.rating === 's')
    && !post.tags.some(tag => blocked.has(tag))) ?? null;
}

const RATING = { s: 'Safe', q: 'Questionable', e: 'Explicit' };

export function buildPostEmbed(post, requestedTags) {
  const url = `https://e621.net/posts/${post.id}`;
  const embed = new EmbedBuilder()
    .setColor(0x00549E)
    .setTitle(`e621 post #${post.id}`)
    .setURL(url)
    .setFooter({ text: `${RATING[post.rating] ?? post.rating} · score ${post.score} · ❤ ${post.favs}${requestedTags ? ` · ${requestedTags}` : ''}`.slice(0, 2048) });
  if (post.artists.length) embed.addFields({ name: 'Artist', value: post.artists.slice(0, 5).join(', ') });
  if (IMAGE_EXTENSIONS.has(post.ext)) {
    // Show the small sample so the embed loads instantly; the title links to the full post.
    embed.setImage(post.previewUrl ?? post.url);
    if (post.previewUrl && post.previewUrl !== post.url) embed.setDescription(`[Full size](${post.url})`);
  } else {
    // Videos and flash can't go in an embed image; the sample is a still preview.
    if (post.previewUrl) embed.setImage(post.previewUrl);
    embed.setDescription(`This post is a **${post.ext || 'file'}**. [Open it on e621](${url}).`);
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
      return postsFromResponse(await response.json());
    });
    queue = run.catch(() => {});
    return run;
  }

  // Random order gives a different page each time, so a page where every post is
  // filtered out is retried once before giving up.
  async function findPost(input, nsfw) {
    const tags = buildTags(input, { nsfw });
    let found = 0;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const posts = await search(tags);
      found += posts.length;
      const post = pickPost(posts, { nsfw });
      console.log(`e621: "${tags}" returned ${posts.length} posts${post ? `, showing #${post.id}` : ', none usable'}.`);
      if (post) return post;
      if (!posts.length) break;
    }
    return found ? { filteredOut: true } : null;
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
      if (!post || post.filteredOut) {
        const why = post?.filteredOut ? ' that can be shown here' : '';
        await interaction.editReply(`Nothing found for \`${input || 'random'}\`${why}${nsfw ? '' : ' (only safe posts outside age-restricted channels)'}.`);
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
