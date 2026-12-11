import { CHANNELS } from '../../lib/config.js';
import { parseWordleResultText } from './stats.js';

const WORDLE_SOURCE_CHANNEL_ID = CHANNELS.wordleSource;

function getWordleMessageText(message) {
  const embedText = (message.embeds || []).flatMap(embed => [
    embed.title,
    embed.description,
    ...(embed.fields || []).flatMap(field => [field.name, field.value]),
  ]);
  return [message.content, ...embedText].filter(Boolean).join('\n');
}

export function isWordleResultsMessage(message) {
  return message.channelId === WORDLE_SOURCE_CHANNEL_ID
    && parseWordleResultText(getWordleMessageText(message)).length > 0;
}

// Returns the data worth caching for a result post, or null for any other message.
export function toWordleResult(message) {
  const content = getWordleMessageText(message);
  if (parseWordleResultText(content).length === 0) return null;

  const usernames = Object.fromEntries(
    [...(message.mentions?.users?.values() || [])].map(user => [
      user.id,
      message.mentions.members?.get(user.id)?.displayName
        || user.globalName
        || user.username,
    ])
  );
  return {
    id: message.id,
    content,
    createdTimestamp: message.createdTimestamp,
    usernames,
  };
}

// With afterId, reads only newer messages. Without it, reads the whole history.
export async function fetchWordleResultMessages(channel, afterId) {
  const results = [];
  let cursor = afterId;
  let lastMessageId = afterId;
  let scanned = 0;
  console.log(afterId
    ? `Checking ${WORDLE_SOURCE_CHANNEL_ID} for new Wordle results...`
    : `Scanning Wordle history in ${WORDLE_SOURCE_CHANNEL_ID}...`);

  while (true) {
    const options = { limit: 100 };
    if (cursor) options[afterId ? 'after' : 'before'] = cursor;
    // cache: false so that a saved ID is never answered from memory with stale content.
    const batch = await channel.messages.fetch({ ...options, cache: false });
    if (batch.size === 0) break;
    scanned += batch.size;

    for (const message of batch.values()) {
      const result = toWordleResult(message);
      if (result) results.push(result);
    }

    // Message IDs grow over time. Do not rely on the order inside a batch.
    const ids = [...batch.values()].map(message => message.id)
      .sort((left, right) => (BigInt(left) < BigInt(right) ? -1 : 1));
    const newest = ids.at(-1);
    if (!lastMessageId || BigInt(newest) > BigInt(lastMessageId)) lastMessageId = newest;

    if (scanned % 1_000 === 0) {
      console.log(`Scanned ${scanned} messages for Wordle results...`);
    }
    if (batch.size < 100) break;
    cursor = afterId ? newest : ids[0];
  }

  console.log(`Finished scanning ${scanned} source messages.`);
  return { results, lastMessageId };
}
