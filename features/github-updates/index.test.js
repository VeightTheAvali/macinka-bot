import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ChannelType } from 'discord.js';
import { createGithubUpdatesFeature, firstLine, verifyWebhookSignature } from './index.js';

function commit(sha, message, login = 'VojtechLahola') {
  return {
    sha,
    html_url: `https://github.com/r/commit/${sha}`,
    author: { login, avatar_url: 'https://avatars.example/v' },
    commit: { message, author: { name: login, date: '2026-12-12T15:00:00Z' }, committer: { date: '2026-12-12T15:00:00Z' } },
  };
}

// A fake GitHub: `repo.branches` is the current branch -> head map, `repo.compare` answers compare calls.
function setup({ state, branches = { main: 'a1' }, compare = {} } = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), 'gh-')), 'state.json');
  if (state) writeFileSync(statePath, JSON.stringify(state));
  const sent = [];
  const channel = { type: ChannelType.GuildText, name: 'bot-updates', isTextBased: () => true, send: async p => { sent.push(p); } };
  const client = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async () => {},
        guild: { channels: { fetch: async () => new Map([['1', { type: ChannelType.GuildText, name: 'general' }], ['2', channel]]) } },
      }),
    },
  };
  const repo = { branches, compare };
  const requests = [];
  const fetchImpl = async url => {
    const path = url.replace('https://api.github.com/repos/o/r', '');
    requests.push(path);
    let json;
    let status = 200;
    if (path === '') json = { default_branch: 'main' };
    else if (path.startsWith('/branches')) json = Object.entries(repo.branches).map(([name, sha]) => ({ name, commit: { sha } }));
    else if (path.startsWith('/compare/')) {
      json = repo.compare[path.slice('/compare/'.length)];
      if (!json) status = 404;
    } else if (path.startsWith('/commits/')) json = commit(path.split('/').pop(), 'head commit');
    return { ok: status === 200, status, headers: new Map(), json: async () => json };
  };
  const feature = createGithubUpdatesFeature(client, { token: 't', repo: 'o/r', statePath, fetchImpl, webhookSecret: 's' });
  const saved = () => JSON.parse(readFileSync(statePath, 'utf8'));
  return { feature, sent, saved, repo, requests };
}

test('first run only remembers every branch head', async () => {
  const { feature, sent, saved } = setup({ branches: { main: 'a1', dev: 'b1' } });
  await feature.poll();
  assert.equal(sent.length, 0);
  assert.deepEqual(saved().branches, { main: 'a1', dev: 'b1' });
});

test('a new push posts exactly the new commits, oldest first, once', async () => {
  const { feature, sent, saved, repo } = setup({
    state: { defaultBranch: 'main', branches: { main: 'a1' } },
    branches: { main: 'a3' },
    compare: {
      'a1...a3': { status: 'ahead', ahead_by: 2, commits: [commit('aaaaaaa1111', 'feat: furdle\n\nbody'), commit('bbbbbbb2222', 'fix: names', 'VeightTheAvali')] },
    },
  });
  await feature.poll();
  assert.equal(sent.length, 1);
  const embed = sent[0].embeds[0].data;
  assert.equal(embed.author.name, 'VeightTheAvali pushed');
  assert.equal(embed.title, '2 new commits to main');
  assert.match(embed.description, /`aaaaaaa`\]\(\S+\) feat: furdle - VojtechLahola\n/);
  assert.match(embed.description, /`bbbbbbb`\]\(\S+\) fix: names$/);
  assert.equal(saved().branches.main, 'a3');

  // Nothing changed: nothing new is posted.
  await feature.poll();
  assert.equal(sent.length, 1);

  // The next push is posted right after.
  repo.branches.main = 'a4';
  repo.compare['a3...a4'] = { status: 'ahead', ahead_by: 1, commits: [commit('ccccccc3333', 'docs')] };
  await feature.poll();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].embeds[0].data.title, '1 new commit to main');
});

test('migrates the old event-id state without posting old pushes', async () => {
  const { feature, sent, saved } = setup({ state: { lastEventId: '100' }, branches: { main: 'a1' } });
  await feature.poll();
  assert.equal(sent.length, 0);
  assert.deepEqual(saved().branches, { main: 'a1' });
  assert.equal(saved().lastEventId, undefined);
});

test('a new branch shows its commits on top of main; deleted branches are forgotten', async () => {
  const { feature, sent, saved } = setup({
    state: { defaultBranch: 'main', branches: { main: 'a1', old: 'o1' } },
    branches: { main: 'a1', feature: 'f2' },
    compare: { 'a1...f2': { status: 'ahead', ahead_by: 1, commits: [commit('fffffff2222', 'wip')] } },
  });
  await feature.poll();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].data.title, '1 new commit to feature');
  assert.deepEqual(saved().branches, { main: 'a1', feature: 'f2' });
});

test('a force push is labelled as one', async () => {
  const { feature, sent } = setup({
    state: { defaultBranch: 'main', branches: { main: 'a2' } },
    branches: { main: 'x2' },
    compare: { 'a2...x2': { status: 'diverged', ahead_by: 1, commits: [commit('xxxxxxx2222', 'rewrite')] } },
  });
  await feature.poll();
  assert.equal(sent[0].embeds[0].data.author.name, 'VojtechLahola force-pushed');
});

test('a failed send keeps the old head so the push is retried, not lost', async () => {
  const ctx = setup({
    state: { defaultBranch: 'main', branches: { main: 'a1' } },
    branches: { main: 'a2' },
    compare: { 'a1...a2': { status: 'ahead', ahead_by: 1, commits: [commit('aaaaaaa2222', 'x')] } },
  });
  const channel = await ctx.feature;
  void channel;
  let failSend = true;
  const realPush = ctx.sent.push.bind(ctx.sent);
  ctx.sent.push = p => {
    if (failSend) throw new Error('Discord is down');
    return realPush(p);
  };
  await ctx.feature.poll();
  assert.equal(ctx.sent.length, 0);
  assert.equal(ctx.saved().branches.main, 'a1');

  failSend = false;
  await ctx.feature.poll();
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.saved().branches.main, 'a2');
});

test('only signed push webhooks trigger a GitHub check', async () => {
  const { feature, requests } = setup();
  const body = Buffer.from('{"ref":"refs/heads/main"}');
  const signature = `sha256=${createHmac('sha256', 's').update(body).digest('hex')}`;
  assert.equal(verifyWebhookSignature('s', body, signature), true);
  assert.equal(verifyWebhookSignature('s', body, 'sha256=00'), false);
  assert.equal(feature.handleWebhook({ body, signature: 'sha256=00', event: 'push' }), 401);
  assert.equal(feature.handleWebhook({ body, signature, event: 'ping' }), 204);

  const requestCount = requests.length;
  assert.equal(feature.handleWebhook({ body, signature, event: 'push' }), 204);
  assert.equal(requests.length, requestCount + 1);
  await feature.poll();
});

test('shortens commit messages to the first line', () => {
  assert.equal(firstLine('Update\n\nlong body'), 'Update');
  assert.equal(firstLine('x'.repeat(150)).length, 100);
});
