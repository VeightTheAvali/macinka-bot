import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ChannelType } from 'discord.js';
import { createGithubUpdatesFeature, firstLine } from './index.js';

const actor = { login: 'VojtechLahola', display_login: 'VojtechLahola', avatar_url: 'https://avatars.example/v' };

function pushEvent(id, before, head, extra = {}) {
  return { id, type: 'PushEvent', actor, created_at: '2026-12-12T15:00:00Z', payload: { ref: 'refs/heads/main', before, head, ...extra } };
}

function commit(sha, message, login = 'VojtechLahola') {
  return { sha, html_url: `https://github.com/r/commit/${sha}`, author: { login }, commit: { message, author: { name: login } } };
}

function setup(events, { state } = {}) {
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
  const requests = [];
  const fetchImpl = async url => {
    requests.push(url);
    const json = url.includes('/events') ? events
      : url.includes('/compare/') ? { commits: [commit('aaaaaaa1111', 'feat: furdle\n\nbody'), commit('bbbbbbb2222', 'fix: names', 'VeightTheAvali')] }
        : commit(url.split('/').pop(), 'first commit');
    return { ok: true, status: 200, headers: new Map(), json: async () => json };
  };
  const feature = createGithubUpdatesFeature(client, { token: 't', repo: 'o/r', statePath, fetchImpl });
  return { feature, sent, statePath, requests };
}

test('first run only remembers the newest event', async () => {
  const { feature, sent, statePath } = setup([pushEvent('100', 'a'.repeat(40), 'b'.repeat(40))]);
  await feature.poll();
  assert.equal(sent.length, 0);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).lastEventId, '100');
});

test('posts new pushes with the pusher and their commits', async () => {
  const events = [
    pushEvent('102', 'c'.repeat(40), 'd'.repeat(40)),
    { id: '101', type: 'WatchEvent', actor },
    pushEvent('99', 'e'.repeat(40), 'f'.repeat(40)),
  ];
  const { feature, sent, statePath } = setup(events, { state: { lastEventId: '100' } });
  await feature.poll();

  assert.equal(sent.length, 1);
  const embed = sent[0].embeds[0].data;
  assert.equal(embed.author.name, 'VojtechLahola pushed');
  assert.equal(embed.title, '2 new commits to main');
  assert.match(embed.description, /`aaaaaaa`\]\(\S+\) feat: furdle\n/);
  assert.match(embed.description, /`bbbbbbb`\]\(\S+\) fix: names - VeightTheAvali/);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).lastEventId, '102');
});

test('a new branch shows its head commit; branch deletions are skipped', async () => {
  const events = [
    pushEvent('201', '0'.repeat(40), '1234567abc'),
    pushEvent('202', 'a'.repeat(40), '0'.repeat(40)),
  ];
  const { feature, sent } = setup(events, { state: { lastEventId: '200' } });
  await feature.poll();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].data.title, '1 new commit to main');
});

test('shortens commit messages to the first line', () => {
  assert.equal(firstLine('Update\n\nlong body'), 'Update');
  assert.equal(firstLine('x'.repeat(150)).length, 100);
});
