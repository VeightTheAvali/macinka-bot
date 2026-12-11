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

export async function fetchWordleResultMessages(channel) {
  const resultMessages = [];
  let before;
  let scanned = 0;
  console.log(`Scanning Wordle history in ${WORDLE_SOURCE_CHANNEL_ID}...`);

  while (true) {
    const batch = await channel.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
    if (batch.size === 0) break;
    scanned += batch.size;

    for (const message of batch.values()) {
      const content = getWordleMessageText(message);
      if (parseWordleResultText(content).length > 0) {
        const usernames = Object.fromEntries(
          [...(message.mentions?.users?.values() || [])].map(user => [
            user.id,
            message.mentions.members?.get(user.id)?.displayName
              || user.globalName
              || user.username,
          ])
        );
        resultMessages.push({
          content,
          createdTimestamp: message.createdTimestamp,
          usernames,
        });
      }
    }

    if (scanned % 1_000 === 0) {
      console.log(`Scanned ${scanned} messages for Wordle results...`);
    }
    if (batch.size < 100) break;
    before = batch.last().id;
  }

  console.log(`Finished scanning ${scanned} source messages.`);
  return resultMessages;
}
