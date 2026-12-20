import assert from 'node:assert/strict';
import test from 'node:test';
import { formatVersion, githubTokenEnv, readGitVersion } from './git.js';

test('reads the current commit through git', async () => {
  const calls = [];
  const run = async args => {
    calls.push(args[0]);
    if (args[0] === 'log') return { stdout: 'abc123full\nabc123\n2026-12-20T10:00:00+01:00\nfix: things' };
    if (args[0] === 'rev-parse') return { stdout: 'main' };
    return { stdout: ' M app.js' };
  };
  const version = await readGitVersion({ run });
  assert.deepEqual(version, {
    commit: 'abc123full',
    shortCommit: 'abc123',
    committedAt: '2026-12-20T10:00:00+01:00',
    subject: 'fix: things',
    branch: 'main',
    dirty: true,
  });
  assert.equal(formatVersion(version), '`abc123` on main + local changes: fix: things');
  assert.deepEqual(calls, ['log', 'rev-parse', 'status']);
});

test('returns null outside a git checkout', async () => {
  assert.equal(await readGitVersion({ run: async () => { throw new Error('not a git repository'); } }), null);
});

test('passes the GitHub token as an extra header only when one is set', () => {
  assert.deepEqual(githubTokenEnv(''), {});
  const env = githubTokenEnv('secret');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('x-access-token:secret').toString('base64')}`);
});
