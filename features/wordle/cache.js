import { readJsonState, writeJsonState } from '../../lib/json-state.js';

export const CACHE_PATH = new URL('../../.wordle-stats-cache.json', import.meta.url);

// Returns null when there is no usable cache, which makes the bot scan the whole history.
export function loadWordleCache(channelId) {
  try {
    const cache = readJsonState(CACHE_PATH);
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
  } catch (error) {
    console.warn('Could not read the Wordle cache; the full history will be scanned:', error);
    return null;
  }
}

export function saveWordleCache(cache) {
  writeJsonState(CACHE_PATH, cache);
}
