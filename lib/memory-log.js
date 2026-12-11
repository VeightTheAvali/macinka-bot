import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function getLibreTranslateMemoryBytes() {
  if (process.platform === 'win32') {
    const script = "$processes = Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq 'libretranslate.exe' -or ($_.Name -match '^python(w)?\\.exe$' -and $_.CommandLine -match 'libretranslate') }; if ($processes) { ($processes | Measure-Object -Property WorkingSetSize -Sum).Sum }";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 5_000, windowsHide: true }
    );
    const bytes = Number(stdout.trim());
    return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
  }

  const { stdout } = await execFileAsync(
    'ps',
    ['-eo', 'comm=,rss=,args='],
    { timeout: 5_000 }
  );
  const bytes = stdout.split(/\r?\n/).reduce((total, line) => {
    const match = line.trim().match(/^(\S+)\s+(\d+)\s+(.+)$/);
    if (!match) return total;

    const [, processName, residentKilobytes, commandLine] = match;
    const name = processName.toLowerCase();
    const isLibreTranslate = name.includes('libretranslate')
      || (name.startsWith('python') && commandLine.toLowerCase().includes('libretranslate'));
    return isLibreTranslate ? total + Number(residentKilobytes) * 1024 : total;
  }, 0);

  return bytes > 0 ? bytes : null;
}

export function formatMemoryUsageMessage({ rss, heapUsed, heapTotal }, libreTranslateRss) {
  const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  const libreTranslateUsage = libreTranslateRss === null
    ? 'not detected'
    : `${toMegabytes(libreTranslateRss)} MB`;
  const totalRss = rss + (libreTranslateRss || 0);
  const totalUsage = `${toMegabytes(totalRss)} MB${libreTranslateRss === null ? ' (bot only)' : ''}`;
  return `Memory usage: bot RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB, LibreTranslate RSS ${libreTranslateUsage}, total: ${totalUsage}`;
}

export async function getMemoryUsageMessage() {
  const [memory, libreTranslateRss] = await Promise.all([
    Promise.resolve(process.memoryUsage()),
    getLibreTranslateMemoryBytes(),
  ]);
  return formatMemoryUsageMessage(memory, libreTranslateRss);
}

export async function logMemoryUsage() {
  console.log(await getMemoryUsageMessage());
}
