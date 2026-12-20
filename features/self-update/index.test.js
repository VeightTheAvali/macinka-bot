import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createSelfUpdateFeature, describeUpdate, pullLatest, readNgrokUrl, UpdateError } from './index.js';

function sh(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim();
}

async function makeRepos() {
  const root = await mkdtemp(path.join(tmpdir(), 'self-update-'));
  const origin = path.join(root, 'origin.git');
  const host = path.join(root, 'host');
  const dev = path.join(root, 'dev');
  sh(root, 'init', '-q', '--bare', '-b', 'main', origin);
  // Pin line endings so a machine with core.autocrlf=true (Windows) checks out the same bytes.
  sh(root, 'clone', '-q', '-c', 'core.autocrlf=false', origin, dev);
  await writeFile(path.join(dev, 'app.js'), 'console.log(1);\n');
  sh(dev, 'add', '.');
  sh(dev, 'commit', '-qm', 'first');
  sh(dev, 'push', '-q', 'origin', 'HEAD:main');
  sh(root, 'clone', '-q', '-c', 'core.autocrlf=false', origin, host);
  return { origin, host, dev };
}

async function pushCommit(dev, file, content, message) {
  await writeFile(path.join(dev, file), content);
  sh(dev, 'add', '.');
  sh(dev, 'commit', '-qm', message);
  sh(dev, 'push', '-q', 'origin', 'HEAD:main');
}

test('pulls new commits with real git and installs when dependencies change', async () => {
  const { host, dev } = await makeRepos();
  assert.deepEqual((await pullLatest({ repoDir: host, token: '' })).commits, []);

  await pushCommit(dev, 'app.js', 'console.log(2);\n', 'feat: two');
  await pushCommit(dev, 'package.json', '{}\n', 'chore: deps');
  let installs = 0;
  const result = await pullLatest({ repoDir: host, token: '', npmInstall: async () => { installs += 1; } });

  assert.equal(result.commits.length, 2);
  assert.match(result.commits[0], / chore: deps$/);
  assert.deepEqual(result.changedFiles.sort(), ['app.js', 'package.json']);
  assert.equal(installs, 1);
  assert.equal(result.installed, true);
  assert.equal(await readFile(path.join(host, 'app.js'), 'utf8'), 'console.log(2);\n');
  assert.match(describeUpdate(result), /Pulled 2 commits from origin\/main/);
});

test('refuses to restart into code that does not parse', async () => {
  const { host, dev } = await makeRepos();
  await pushCommit(dev, 'app.js', 'console.log(;\n', 'fix: oops');
  await assert.rejects(pullLatest({ repoDir: host, token: '' }), error => (
    error instanceof UpdateError && /does not parse/.test(error.message)
  ));
});

test('stops without changing anything when local changes block the pull', async () => {
  const { host, dev } = await makeRepos();
  await writeFile(path.join(host, 'app.js'), 'console.log("local");\n');
  await pushCommit(dev, 'app.js', 'console.log(3);\n', 'feat: three');
  await assert.rejects(pullLatest({ repoDir: host, token: '' }), error => (
    error instanceof UpdateError && /Could not fast-forward/.test(error.message)
  ));
  assert.equal(await readFile(path.join(host, 'app.js'), 'utf8'), 'console.log("local");\n');
});

test('retries the fetch with GITHUB_TOKEN when plain git has no access', async () => {
  const calls = [];
  const git = async (args, options = {}) => {
    calls.push([args[0], options.env?.GIT_CONFIG_KEY_0 ?? null]);
    if (args[0] === 'fetch' && !options.env) throw Object.assign(new Error('auth'), { stderr: 'Authentication failed' });
    if (args[0] === 'fetch') return { stdout: '' };
    if (args[0] === 'rev-parse' && args.includes('@{u}')) return { stdout: 'origin/main' };
    if (args[0] === 'rev-parse') return { stdout: 'abc1234' };
    if (args[0] === 'rev-list') return { stdout: '0' };
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  const result = await pullLatest({ git, token: 'secret' });
  assert.equal(result.upstream, 'origin/main');
  assert.deepEqual(calls.filter(([command]) => command === 'fetch'), [
    ['fetch', null],
    ['fetch', 'http.https://github.com/.extraheader'],
  ]);
});


function interaction({ developer = true, restart = null } = {}) {
  const calls = [];
  return {
    calls,
    commandName: 'update',
    applicationId: 'app-1',
    token: 'interaction-token',
    user: { id: 'dev-1' },
    isChatInputCommand: () => true,
    inCachedGuild: () => true,
    member: { roles: { cache: [{ name: developer ? 'Developer' : 'Member' }] } },
    options: { getString: () => restart },
    reply: async payload => { calls.push(['reply', payload]); },
    deferReply: async payload => { calls.push(['defer', payload]); },
    editReply: async payload => { calls.push(['edit', payload]); },
  };
}

const PULLED = {
  from: 'aaa1111',
  to: 'bbb2222',
  upstream: 'origin/main',
  commits: ['bbb2222 feat: new thing'],
  changedFiles: ['app.js'],
  installed: false,
};

// Waits until check() passes, for slower machines where the file writes take longer.
async function waitFor(check, timeoutMs = 5_000) {
  const started = Date.now();
  for (;;) {
    try {
      return check();
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise(resolve => setImmediate(resolve));
}

test('/update pulls, restarts and reports back after the restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'self-update-state-'));
  const statePath = path.join(directory, '.bot-update-pending.json');
  const notes = [];
  let restarts = 0;
  const restartOptions = [];
  let clock = new Date('2026-12-20T20:00:00Z');
  const feature = createSelfUpdateFeature({}, {
    restartMode: 'supervisor',
    requestRestart: async options => { restarts += 1; restartOptions.push(options); },
    notify: async content => { notes.push(content); },
    pull: async () => PULLED,
    statePath,
    now: () => clock,
  });

  const request = interaction();
  feature.handleInteraction(request);
  await waitFor(() => assert.equal(restarts, 1));
  assert.match(request.calls.at(-1)[1].content, /Pulled 1 commit.*\n.*feat: new thing.*\n🔄 Restarting now/s);
  assert.match(notes[0], /<@dev-1> ran \/update: `aaa1111` → `bbb2222`/);
  assert.deepEqual(restartOptions, [{ withNgrok: false }]);

  // The next process finds the pending note and edits the original reply.
  clock = new Date('2026-12-20T20:00:12Z');
  const patches = [];
  const restarted = createSelfUpdateFeature({ rest: { patch: async (route, options) => { patches.push([route, options]); } } }, {
    notify: async content => { notes.push(content); },
    currentCommit: async () => 'bbb2222',
    statePath,
    now: () => clock,
  });
  await restarted.reportRestart();
  assert.equal(patches[0][0], '/webhooks/app-1/interaction-token/messages/@original');
  assert.match(patches[0][1].body.content, /✅ Back online on `bbb2222` after 12s\.$/);
  assert.equal(notes.at(-1), '✅ Back online on `bbb2222` after 12s.');

  await restarted.reportRestart();
  assert.equal(patches.length, 1);
});

test('/update does not restart when nothing is new or it cannot restart itself', async () => {
  let restarts = 0;
  const upToDate = createSelfUpdateFeature({}, {
    restartMode: 'supervisor',
    requestRestart: async () => { restarts += 1; },
    pull: async () => ({ ...PULLED, to: PULLED.from, commits: [], changedFiles: [] }),
  });
  const first = interaction();
  upToDate.handleInteraction(first);
  await settle();
  assert.match(first.calls.at(-1)[1].content, /Already up to date/);

  const unsupervised = createSelfUpdateFeature({}, {
    restartMode: null,
    requestRestart: async () => { restarts += 1; },
    pull: async () => PULLED,
  });
  const second = interaction();
  unsupervised.handleInteraction(second);
  await settle();
  assert.match(second.calls.at(-1)[1].content, /cannot restart itself/);
  assert.equal(restarts, 0);

  const third = interaction({ developer: false });
  unsupervised.handleInteraction(third);
  await settle();
  assert.match(third.calls[0][1].content, /Developer role/);
});

test('shows why an update failed', async () => {
  const feature = createSelfUpdateFeature({}, {
    restartMode: 'supervisor',
    requestRestart: async () => {},
    pull: async () => { throw new UpdateError('Could not fetch from GitHub.', 'fatal: Authentication failed'); },
  });
  const request = interaction();
  feature.handleInteraction(request);
  await settle();
  assert.match(request.calls.at(-1)[1].content, /❌ Could not fetch from GitHub\.\n```\nfatal: Authentication failed\n```/);
});

test('"Restart with ngrok" restarts ngrok too and posts its new URL', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'self-update-ngrok-'));
  const statePath = path.join(directory, '.bot-update-pending.json');
  const notes = [];
  const restartOptions = [];
  const clock = new Date('2026-12-20T20:00:00Z');
  const feature = createSelfUpdateFeature({}, {
    restartMode: 'supervisor',
    requestRestart: async options => { restartOptions.push(options); },
    notify: async content => { notes.push(content); },
    pull: async () => ({ ...PULLED, to: PULLED.from, commits: [], changedFiles: [] }),
    statePath,
    now: () => clock,
  });
  const request = interaction({ restart: 'with-ngrok' });
  feature.handleInteraction(request);
  await waitFor(() => assert.deepEqual(restartOptions, [{ withNgrok: true }]));
  assert.match(request.calls.at(-1)[1].content, /Restarting ngrok and the bot now/);
  assert.match(notes[0], /\(restart only\)\. Restarting with ngrok\./);

  const patches = [];
  const restarted = createSelfUpdateFeature({ rest: { patch: async (route, options) => { patches.push(options); } } }, {
    notify: async content => { notes.push(content); },
    currentCommit: async () => PULLED.from,
    ngrokUrl: async () => 'https://example.ngrok-free.app',
    statePath,
    now: () => clock,
  });
  await restarted.reportRestart();
  assert.match(patches[0].body.content, /🌐 ngrok restarted: https:\/\/example\.ngrok-free\.app$/);
});

test('"Restart with ngrok" is refused under pm2, which cannot restart ngrok', async () => {
  let restarts = 0;
  const feature = createSelfUpdateFeature({}, {
    restartMode: 'pm2',
    requestRestart: async () => { restarts += 1; },
    pull: async () => PULLED,
  });
  const request = interaction({ restart: 'with-ngrok' });
  feature.handleInteraction(request);
  await settle();
  assert.match(request.calls.at(-1)[1].content, /only works when the bot runs through `npm start`/);
  assert.equal(restarts, 0);
});

test('reads the ngrok tunnel URL from its local API', async () => {
  const url = await readNgrokUrl({
    attempts: 2,
    delayMs: 1,
    fetchImpl: async () => ({ ok: true, json: async () => ({ tunnels: [{ public_url: 'http://x' }, { public_url: 'https://y.ngrok.app' }] }) }),
  });
  assert.equal(url, 'https://y.ngrok.app');
  assert.equal(await readNgrokUrl({ attempts: 2, delayMs: 1, fetchImpl: async () => { throw new Error('down'); } }), null);
});
