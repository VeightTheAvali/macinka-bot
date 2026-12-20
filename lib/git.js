import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The bot's own checkout, whatever folder it was started from.
export const REPO_DIR = fileURLToPath(new URL('..', import.meta.url));

const DEFAULT_TIMEOUT_MS = 60_000;

// Lets git use GITHUB_TOKEN for https://github.com remotes without storing it anywhere,
// for hosts whose git has no saved credentials for the private repository.
export function githubTokenEnv(token) {
  if (!token) return {};
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

export function runGit(args, { cwd = REPO_DIR, timeout = DEFAULT_TIMEOUT_MS, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd,
      timeout,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      // Never wait for a password prompt nobody can answer.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...env },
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

// The commit this checkout is on, or null when git or the repository is missing.
export async function readGitVersion({ cwd, run = runGit } = {}) {
  try {
    const { stdout } = await run(['log', '-1', '--format=%H%n%h%n%cI%n%s'], { cwd, timeout: 10_000 });
    const [commit, shortCommit, committedAt, ...subject] = stdout.split('\n');
    let branch = null;
    try {
      branch = (await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 10_000 })).stdout || null;
    } catch {
      branch = null;
    }
    let dirty = false;
    try {
      dirty = Boolean((await run(['status', '--porcelain', '--untracked-files=no'], { cwd, timeout: 10_000 })).stdout);
    } catch {
      dirty = false;
    }
    return { commit, shortCommit, committedAt, subject: subject.join('\n'), branch, dirty };
  } catch {
    return null;
  }
}

export function formatVersion(version) {
  if (!version) return 'unknown (not a git checkout)';
  const branch = version.branch && version.branch !== 'HEAD' ? ` on ${version.branch}` : '';
  const dirty = version.dirty ? ' + local changes' : '';
  return `\`${version.shortCommit}\`${branch}${dirty}: ${version.subject}`;
}
