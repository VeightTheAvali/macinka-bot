import { ChannelType, EmbedBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.github-updates-state.json', import.meta.url));
const DEFAULT_REPO = 'VeightTheAvali/macinka-bot';
const MIN_POLL_INTERVAL_MS = 60_000;
const MAX_COMMITS_SHOWN = 10;
const ZERO_SHA = /^0+$/;
// Used when CHANNELS.botUpdates is empty: the first text channel whose name looks like "bot-updates".
const CHANNEL_NAME_PATTERN = /bot[\s_-]*updates?/i;

function compareIds(a, b) {
  const x = BigInt(a);
  const y = BigInt(b);
  return x === y ? 0 : (x < y ? -1 : 1);
}

export function firstLine(message) {
  const line = String(message || '').split('\n')[0].trim();
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}

// Turns a GitHub PushEvent plus its commits into a Discord embed.
export function buildPushEmbed(event, commits, repo) {
  const branch = String(event.payload.ref || '').replace(/^refs\/heads\//, '');
  const pusher = event.actor.display_login || event.actor.login;
  const count = event.payload.size ?? commits.length;
  const lines = commits.slice(-MAX_COMMITS_SHOWN).map(commit => {
    const login = commit.author?.login;
    const name = commit.commit?.author?.name;
    // Mention who wrote the commit when it wasn't the person who pushed it.
    const writer = login && login.toLowerCase() !== event.actor.login.toLowerCase()
      ? ` - ${login}`
      : (!login && name ? ` - ${name}` : '');
    return `[\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) ${firstLine(commit.commit?.message)}${writer}`;
  });
  if (count > commits.slice(-MAX_COMMITS_SHOWN).length) {
    lines.unshift(`*...and ${count - Math.min(commits.length, MAX_COMMITS_SHOWN)} older commit(s)*`);
  }
  if (lines.length === 0) lines.push('*No new commits (branch reset or force push)*');

  const compareUrl = event.payload.before && !ZERO_SHA.test(event.payload.before)
    ? `https://github.com/${repo}/compare/${event.payload.before.slice(0, 12)}...${event.payload.head.slice(0, 12)}`
    : `https://github.com/${repo}/commits/${encodeURIComponent(branch)}`;

  return new EmbedBuilder()
    .setColor(0x24292f)
    .setAuthor({ name: `${pusher} pushed`, iconURL: event.actor.avatar_url, url: `https://github.com/${event.actor.login}` })
    .setTitle(`${count} new commit${count === 1 ? '' : 's'} to ${branch}`)
    .setURL(compareUrl)
    .setDescription(lines.join('\n'))
    .setFooter({ text: repo })
    .setTimestamp(new Date(event.created_at));
}

export function createGithubUpdatesFeature(client, {
  token = process.env.GITHUB_TOKEN,
  repo = process.env.GITHUB_REPO || DEFAULT_REPO,
  statePath = STATE_PATH,
  fetchImpl = fetch,
} = {}) {
  const state = readJsonState(statePath) || {};
  let etag;
  let pollInterval = MIN_POLL_INTERVAL_MS;
  let lastError;
  let pollInProgress = false;
  let timer;

  async function github(path, extraHeaders = {}) {
    return fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'macinka-bot/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(15_000),
    });
  }

  async function githubJson(path) {
    const response = await github(path);
    if (!response.ok) throw new Error(`GitHub ${path} returned HTTP ${response.status}.`);
    return response.json();
  }

  // The events feed only says which commits were pushed (before -> head), so fetch the commit details.
  async function loadCommits(event) {
    const { before, head } = event.payload;
    if (Array.isArray(event.payload.commits) && event.payload.commits.length && event.payload.commits[0].sha) {
      const detailed = [];
      for (const { sha } of event.payload.commits.slice(-MAX_COMMITS_SHOWN)) detailed.push(await githubJson(`/commits/${sha}`));
      return detailed;
    }
    if (!before || ZERO_SHA.test(before)) return [await githubJson(`/commits/${head}`)];
    const comparison = await githubJson(`/compare/${before}...${head}`);
    return comparison.commits || [];
  }

  async function findChannel() {
    if (CHANNELS.botUpdates) return getTextChannel(client, CHANNELS.botUpdates, 'Bot updates');
    const anyChannel = await getTextChannel(client, CHANNELS.wordleOutput, 'Bot updates lookup');
    const channels = await anyChannel.guild.channels.fetch();
    const match = [...channels.values()].find(channel => channel?.type === ChannelType.GuildText && CHANNEL_NAME_PATTERN.test(channel.name));
    if (!match) throw new Error('No "bot-updates" channel found. Set CHANNELS.botUpdates in lib/config.js.');
    return match;
  }

  async function pollOnce() {
    const response = await github('/events?per_page=100', etag ? { 'If-None-Match': etag } : {});
    const interval = Number(response.headers.get('x-poll-interval'));
    if (interval > 0) pollInterval = Math.max(MIN_POLL_INTERVAL_MS, interval * 1000);
    if (response.status === 304) return;
    if (!response.ok) {
      const hint = response.status === 404 || response.status === 401
        ? ' Check that GITHUB_TOKEN can read this private repo.'
        : '';
      throw new Error(`GitHub events returned HTTP ${response.status}.${hint}`);
    }
    etag = response.headers.get('etag') || undefined;

    const events = await response.json();
    if (!Array.isArray(events) || events.length === 0) return;
    const newestId = events.reduce((max, event) => (compareIds(event.id, max) > 0 ? event.id : max), events[0].id);

    // First run: remember where we are instead of posting old pushes.
    if (!state.lastEventId) {
      state.lastEventId = newestId;
      writeJsonState(statePath, state);
      console.log(`GitHub updates: tracking ${repo} from now on.`);
      return;
    }

    const pushes = events
      .filter(event => event.type === 'PushEvent' && compareIds(event.id, state.lastEventId) > 0)
      .filter(event => event.payload?.head && !ZERO_SHA.test(event.payload.head))
      .sort((a, b) => compareIds(a.id, b.id));

    if (pushes.length) {
      const channel = await findChannel();
      for (const event of pushes) {
        const commits = await loadCommits(event);
        await channel.send({ embeds: [buildPushEmbed(event, commits, repo)], allowedMentions: { parse: [] } });
        state.lastEventId = event.id;
        writeJsonState(statePath, state);
      }
    }
    if (compareIds(newestId, state.lastEventId) > 0) {
      state.lastEventId = newestId;
      writeJsonState(statePath, state);
    }
  }

  async function poll() {
    if (pollInProgress) return;
    pollInProgress = true;
    try {
      await pollOnce();
      if (lastError) console.log('GitHub updates polling recovered.');
      lastError = undefined;
    } catch (error) {
      if (lastError !== error.message) console.error('GitHub updates polling failed:', error);
      lastError = error.message;
    } finally {
      pollInProgress = false;
    }
  }

  function scheduleNext() {
    timer = setTimeout(async () => {
      await poll();
      scheduleNext();
    }, pollInterval);
    timer.unref?.();
  }

  function initialize() {
    if (!token) {
      console.log('GITHUB_TOKEN is not set; skipping GitHub commit updates.');
      return;
    }
    void poll().then(scheduleNext);
  }

  return { initialize, poll };
}
