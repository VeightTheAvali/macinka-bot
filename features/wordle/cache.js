import { readJsonState, writeJsonState } from '../../lib/json-state.js';

export const CACHE_PATH = new URL('../../.wordle-stats-cache.json', import.meta.url);

// Returns null when there is no usable cache, which makes the bot scan the whole history.
export async function loadWordleCache(channelId) {
  const cache = await readJsonState(CACHE_PATH);
  if (!cache) return null;
  if (
    cache.channelId !== channelId
    || !/^\d+$/.test(cache.lastMessageId)
    || !Array.isArray(cache.results)
  ) {
    console.warn('Ignoring an invalid Wordle cache; the full history will be scanned.');
    return null;
  }
  return cache;
}

export async function saveWordleCache(cache) {
  await writeJsonState(CACHE_PATH, cache);
}
