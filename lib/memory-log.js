export function logMemoryUsage() {
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  const toMegabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  console.log(
    `Memory usage: RSS ${toMegabytes(rss)} MB, heap ${toMegabytes(heapUsed)} / ${toMegabytes(heapTotal)} MB`
  );
}
