// A feature channel is either a configured ID or, when that is empty, the first
// text channel whose name matches the pattern.
export function isFeatureChannel(channel, channelId, namePattern) {
  if (!channel) return false;
  if (channelId) return channel.id === channelId;
  return typeof channel.name === 'string' && namePattern.test(channel.name);
}

export async function findFeatureChannel(guild, channelId, namePattern) {
  if (channelId) {
    return guild.channels.fetch(channelId).catch(error => {
      console.error(`Channel ${channelId} is not available:`, error.message);
      return null;
    });
  }
  return guild.channels.cache.find(channel => (
    channel.isTextBased?.() && typeof channel.send === 'function' && namePattern.test(channel.name)
  )) ?? null;
}
