import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MessageFlags, Routes, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { isDeveloper, replyNotDeveloper } from '../../lib/developers.js';
import { REPO_DIR, githubTokenEnv, runGit } from '../../lib/git.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { detectRestartMode } from '../../lib/restart.js';

const PENDING_PATH = '.bot-update-pending.json';
// Interaction tokens stop working after 15 minutes.
const REPLY_TOKEN_MS = 14 * 60_000;
const MAX_LISTED_COMMITS = 10;
const NPM_TIMEOUT_MS = 5 * 60_000;

export const updateCommand = new SlashCommandBuilder()
  .setName('update')
  .setDescription('Developers: pull the latest code from GitHub and restart the bot')
  .addStringOption(option => option
    .setName('restart')
    .setDescription('How to restart (also restarts when there is nothing new to pull)')
    .addChoices(
      { name: 'Restart with ngrok', value: 'with-ngrok' },
      { name: 'Restart without ngrok', value: 'without-ngrok' },
    ));

const NGROK_API_URL = 'http://127.0.0.1:4040/api/tunnels';

// The public URL of the ngrok tunnel running on this machine, or null when there is none.
export async function readNgrokUrl({ fetchImpl = fetch, attempts = 10, delayMs = 1_000 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchImpl(NGROK_API_URL, { signal: AbortSignal.timeout(3_000) });
      if (response.ok) {
        const { tunnels = [] } = await response.json();
        const tunnel = tunnels.find(item => item.public_url?.startsWith('https://')) ?? tunnels[0];
        if (tunnel?.public_url) return tunnel.public_url;
      }
    } catch {
      // ngrok is not up yet.
    }
    if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  return null;
}

function runCommand(command, args, { cwd = REPO_DIR, timeout = NPM_TIMEOUT_MS, shell = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      cwd,
      timeout,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      shell,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = String(stdout ?? '');
        error.stderr = String(stderr ?? '');
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout).trim(), stderr: String(stderr).trim() });
    });
  });
}

function defaultNpmInstall(cwd) {
  // npm is npm.cmd on Windows, which only runs through a shell. node must not go through
  // one: its path (C:\Program Files\nodejs) has a space in it.
  return runCommand('npm', ['install', '--no-audit', '--no-fund'], { cwd, shell: process.platform === 'win32' });
}

function defaultCheckSyntax(file) {
  return runCommand(process.execPath, ['--check', file], { timeout: 30_000 });
}

function errorOutput(error) {
  const text = [error.stderr, error.stdout, error.message].find(value => value && String(value).trim());
  return String(text ?? error).trim().slice(0, 900);
}

function codeBlock(text) {
  return `\`\`\`\n${text.replaceAll('```', "'''")}\n\`\`\``;
}

export class UpdateError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

// Pulls new commits for the current branch. Returns what changed; throws UpdateError with a
// message for Discord when something stops the update.
export async function pullLatest({
  repoDir = REPO_DIR,
  git = (args, options = {}) => runGit(args, { cwd: repoDir, ...options }),
  npmInstall = () => defaultNpmInstall(repoDir),
  checkSyntax = defaultCheckSyntax,
  token = process.env.GITHUB_TOKEN,
  fileExists = existsSync,
} = {}) {
  const head = async () => (await git(['rev-parse', '--short', 'HEAD'])).stdout;
  const from = await head();

  let authEnv = {};
  try {
    await git(['fetch', '--quiet']);
  } catch (error) {
    if (!token) throw new UpdateError('Could not fetch from GitHub.', errorOutput(error));
    authEnv = githubTokenEnv(token);
    try {
      await git(['fetch', '--quiet'], { env: authEnv });
    } catch (retryError) {
      throw new UpdateError('Could not fetch from GitHub, also not with GITHUB_TOKEN.', errorOutput(retryError));
    }
  }

  let upstream;
  try {
    upstream = (await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).stdout;
  } catch (error) {
    throw new UpdateError('This checkout has no upstream branch to pull from.', errorOutput(error));
  }

  const behind = Number((await git(['rev-list', '--count', 'HEAD..@{u}'])).stdout);
  if (behind === 0) return { from, to: from, upstream, commits: [], changedFiles: [], installed: false };

  try {
    await git(['merge', '--ff-only', '--quiet', '@{u}']);
  } catch (error) {
    throw new UpdateError(
      `Could not fast-forward to ${upstream}. The host probably has local commits or changed files in the way; nothing was changed.`,
      errorOutput(error),
    );
  }

  const to = await head();
  const log = (await git(['log', '--format=%h %s', `${from}..${to}`])).stdout;
  const commits = log ? log.split('\n') : [];
  const diff = (await git(['diff', '--name-only', from, to])).stdout;
  const changedFiles = diff ? diff.split('\n') : [];
  const result = { from, to, upstream, commits, changedFiles, installed: false };

  if (changedFiles.some(file => file === 'package.json' || file === 'package-lock.json')) {
    try {
      await npmInstall();
      result.installed = true;
    } catch (error) {
      throw new UpdateError(
        `Pulled ${from} → ${to}, but npm install failed, so the bot keeps running the old code. Fix it and run /update with a restart option.`,
        errorOutput(error),
      );
    }
  }

  for (const file of changedFiles.filter(name => /\.(c|m)?js$/.test(name))) {
    const fullPath = path.join(repoDir, file);
    if (!fileExists(fullPath)) continue;
    try {
      await checkSyntax(fullPath);
    } catch (error) {
      throw new UpdateError(
        `Pulled ${from} → ${to}, but ${file} does not parse, so the bot keeps running the old code instead of crashing.`,
        errorOutput(error),
      );
    }
  }

  return result;
}

export function describeUpdate(result) {
  if (!result.commits.length) return `Already up to date with ${result.upstream} at \`${result.from}\`.`;
  const shown = result.commits.slice(0, MAX_LISTED_COMMITS).map(line => `• \`${line.slice(0, 120)}\``);
  if (result.commits.length > MAX_LISTED_COMMITS) shown.push(`…and ${result.commits.length - MAX_LISTED_COMMITS} more.`);
  return [
    `⬇️ Pulled ${result.commits.length} ${result.commits.length === 1 ? 'commit' : 'commits'} from ${result.upstream} (\`${result.from}\` → \`${result.to}\`):`,
    ...shown,
    ...(result.installed ? ['Ran npm install because the dependencies changed.'] : []),
  ].join('\n');
}

export function createSelfUpdateFeature(client, {
  requestRestart,
  notify = async () => {},
  restartMode = detectRestartMode(),
  pull = options => pullLatest(options),
  currentCommit = async () => (await runGit(['rev-parse', '--short', 'HEAD'])).stdout,
  ngrokUrl = () => readNgrokUrl(),
  statePath = PENDING_PATH,
  now = () => new Date(),
} = {}) {
  let busy = false;

  async function runUpdate(interaction) {
    if (!isDeveloper(interaction)) {
      await replyNotDeveloper(interaction);
      return;
    }
    if (busy) {
      await interaction.reply({ content: 'An update is already running.', flags: MessageFlags.Ephemeral });
      return;
    }

    busy = true;
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const restartChoice = interaction.options.getString('restart');
      const forceRestart = Boolean(restartChoice);
      const withNgrok = restartChoice === 'with-ngrok';

      let result;
      try {
        result = await pull();
      } catch (error) {
        if (!(error instanceof UpdateError)) throw error;
        await interaction.editReply({
          content: `❌ ${error.message}${error.details ? `\n${codeBlock(error.details)}` : ''}`,
        });
        return;
      }

      const summary = describeUpdate(result);
      if (!result.commits.length && !forceRestart) {
        await interaction.editReply({ content: `${summary} Nothing to restart; pick a \`restart\` option to restart anyway.` });
        return;
      }

      if (withNgrok && restartMode === 'pm2') {
        await interaction.editReply({
          content: `${summary}\n⚠️ Restarting ngrok only works when the bot runs through \`npm start\`, not pm2. Use "Restart without ngrok" and restart ngrok by hand.`,
        });
        return;
      }

      if (!restartMode || typeof requestRestart !== 'function') {
        await interaction.editReply({
          content: `${summary}\n⚠️ This bot was not started with \`npm start\` (or pm2), so it cannot restart itself. Restart it by hand to run the new code.`,
        });
        return;
      }

      await writeJsonState(statePath, {
        applicationId: interaction.applicationId,
        token: interaction.token,
        summary,
        from: result.from,
        to: result.to,
        requestedBy: interaction.user?.id ?? null,
        requestedAt: now().toISOString(),
        withNgrok,
      });
      const how = withNgrok ? 'Restarting ngrok and the bot now' : 'Restarting now';
      await interaction.editReply({ content: `${summary}\n🔄 ${how}. This message changes once the bot is back.` });
      await notify(`🔄 <@${interaction.user?.id}> ran /update: \`${result.from}\` → \`${result.to}\`${result.commits.length ? ` (${result.commits.length} new)` : ' (restart only)'}. Restarting${withNgrok ? ' with ngrok' : ''}.`)
        .catch(error => console.error('Failed to announce /update:', error));
      console.log(`Restarting after /update (${result.from} -> ${result.to}).`);
      await requestRestart({ withNgrok });
    } finally {
      busy = false;
    }
  }

  // After a restart from /update, edit the original reply and say the bot is back.
  async function reportRestart() {
    const pending = await readJsonState(statePath);
    if (!pending?.requestedAt) return;
    await writeJsonState(statePath, {});

    let running = pending.to;
    try {
      running = await currentCommit();
    } catch {
      // Keep the commit /update pulled.
    }
    const tookSeconds = Math.max(0, Math.round((now().getTime() - Date.parse(pending.requestedAt)) / 1000));
    let back = running === pending.to
      ? `✅ Back online on \`${running}\` after ${tookSeconds}s.`
      : `⚠️ Back online after ${tookSeconds}s, but running \`${running}\` instead of \`${pending.to}\`.`;

    if (pending.withNgrok) {
      const url = await ngrokUrl().catch(() => null);
      back += url
        ? `\n🌐 ngrok restarted: ${url}`
        : '\n⚠️ ngrok did not come back up. Check NGROK_PATH and the ngrok login on the host.';
    }

    await notify(back).catch(error => console.error('Failed to announce the restart:', error));
    if (now().getTime() - Date.parse(pending.requestedAt) > REPLY_TOKEN_MS) return;
    await client.rest.patch(Routes.webhookMessage(pending.applicationId, pending.token), {
      body: { content: `${pending.summary}\n${back}` },
      auth: false,
    });
  }

  async function initialize() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Update command registration');
    await channel.guild.commands.create(updateCommand.toJSON());
    await reportRestart().catch(error => {
      console.error('Failed to report the restart after /update:', error);
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== updateCommand.name) return;
    console.log('Received /update.');
    void runUpdate(interaction).catch(error => {
      console.error('Failed to run /update:', error);
      void interaction.editReply?.({ content: `❌ /update failed: ${error.message}` }).catch(() => {});
    });
  }

  return { initialize, handleInteraction, reportRestart };
}
