import { ChannelType, EmbedBuilder } from 'discord.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.github-updates-state.json', import.meta.url));
const DEFAULT_REPO = 'VeightTheAvali/macinka-bot';
const DEFAULT_POLL_SECONDS = 30;
const MIN_POLL_MS = 10_000;
const MAX_COMMITS_SHOWN = 10;
// Used when CHANNELS.botUpdates is empty: the first text channel whose name looks like "bot-updates".
const CHANNEL_NAME_PATTERN = /bot[\s_-]*updates?/i;

export function firstLine(message) {
  const line = String(message || '').split('\n')[0].trim();
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}

function personOf(commit) {
  return {
    login: commit.author?.login,
    name: commit.commit?.author?.name,
    avatar: commit.author?.avatar_url,
  };
}

// Turns one branch update (old head -> new head) and its new commits into a Discord embed.
// commits are oldest first; total is how many commits the update added (may exceed commits.length).
export function buildPushEmbed({ branch, before, head, commits, total = commits.length, forced = false }, repo) {
  const newest = commits[commits.length - 1];
  const pusher = newest ? personOf(newest) : {};
  const pusherName = pusher.login || pusher.name || 'Someone';
  const shown = commits.slice(-MAX_COMMITS_SHOWN);
  const lines = shown.map(commit => {
    const { login, name } = personOf(commit);
    const writer = (login || name) && (login || name).toLowerCase() !== pusherName.toLowerCase()
      ? ` - ${login || name}`
      : '';
    return `[\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) ${firstLine(commit.commit?.message)}${writer}`;
  });
  if (total > shown.length) lines.unshift(`*...and ${total - shown.length} older commit(s)*`);
  if (lines.length === 0) lines.push('*No new commits (branch reset)*');

  const url = before
    ? `https://github.com/${repo}/compare/${before.slice(0, 12)}...${head.slice(0, 12)}`
    : `https://github.com/${repo}/commits/${encodeURIComponent(branch)}`;
  const author = { name: `${pusherName} ${forced ? 'force-pushed' : 'pushed'}` };
  if (pusher.avatar) author.iconURL = pusher.avatar;
  if (pusher.login) author.url = `https://github.com/${pusher.login}`;
  const when = newest?.commit?.committer?.date || newest?.commit?.author?.date;

  return new EmbedBuilder()
    .setColor(forced ? 0xd29922 : 0x24292f)
    .setAuthor(author)
    .setTitle(total ? `${total} new commit${total === 1 ? '' : 's'} to ${branch}` : `${branch} was reset to ${head.slice(0, 7)}`)
    .setURL(url)
    .setDescription(lines.join('\n'))
    .setFooter({ text: repo })
    .setTimestamp(when ? new Date(when) : new Date());
}

// Checks GitHub's X-Hub-Signature-256 header for a webhook body.
export function verifyWebhookSignature(secret, body, signature) {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/*
 * How it works: instead of the GitHub events feed (which is delayed by minutes and can arrive
 * out of order), the bot reads every branch's current head commit and remembers it in
 * .github-updates-state.json. Each branch is a tiny state machine:
 *   unknown head      -> remember it (first run), post nothing
 *   same head         -> nothing happened
 *   head moved ahead  -> post the commits between the old and the new head, oldest first
 *   head rewritten    -> post a force-push with the commits since the common ancestor
 *   branch gone       -> forget it
 * A head is only saved after its message was sent, so nothing is skipped or posted twice.
 * Polling runs every GITHUB_POLL_SECONDS (default 30). With a GitHub webhook pointing at
 * /github-webhook on the health server, a push is picked up within a second.
 */
export function createGithubUpdatesFeature(client, {
  token = process.env.GITHUB_TOKEN,
  repo = process.env.GITHUB_REPO || DEFAULT_REPO,
  pollSeconds = Number(process.env.GITHUB_POLL_SECONDS) || DEFAULT_POLL_SECONDS,
  webhookSecret = process.env.GITHUB_WEBHOOK_SECRET,
  statePath = STATE_PATH,
  fetchImpl = fetch,
} = {}) {
  const saved = readJsonState(statePath) || {};
  // Older versions stored { lastEventId }; that state is replaced by branch heads.
  const state = { branches: saved.branches || {}, defaultBranch: saved.defaultBranch };
  const pollMs = Math.max(MIN_POLL_MS, pollSeconds * 1000);
  let etag;
  let lastError;
  let running;
  let again = false;
  let timer;

  function save() {
    writeJsonState(statePath, state);
  }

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
    if (!response.ok) {
      const error = new Error(`GitHub ${path} returned HTTP ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async function findChannel() {
    if (CHANNELS.botUpdates) return getTextChannel(client, CHANNELS.botUpdates, 'Bot updates');
    const anyChannel = await getTextChannel(client, CHANNELS.wordleOutput, 'Bot updates lookup');
    const channels = await anyChannel.guild.channels.fetch();
    const match = [...channels.values()].find(channel => channel?.type === ChannelType.GuildText && CHANNEL_NAME_PATTERN.test(channel.name));
    if (!match) throw new Error('No "bot-updates" channel found. Set CHANNELS.botUpdates in lib/config.js.');
    return match;
  }

  async function loadBranches() {
    const response = await github('/branches?per_page=100', etag ? { 'If-None-Match': etag } : {});
    if (response.status === 304) return null;
    if (!response.ok) {
      const hint = response.status === 404 || response.status === 401
        ? ' Check that GITHUB_TOKEN can read this private repo.'
        : '';
      throw new Error(`GitHub branches returned HTTP ${response.status}.${hint}`);
    }
    const branches = await response.json();
    if (!Array.isArray(branches)) throw new Error('GitHub branches returned an unexpected response.');
    // Only remember the ETag once the list was read, so a failure is retried next time.
    return { branches, etag: response.headers.get('etag') || undefined };
  }

  // Works out what changed on one branch. Returns null when there is nothing to post.
  async function describeUpdate(branch, before, head) {
    if (!before) {
      // A new branch: show the commits it has on top of the default branch.
      const base = state.defaultBranch && state.branches[state.defaultBranch];
      if (!base || branch === state.defaultBranch) return null;
      const comparison = await githubJson(`/compare/${base}...${head}`);
      if (!comparison.ahead_by) return null;
      return { branch, before: base, head, commits: comparison.commits || [], total: comparison.ahead_by };
    }
    let comparison;
    try {
      comparison = await githubJson(`/compare/${before}...${head}`);
    } catch (error) {
      // The old head no longer exists (history rewritten and cleaned up): show only the new head.
      if (error.status !== 404) throw error;
      return { branch, before: null, head, commits: [await githubJson(`/commits/${head}`)], total: 1, forced: true };
    }
    const forced = comparison.status === 'diverged' || comparison.status === 'behind';
    if (!comparison.ahead_by) return forced ? { branch, before, head, commits: [], total: 0, forced } : null;
    return { branch, before, head, commits: comparison.commits || [], total: comparison.ahead_by, forced };
  }

  async function checkOnce() {
    if (!state.defaultBranch) {
      const info = await githubJson('');
      state.defaultBranch = info.default_branch;
    }
    const result = await loadBranches();
    if (!result) return;

    const firstRun = Object.keys(state.branches).length === 0;
    const current = new Map(result.branches.map(branch => [branch.name, branch.commit.sha]));
    // Default branch first, the rest by name, so posts come in a stable order.
    const names = [...current.keys()].sort((a, b) => (a === state.defaultBranch ? -1 : b === state.defaultBranch ? 1 : a.localeCompare(b)));

    let channel;
    for (const name of names) {
      const head = current.get(name);
      const before = state.branches[name];
      if (before === head) continue;
      if (!firstRun) {
        const update = await describeUpdate(name, before, head);
        if (update) {
          channel ??= await findChannel();
          await channel.send({ embeds: [buildPushEmbed(update, repo)], allowedMentions: { parse: [] } });
        }
      }
      state.branches[name] = head;
      save();
    }
    for (const name of Object.keys(state.branches)) {
      if (!current.has(name)) {
        delete state.branches[name];
        save();
      }
    }
    if (firstRun) {
      save();
      console.log(`GitHub updates: tracking ${names.length} branch(es) of ${repo} from now on.`);
    }
    etag = result.etag;
  }

  // Runs one check. A request that comes in while a check is running queues exactly one more.
  function poll() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await checkOnce();
          if (lastError) console.log('GitHub updates polling recovered.');
          lastError = undefined;
        } catch (error) {
          if (lastError !== error.message) console.error('GitHub updates polling failed:', error);
          lastError = error.message;
        }
      } while (again);
    })().finally(() => {
      running = undefined;
    });
    return running;
  }

  function scheduleNext() {
    timer = setTimeout(async () => {
      await poll();
      scheduleNext();
    }, pollMs);
    timer.unref?.();
  }

  // For the health server: GitHub calls POST /github-webhook on every push.
  // Returns an HTTP status code. Without GITHUB_WEBHOOK_SECRET, webhooks are turned off.
  function handleWebhook({ body, signature, event }) {
    if (!webhookSecret || !token) return 404;
    if (!verifyWebhookSignature(webhookSecret, body, signature)) return 401;
    if (event === 'push') void poll();
    return 204;
  }

  function initialize() {
    if (!token) {
      console.log('GITHUB_TOKEN is not set; skipping GitHub commit updates.');
      return;
    }
    void poll().then(scheduleNext);
  }

  return { initialize, poll, handleWebhook };
}
