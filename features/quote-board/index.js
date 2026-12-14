import { EmbedBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, QUOTE_EXCLUDED_CATEGORY_ID, QUOTE_STAR_COUNT } from '../../lib/config.js';
import { findFeatureChannel, isFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.quote-board.json', import.meta.url));
export const FIRE = '🔥';
export const QUOTES_CHANNEL_NAME = /^(citaty|citáty|quotes?)$/i;
const COLOR = 0xFFAC33;
const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp)(?:[?#][^\s]*)?(?=$|[\s),.!?])/i;

export function quoteContent(fireCount, channelId) {
  return `${FIRE} **${fireCount}** <#${channelId}>`;
}

function isExcludedCategory(channel) {
  return channel?.parentId === QUOTE_EXCLUDED_CATEGORY_ID
    || channel?.parent?.parentId === QUOTE_EXCLUDED_CATEGORY_ID;
}

function hasImage(message) {
  const attachments = [...(message.attachments?.values?.() ?? [])];
  return attachments.some(file => (
    file.contentType?.startsWith('image/')
    || IMAGE_EXTENSION.test(file.name ?? '')
  )) || message.embeds?.some(embed => (
    embed.type === 'image'
    || Boolean(embed.image?.url)
    || Boolean(embed.thumbnail?.url)
  )) || IMAGE_URL.test(message.content ?? '');
}

export function buildQuoteEmbed(message) {
  const author = message.member?.displayName ?? message.author.globalName ?? message.author.username;
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setAuthor({ name: author, iconURL: message.author.displayAvatarURL?.() })
    .addFields({ name: 'Source', value: `[Jump to message](${message.url})` })
    .setTimestamp(message.createdAt ?? new Date());
  const text = message.content?.trim();
  if (text) embed.setDescription(text.length > 4000 ? `${text.slice(0, 3997)}...` : text);

  const attachments = [...(message.attachments?.values?.() ?? [])];
  const image = attachments.find(file => file.contentType?.startsWith('image/') || IMAGE_EXTENSION.test(file.name ?? ''));
  if (image) embed.setImage(image.url);
  const others = attachments.filter(file => file !== image);
  if (others.length) {
    embed.addFields({ name: 'Attachments', value: others.slice(0, 5).map(file => `[${file.name}](${file.url})`).join('\n') });
  }
  if (!text && !image && !others.length && message.embeds?.[0]?.description) {
    embed.setDescription(message.embeds[0].description.slice(0, 4000));
  }
  return embed;
}

export function createQuoteBoardFeature(client, {
  statePath = STATE_PATH,
  quotesChannelId = CHANNELS.quotes,
  threshold = QUOTE_STAR_COUNT,
} = {}) {
  const saved = readJsonState(statePath);
  const state = { posted: saved?.posted && typeof saved.posted === 'object' ? saved.posted : {} };
  let queue = Promise.resolve();

  function isQuotesChannel(channel) {
    return isFeatureChannel(channel, quotesChannelId, QUOTES_CHANNEL_NAME);
  }

  async function countFires(reaction, authorId) {
    const users = await reaction.users.fetch();
    return [...users.values()].filter(user => !user.bot && user.id !== authorId).length;
  }

  async function update(reaction) {
    if (reaction.partial) reaction = await reaction.fetch();
    if (reaction.emoji?.name !== FIRE) return;
    let { message } = reaction;
    if (message.partial) message = await message.fetch();
    if (
      !message.guild
      || isQuotesChannel(message.channel)
      || isExcludedCategory(message.channel)
      || hasImage(message)
    ) return;

    const fireCount = await countFires(reaction, message.author.id);
    const postedId = state.posted[message.id];
    const quotesChannel = await findFeatureChannel(message.guild, quotesChannelId, QUOTES_CHANNEL_NAME);
    if (!quotesChannel) {
      console.error('Quote board: no channel named citaty and no CHANNELS.quotes configured.');
      return;
    }

    if (postedId) {
      const posted = await quotesChannel.messages.fetch(postedId).catch(() => null);
      if (posted) {
        await posted.edit({ content: quoteContent(fireCount, message.channelId), allowedMentions: { parse: [] } });
        return;
      }
      // The quote was deleted from the board; a new star can post it again.
      delete state.posted[message.id];
      writeJsonState(statePath, state);
    }
    if (fireCount < threshold) return;

    const posted = await quotesChannel.send({
      content: quoteContent(fireCount, message.channelId),
      embeds: [buildQuoteEmbed(message)],
      allowedMentions: { parse: [] },
    });
    state.posted[message.id] = posted.id;
    writeJsonState(statePath, state);
    console.log(`Quote board: saved message ${message.id} to #${quotesChannel.name}.`);
  }

  // Reactions are handled one at a time so two quick stars can't post the same quote twice.
  function handleReaction(reaction) {
    queue = queue.then(() => update(reaction)).catch(error => {
      console.error('Quote board failed to handle a reaction:', error);
    });
    return queue;
  }

  return { handleReactionAdd: handleReaction, handleReactionRemove: handleReaction };
}
