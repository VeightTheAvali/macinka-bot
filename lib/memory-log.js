const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);

export function formatMemoryUsageMessage({ rss, heapUsed, heapTotal }) {
  return `Memory usage: bot RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB`;
}

// previous is the last posted reading (null when nothing was posted yet), so slow growth still adds up.
export function shouldReportMemory(previous, current, thresholdBytes) {
  if (!previous) return true;
  return Math.abs(current.rss - previous.rss) >= thresholdBytes
    || Math.abs(current.heapUsed - previous.heapUsed) >= thresholdBytes;
}

export function formatMemoryChangeMessage(previous, current) {
  const describe = key => {
    const before = toMegabytes(previous[key]);
    const after = toMegabytes(current[key]);
    const delta = Number(after) - Number(before);
    return `${before} → ${after} MB (${delta < 0 ? '-' : '+'}${Math.abs(delta).toFixed(1)})`;
  };
  return `Memory usage changed: bot RSS ${describe('rss')}, heap ${describe('heapUsed')}`;
}

export async function getMemoryUsageMessage() {
  return formatMemoryUsageMessage(process.memoryUsage());
}

export async function logMemoryUsage() {
  console.log(await getMemoryUsageMessage());
}
