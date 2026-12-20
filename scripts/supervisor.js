// `npm start` runs the bot through this script so /update can restart it: the bot exits
// with RESTART_EXIT_CODE after pulling new code and this starts it again. Any other exit
// ends the supervisor with the same code, just like running `node app.js` directly.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RESTART_EXIT_CODE } from '../lib/restart.js';

const appPath = fileURLToPath(new URL('../app.js', import.meta.url));
let child;
let stopping = false;

function start() {
  child = spawn(process.execPath, [...process.execArgv, appPath, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, MACINKA_SUPERVISED: '1' },
  });
  child.on('exit', (code, signal) => {
    if (code === RESTART_EXIT_CODE && !stopping) {
      console.log('[supervisor] Restarting the bot with the updated code...');
      setTimeout(start, 1_000);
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

start();
