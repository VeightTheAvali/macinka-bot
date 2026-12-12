import { spawn } from 'node:child_process';

let cachedPath;

// FFMPEG_PATH in .env wins, then the ffmpeg-static package, then ffmpeg installed on the system.
export async function resolveFfmpegPath() {
  if (cachedPath) return cachedPath;
  if (process.env.FFMPEG_PATH) {
    cachedPath = process.env.FFMPEG_PATH;
  } else {
    try {
      cachedPath = (await import('ffmpeg-static')).default || 'ffmpeg';
    } catch {
      cachedPath = 'ffmpeg';
    }
  }
  return cachedPath;
}

export async function runFfmpeg(args, { timeoutMs = 120_000 } = {}) {
  const ffmpegPath = await resolveFfmpegPath();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg took too long and was stopped.'));
    }, timeoutMs);
    child.on('error', error => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT'
        ? new Error('ffmpeg is not installed. Run npm install, or set FFMPEG_PATH in .env.')
        : error);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(Object.assign(new Error(`ffmpeg failed (exit ${code}).`), { stderr }));
    });
  });
}
