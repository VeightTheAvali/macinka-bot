export async function getTextChannel(client, channelId, purpose) {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || typeof channel.send !== 'function') {
    throw new Error(`${purpose} channel ${channelId} is not a text channel.`);
  }
  return channel;
}
