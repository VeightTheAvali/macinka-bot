import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMemoryUsageMessage } from './memory-log.js';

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
