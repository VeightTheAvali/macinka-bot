import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const ACCOUNTS_PATH = fileURLToPath(new URL('./accounts.json', import.meta.url));
const STATE_PATH = fileURLToPath(new URL('../../.twitter-posts-state.json', import.meta.url));
const POLL_INTERVAL_MS = 3 * 60 * 1000;
const FXEMBED_RETRY_DELAY_MS = 1_000;
const FXEMBED_TRANSIENT_STATUSES = new Set([404, 429, 500, 502, 503, 504]);

function createFxEmbedPollError(message) {
  const error = new Error(message);
  error.isFxEmbedPollError = true;
  return error;
}

export function parseTwitterTimeline(payload, account) {
  if (!Array.isArray(payload?.results)) {
    throw new Error('FxEmbed returned an invalid profile timeline response.');
  }
  const accountName = account.toLowerCase();
  return payload.results
    .filter(post => (
      post.type === 'status'
      && typeof post.id === 'string'
      && typeof post.url === 'string'
      && post.author?.screen_name?.toLowerCase() === accountName
    ))
    .map(post => ({
      id: post.id,
      link: post.url,
      mediaUrls: Array.isArray(post.media?.all)
        ? post.media.all
          .map(media => media.type === 'video' ? media.thumbnail_url : media.url)
          .filter(url => typeof url === 'string')
        : [],
    }));
}

export function toFixupxLink(postLink) {
  let url;
  try {
    url = new URL(postLink);
  } catch {
    throw new Error(`FxEmbed returned an invalid post URL: ${postLink}`);
  }
  if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) {
    throw new Error(`FxEmbed returned an unsupported post host: ${url.hostname}`);
  }
  url.protocol = 'https:';
  url.hostname = 'fixupx.com';
  url.port = '';
  return url.toString();
}

function loadAccounts(path) {
  const accounts = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !Array.isArray(accounts)
    || accounts.some(account => typeof account !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(account))
  ) {
    throw new Error('Twitter accounts config must be an array of X usernames (without @).');
  }
  return [...new Set(accounts.map(account => account.toLowerCase()))];
}

async function loadState(path) {
  const state = await readJsonState(path);
  if (state === null) return {};
  if (
    typeof state !== 'object'
    || Array.isArray(state)
    || Object.entries(state).some(([account, id]) => (
      !/^[a-z0-9_]{1,15}$/.test(account) || typeof id !== 'string'
    ))
  ) {
    throw new Error('Saved Twitter post state must map usernames to post IDs.');
  }
  return state;
}

export async function createTwitterFeature(client, {
  accountsPath = ACCOUNTS_PATH,
  statePath = STATE_PATH,
  fetchImpl = fetch,
} = {}) {
  const accounts = loadAccounts(accountsPath);
  const lastPostByAccount = await loadState(statePath);
  const lastErrorByAccount = new Map();
  let pollInProgress = false;

  async function fetchAccountFeed(account) {
    const url = `https://api.fxtwitter.com/2/profile/${encodeURIComponent(account)}/statuses?count=20&with_replies=1&since=0`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          headers: { 'User-Agent': 'macinka-bot/1.0' },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) {
          return parseTwitterTimeline(await response.json(), account);
        }
        if (FXEMBED_TRANSIENT_STATUSES.has(response.status) && attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, FXEMBED_RETRY_DELAY_MS));
          continue;
        }
        throw createFxEmbedPollError(`FxEmbed could not retrieve a timeline for @${account} (HTTP ${response.status}); its upstream may be temporarily unable to serve this profile.`);
      } catch (error) {
        if (error.isFxEmbedPollError) throw error;
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, FXEMBED_RETRY_DELAY_MS));
          continue;
        }
        throw createFxEmbedPollError(`FxEmbed could not retrieve a timeline for @${account} (${error.name}: ${error.message}); its upstream may be temporarily unable to serve this profile.`);
      }
    }
    throw createFxEmbedPollError(`FxEmbed could not retrieve a timeline for @${account} after retrying a transient upstream failure.`);
  }

  async function pollAccount(account) {
    const posts = await fetchAccountFeed(account);
    if (posts.length === 0) return;

    const lastSeenId = lastPostByAccount[account];
    if (!lastSeenId) {
      lastPostByAccount[account] = posts[0].id;
      await writeJsonState(statePath, lastPostByAccount);
      console.log(`Initialized X post tracking for @${account}.`);
      return;
    }

    const lastSeenIndex = posts.findIndex(post => post.id === lastSeenId);
    if (lastSeenIndex === -1) {
      lastPostByAccount[account] = posts[0].id;
      await writeJsonState(statePath, lastPostByAccount);
      console.warn(`Could not find the previous tracked post for @${account}; advanced to the newest post without backfilling.`);
      return;
    }

    const newPosts = posts.slice(0, lastSeenIndex).reverse();
    if (newPosts.length === 0) return;

    const channel = await getTextChannel(client, CHANNELS.twitterOutput, 'Twitter post output');
    for (const post of newPosts) {
      await channel.send({
        content: `New post from @${account}:\n${toFixupxLink(post.link)}`,
        allowedMentions: { parse: [] },
        embeds: post.mediaUrls.slice(0, 10).map(url => ({ image: { url } })),
      });
      lastPostByAccount[account] = post.id;
      await writeJsonState(statePath, lastPostByAccount);
    }
  }

  async function poll() {
    if (pollInProgress || accounts.length === 0) return;
    pollInProgress = true;
    try {
      for (const account of accounts) {
        try {
          await pollAccount(account);
          if (lastErrorByAccount.has(account)) {
            console.log(`X post polling recovered for @${account}.`);
            lastErrorByAccount.delete(account);
          }
        } catch (error) {
          if (lastErrorByAccount.get(account) !== error.message) {
            if (error.isFxEmbedPollError) {
              console.warn(`X post polling unavailable for @${account}:`, error.message);
            } else {
              console.error(`Failed to poll X posts for @${account}:`, error);
            }
            lastErrorByAccount.set(account, error.message);
          }
        }
      }
    } finally {
      pollInProgress = false;
    }
  }

  function initialize() {
    if (accounts.length === 0) {
      console.log('No X accounts configured; skipping X post polling.');
      return;
    }
    void poll();
    setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS).unref();
  }

  return { initialize, poll };
}
