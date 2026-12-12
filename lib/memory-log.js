export function formatMemoryUsageMessage({ rss, heapUsed, heapTotal }) {
  const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  return `Memory usage: bot RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB`;
}

export async function getMemoryUsageMessage() {
  return formatMemoryUsageMessage(process.memoryUsage());
}

export async function logMemoryUsage() {
  console.log(await getMemoryUsageMessage());
}
