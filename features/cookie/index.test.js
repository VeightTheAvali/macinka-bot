import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCookieFeature, loadFortunes, luckyNumbers, pickFortune } from './index.js';

test('the bundled fortune list loads and has no duplicates', () => {
  const fortunes = loadFortunes();
  assert.ok(fortunes.length >= 100);
  assert.equal(new Set(fortunes).size, fortunes.length);
});

test('a recently drawn fortune is not picked again while others remain', () => {
  assert.equal(pickFortune(['a', 'b', 'c'], ['a', 'b'], () => 0), 'c');
  assert.equal(pickFortune(['a'], ['a'], () => 0.99), 'a');
});

test('lucky numbers are six different sorted numbers from 1 to 49', () => {
  let seed = 0;
  const numbers = luckyNumbers(() => ((seed += 0.37) % 1));
  assert.equal(numbers.length, 6);
  assert.equal(new Set(numbers).size, 6);
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));
  assert.ok(numbers.every(n => n >= 1 && n <= 49));
});

test('opening cookies cycles through the list without repeats', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'cookie-')), 'fortunes.json');
  writeFileSync(path, JSON.stringify(['one', 'two', 'three', 'two', ' ']));
  const feature = createCookieFeature(null, { fortunesPath: path });
  const seen = [1, 2].map(() => feature.openCookie({ username: 'v' }).data.description);
  assert.notEqual(seen[0], seen[1]);
  const embed = feature.openCookie({ username: 'v', displayName: 'Vojtech' }).data;
  assert.equal(embed.footer.text, 'Opened by Vojtech');
  assert.match(embed.description, /^\*(one|two|three)\*$/);
});
