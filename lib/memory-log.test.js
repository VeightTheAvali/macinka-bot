import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMemoryChangeMessage, formatMemoryUsageMessage, shouldReportMemory } from './memory-log.js';

const MB = 1024 * 1024;

test('formats bot resident memory in the usage report', () => {
  const report = formatMemoryUsageMessage({
    rss: 120 * 1024 * 1024,
    heapUsed: 20 * 1024 * 1024,
    heapTotal: 40 * 1024 * 1024,
  });

  assert.equal(
    report,
    'Memory usage: bot RSS 120.0 MB, heap 20.0 / 40.0 MB'
  );
});

test('reports the first reading, then only changes that reach the threshold', () => {
  const posted = { rss: 90 * MB, heapUsed: 30 * MB };
  const check = (rss, heapUsed) => (
    shouldReportMemory(posted, { rss: rss * MB, heapUsed: heapUsed * MB }, 25 * MB)
  );

  assert.equal(shouldReportMemory(null, posted, 25 * MB), true);
  assert.equal(check(90, 30), false);
  assert.equal(check(114, 6), false);
  assert.equal(check(115, 30), true);
  assert.equal(check(65, 30), true);
  assert.equal(check(90, 55), true);
  assert.equal(check(90, 5), true);
});

test('shows the direction and size of memory changes', () => {
  assert.equal(
    formatMemoryChangeMessage(
      { rss: 89.8 * MB, heapUsed: 61 * MB },
      { rss: 121.4 * MB, heapUsed: 27.9 * MB },
    ),
    'Memory usage changed: bot RSS 89.8 → 121.4 MB (+31.6), heap 61.0 → 27.9 MB (-33.1)',
  );
});
