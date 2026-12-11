export function getMemoryUsageMessage() {
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  return `Memory usage: RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB`;
}

export function logMemoryUsage() {
  console.log(getMemoryUsageMessage());
}
