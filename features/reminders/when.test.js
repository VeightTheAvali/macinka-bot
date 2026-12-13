import assert from 'node:assert/strict';
import test from 'node:test';
import { addLocalDays, parseWhen } from './when.js';

const TZ = 'Europe/Prague';
// Sunday 2026-12-13 12:10 in Prague (11:10 UTC).
const NOW = Date.UTC(2026, 11, 13, 11, 10);
const prague = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h - 1, mi); // CET = UTC+1 in winter

test('relative times', () => {
  assert.equal(parseWhen('10m', NOW, TZ), NOW + 600_000);
  assert.equal(parseWhen('in 2 hours 30 min', NOW, TZ), NOW + 9_000_000);
  assert.equal(parseWhen('1h30m', NOW, TZ), NOW + 5_400_000);
  assert.equal(parseWhen('1.5 days', NOW, TZ), NOW + 129_600_000);
  assert.equal(parseWhen('2 weeks', NOW, TZ), NOW + 1_209_600_000);
  assert.equal(parseWhen('10 bananas', NOW, TZ), null);
});

test('clock times are the next time the clock shows them', () => {
  assert.equal(parseWhen('18:30', NOW, TZ), prague(2026, 12, 13, 18, 30));
  assert.equal(parseWhen('9:00', NOW, TZ), prague(2026, 12, 14, 9, 0));
  assert.equal(parseWhen('6pm', NOW, TZ), prague(2026, 12, 13, 18, 0));
  assert.equal(parseWhen('12am', NOW, TZ), prague(2026, 12, 14, 0, 0));
  assert.equal(parseWhen('25:00', NOW, TZ), null);
  assert.equal(parseWhen('18', NOW, TZ), null);
});

test('named days', () => {
  assert.equal(parseWhen('tomorrow', NOW, TZ), prague(2026, 12, 14, 9, 0));
  assert.equal(parseWhen('tomorrow 17:45', NOW, TZ), prague(2026, 12, 14, 17, 45));
  assert.equal(parseWhen('tonight', NOW, TZ), prague(2026, 12, 13, 20, 0));
  assert.equal(parseWhen('friday 17:00', NOW, TZ), prague(2026, 12, 18, 17, 0));
  assert.equal(parseWhen('sunday 10:00', NOW, TZ), prague(2026, 12, 20, 10, 0));
  assert.equal(parseWhen('sunday 20:00', NOW, TZ), prague(2026, 12, 13, 20, 0));
});

test('dates, with Czech and ISO formats', () => {
  assert.equal(parseWhen('24.12. 18:00', NOW, TZ), prague(2026, 12, 24, 18, 0));
  assert.equal(parseWhen('24.12.2026', NOW, TZ), prague(2026, 12, 24, 9, 0));
  assert.equal(parseWhen('2027-01-05 7:30', NOW, TZ), prague(2027, 1, 5, 7, 30));
  assert.equal(parseWhen('1.1.', NOW, TZ), prague(2027, 1, 1, 9, 0));
  assert.equal(parseWhen('5/1/2027 at 8pm', NOW, TZ), prague(2027, 1, 5, 20, 0));
  assert.equal(parseWhen('31.2.2027', NOW, TZ), null);
  assert.equal(parseWhen('2026-12-01 10:00', NOW, TZ) < NOW, true);
});

test('summer time is handled', () => {
  // 1 July 2027 9:00 in Prague is 7:00 UTC (CEST = UTC+2).
  assert.equal(parseWhen('2027-07-01 9:00', NOW, TZ), Date.UTC(2027, 6, 1, 7, 0));
  // A daily reminder stays at 9:00 local time across the March change.
  const before = Date.UTC(2027, 2, 27, 8, 0); // 27 March 9:00 CET
  assert.equal(addLocalDays(before, 1, TZ), Date.UTC(2027, 2, 28, 7, 0));
});
