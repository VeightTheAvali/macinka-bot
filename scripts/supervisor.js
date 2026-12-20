// `npm start` runs the bot through this script so /update can restart it: the bot exits
// with RESTART_EXIT_CODE after pulling new code and this starts it again, or with
// RESTART_WITH_NGROK_EXIT_CODE to also restart ngrok first. Any other exit ends the
// supervisor with the same code, just like running `node app.js` directly.
import 'dotenv/config';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RESTART_EXIT_CODE, RESTART_WITH_NGROK_EXIT_CODE } from '../lib/restart.js';

const appPath = fileURLToPath(new URL('../app.js', import.meta.url));
const localNgrok = fileURLToPath(new URL('../ngrok.exe', import.meta.url));
let child;
let ngrok;
let stopping = false;

function ngrokCommand() {
  if (process.env.NGROK_PATH) return process.env.NGROK_PATH;
  if (process.platform === 'win32' && existsSync(localNgrok)) return localNgrok;
  return 'ngrok';
}

function ngrokArgs() {
  if (process.env.NGROK_ARGS) return process.env.NGROK_ARGS.split(/\s+/).filter(Boolean);
  const domain = process.env.NGROK_DOMAIN ? ['--domain', process.env.NGROK_DOMAIN] : [];
  return ['http', String(process.env.PORT || 3000), ...domain];
}

function stopAllNgrok() {
  if (ngrok?.exitCode === null) ngrok.kill();
  // Also stop an ngrok started some other way (for example by a start script), because
  // a free ngrok account allows only one tunnel at a time.
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/IM', 'ngrok.exe', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      execFileSync('pkill', ['-x', 'ngrok'], { stdio: 'ignore' });
    }
  } catch {
    // No ngrok was running.
  }
}

async function restartNgrok() {
  stopAllNgrok();
  await new Promise(resolve => setTimeout(resolve, 1_000));
  const command = ngrokCommand();
  const args = ngrokArgs();
  console.log(`[supervisor] Starting ngrok: ${command} ${args.join(' ')}`);
  ngrok = spawn(command, args, { stdio: 'ignore', windowsHide: true });
  ngrok.on('error', error => {
    console.error(`[supervisor] Could not start ngrok (${command}): ${error.message}`);
  });
  ngrok.on('exit', code => {
    if (!stopping) console.log(`[supervisor] ngrok exited with code ${code}.`);
  });
  // Give the tunnel a moment so the bot can read its URL once it is back.
  await new Promise(resolve => setTimeout(resolve, 2_000));
}

function start(extraEnv = {}) {
  child = spawn(process.execPath, [...process.execArgv, appPath, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, MACINKA_SUPERVISED: '1', ...extraEnv },
  });
  child.on('exit', (code, signal) => {
    if (!stopping && code === RESTART_WITH_NGROK_EXIT_CODE) {
      console.log('[supervisor] Restarting ngrok and the bot with the updated code...');
      void restartNgrok().then(() => start());
      return;
    }
    if (!stopping && code === RESTART_EXIT_CODE) {
      console.log('[supervisor] Restarting the bot with the updated code...');
      setTimeout(() => start(), 1_000);
      return;
    }
    process.exit(code ?? (signal ? 1 : 0));
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
    // On Windows, Ctrl+C already reaches the bot through the shared console, and
    // child.kill() there would end it without its clean shutdown.
    if (process.platform !== 'win32' && child?.exitCode === null) child.kill(signal);
  });
}

// Stop the ngrok this supervisor started when it ends.
process.on('exit', () => {
  if (ngrok?.exitCode === null) ngrok.kill();
});

start();
