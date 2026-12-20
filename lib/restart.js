// Exit code that tells scripts/supervisor.js (npm start) to start the bot again.
export const RESTART_EXIT_CODE = 75;

// How this process can be restarted after /update: by the npm start supervisor, by pm2,
// or not at all (started with plain `node app.js`).
export function detectRestartMode(env = process.env) {
  if (env.MACINKA_SUPERVISED === '1') return 'supervisor';
  if (env.pm_id !== undefined) return 'pm2';
  return null;
}
