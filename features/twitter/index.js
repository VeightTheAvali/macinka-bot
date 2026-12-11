import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const ACCOUNTS_PATH = fileURLToPath(new URL('./accounts.json', import.meta.url));
const STATE_PATH = fileURLToPath(new URL('../../.twitter-posts-state.json', import.meta.url));
const POLL_INTERVAL_MS = 3 * 60 * 1000;

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function readTag(xml, tagName) {
  const escapedTagName = tagName.replace(':', '\\:');
  const match = xml.match(new RegExp(`<${escapedTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTagName}\\s*>`, 'i'));
  return match ? decodeXml(match[1].trim()) : '';
}

export function parseTwitterFeed(xml) {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)]
    .map(([, item]) => {
      const link = readTag(item, 'link');
      const id = readTag(item, 'guid') || link;
      if (!id || !link) return null;
      return { id, link };
    })
    .filter(Boolean);
}

export function toFixupxLink(postLink) {
  let url;
  try {
    url = new URL(postLink);
  } catch {
    throw new Error(`Twitter feed returned an invalid post URL: ${postLink}`);
  }
  if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) {
    throw new Error(`Twitter feed returned an unsupported post host: ${url.hostname}`);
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

function loadState(path) {
  const state = readJsonState(path);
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

export function createTwitterFeature(client, {
  accountsPath = ACCOUNTS_PATH,
  statePath = STATE_PATH,
  fetchImpl = fetch,
} = {}) {
  const accounts = loadAccounts(accountsPath);
  const lastPostByAccount = loadState(statePath);
  let pollInProgress = false;

  async function fetchAccountFeed(account) {
    const url = `https://fxtwitter.com/${encodeURIComponent(account)}/feed.xml?count=20`;
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': 'macinka-bot/1.0 (RSS feed reader)' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`FxEmbed feed request for @${account} failed with status ${response.status}.`);
    }
    return parseTwitterFeed(await response.text());
  }

  async function pollAccount(account) {
    const posts = await fetchAccountFeed(account);
    if (posts.length === 0) return;

    const lastSeenId = lastPostByAccount[account];
    if (!lastSeenId) {
      lastPostByAccount[account] = posts[0].id;
      writeJsonState(statePath, lastPostByAccount);
      console.log(`Initialized X post tracking for @${account}.`);
      return;
    }

    const lastSeenIndex = posts.findIndex(post => post.id === lastSeenId);
    if (lastSeenIndex === -1) {
      lastPostByAccount[account] = posts[0].id;
      writeJsonState(statePath, lastPostByAccount);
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
      });
      lastPostByAccount[account] = post.id;
      writeJsonState(statePath, lastPostByAccount);
    }
  }

  async function poll() {
    if (pollInProgress || accounts.length === 0) return;
    pollInProgress = true;
    try {
      for (const account of accounts) {
        try {
          await pollAccount(account);
        } catch (error) {
          console.error(`Failed to poll X posts for @${account}:`, error);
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
