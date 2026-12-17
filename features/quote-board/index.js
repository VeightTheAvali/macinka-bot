import { EmbedBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, QUOTE_EMOJIS, QUOTE_EXCLUDED_CATEGORY_ID, QUOTE_STAR_COUNT } from '../../lib/config.js';
import { findFeatureChannel, isFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.quote-board.json', import.meta.url));
export const FIRE = '🔥';
export const QUOTES_CHANNEL_NAME = /^(citaty|citáty|quotes?)$/i;
// Bot reaction left on the original message once it is on the board.
export const SAVED_MARK = '📌';
const MAX_DESCRIPTION = 4096;
const MAX_REPLY_SNIPPET = 200;
// The header emoji and embed color grow with the reaction count.
const TIERS = [
  { min: 10, emoji: '🌋', color: 0xE0245E },
  { min: 5, emoji: '❤️‍🔥', color: 0xF4511E },
  { min: 0, emoji: FIRE, color: 0xFFAC33 },
];
const MEDIA_URL = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|mp4|m4v|mov|webm|mkv|avi|mp3|wav|ogg|flac|m4a|opus)(?:[?#][^\s]*)?(?=$|[\s),.!?])/i;

export function quoteTier(fireCount) {
  return TIERS.find(tier => fireCount >= tier.min);
}

export function quoteContent(fireCount, channelId) {
  return `${quoteTier(fireCount).emoji} **${fireCount}** · <#${channelId}>`;
}

export function isQuoteEmoji(emoji, quoteEmojis = QUOTE_EMOJIS) {
  if (!emoji) return false;
  return quoteEmojis.some(value => value === emoji.name || (emoji.id && value === emoji.id));
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function isExcludedCategory(channel) {
  return channel?.parentId === QUOTE_EXCLUDED_CATEGORY_ID
    || channel?.parent?.parentId === QUOTE_EXCLUDED_CATEGORY_ID;
}

function isTextOnlyMessage(message) {
  return typeof message.content === 'string'
    && message.content.trim().length > 0
    && (message.attachments?.size ?? 0) === 0
    && (message.embeds?.length ?? 0) === 0
    && (message.stickers?.size ?? 0) === 0
    && !message.poll
    && !MEDIA_URL.test(message.content);
}

function displayName(member, user) {
  return member?.displayName ?? user?.globalName ?? user?.username ?? 'Unknown member';
}

// `member` is the author's guild member (nickname and server avatar); `repliedTo` is the
// message the quote answers, if any. Both are optional.
export function buildQuoteEmbed(message, { member = message.member, repliedTo = null, fireCount = 0 } = {}) {
  const embed = new EmbedBuilder()
    .setColor(quoteTier(fireCount).color)
    .setAuthor({
      name: displayName(member, message.author),
      iconURL: member?.displayAvatarURL?.() ?? message.author.displayAvatarURL?.(),
      url: message.url,
    })
    .setTimestamp(message.createdAt ?? new Date());
  const text = message.content?.trim();
  if (text) embed.setDescription(truncate(text, MAX_DESCRIPTION));

  if (repliedTo) {
    const snippet = oneLine(repliedTo.content ?? '') || '*attachment*';
    embed.addFields({
      name: `↪ Replying to ${displayName(repliedTo.member, repliedTo.author)}`,
      value: `[${truncate(snippet, MAX_REPLY_SNIPPET).replace(/[[\]]/g, '')}](${repliedTo.url})`,
    });
  }
  embed.addFields({ name: '\u200b', value: `[Jump to message](${message.url})` });
  if (message.channel?.name) embed.setFooter({ text: `#${message.channel.name}` });

  return embed;
}

export async function createQuoteBoardFeature(client, {
  statePath = STATE_PATH,
  quotesChannelId = CHANNELS.quotes,
  threshold = QUOTE_STAR_COUNT,
  quoteEmojis = QUOTE_EMOJIS,
} = {}) {
  const saved = await readJsonState(statePath);
  const state = { posted: saved?.posted && typeof saved.posted === 'object' ? saved.posted : {} };
  let queue = Promise.resolve();

  function isQuotesChannel(channel) {
    return isFeatureChannel(channel, quotesChannelId, QUOTES_CHANNEL_NAME);
  }

  // Counts distinct people (not bots, not the author) across every quote emoji on the message.
  async function countFires(reaction, message) {
    const matching = [...(message.reactions?.cache?.values?.() ?? [])].filter(other => isQuoteEmoji(other.emoji, quoteEmojis));
    const reactions = matching.length ? matching : [reaction];
    if (!reactions.some(other => other.emoji?.name === reaction.emoji?.name && other.emoji?.id === reaction.emoji?.id)) {
      reactions.push(reaction);
    }
    const people = new Set();
    for (const other of reactions) {
      const users = await other.users.fetch();
      for (const user of users.values()) {
        if (!user.bot && user.id !== message.author.id) people.add(user.id);
      }
    }
    return people.size;
  }

  async function fetchMember(message) {
    if (message.member) return message.member;
    return message.guild.members?.fetch?.(message.author.id).catch(() => null) ?? null;
  }

  async function fetchRepliedTo(message) {
    const id = message.reference?.messageId;
    if (!id || message.reference.channelId && message.reference.channelId !== message.channelId) return null;
    const replied = await message.channel.messages?.fetch?.(id).catch(() => null);
    if (!replied) return null;
    if (!replied.member && replied.guild) {
      replied.member = await replied.guild.members?.fetch?.(replied.author.id).catch(() => null) ?? null;
    }
    return replied;
  }

  async function update(reaction) {
    if (reaction.partial) reaction = await reaction.fetch();
    if (!isQuoteEmoji(reaction.emoji, quoteEmojis)) return;
    let { message } = reaction;
    if (message.partial) message = await message.fetch();
    if (
      !message.guild
      || message.author?.bot
      || message.system
      || isQuotesChannel(message.channel)
      || isExcludedCategory(message.channel)
      || !isTextOnlyMessage(message)
    ) return;

    const fireCount = await countFires(reaction, message);
    const postedId = state.posted[message.id];
    const quotesChannel = await findFeatureChannel(message.guild, quotesChannelId, QUOTES_CHANNEL_NAME);
    if (!quotesChannel) {
      console.error('Quote board: no channel named citaty and no CHANNELS.quotes configured.');
      return;
    }

    if (postedId) {
      const posted = await quotesChannel.messages.fetch(postedId).catch(() => null);
      if (posted) {
        // Quotes stay on the board even if reactions later drop below the threshold;
        // only the count, header emoji and color follow the current total.
        const embeds = posted.embeds?.length
          ? [EmbedBuilder.from(posted.embeds[0]).setColor(quoteTier(fireCount).color), ...posted.embeds.slice(1)]
          : undefined;
        await posted.edit({ content: quoteContent(fireCount, message.channelId), embeds, allowedMentions: { parse: [] } });
        return;
      }
      // The quote was deleted from the board; a new star can post it again.
      delete state.posted[message.id];
      await writeJsonState(statePath, state);
    }
    if (fireCount < threshold) return;

    const [member, repliedTo] = await Promise.all([fetchMember(message), fetchRepliedTo(message)]);
    const posted = await quotesChannel.send({
      content: quoteContent(fireCount, message.channelId),
      embeds: [buildQuoteEmbed(message, { member, repliedTo, fireCount })],
      allowedMentions: { parse: [] },
    });
    state.posted[message.id] = posted.id;
    await writeJsonState(statePath, state);
    // Let people in the original channel see the message made it onto the board.
    await message.react?.(SAVED_MARK).catch(error => {
      console.error('Quote board could not mark the original message:', error.message);
    });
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
