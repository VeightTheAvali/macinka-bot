import assert from 'node:assert/strict';
import test from 'node:test';
import { FALLBACK_CURRENCIES, createCurrencyFeature, formatMoney, normalizeCurrency, suggestCurrencies } from './index.js';

test('understands codes, symbols, names and suggestion labels', () => {
  assert.equal(normalizeCurrency('usd', FALLBACK_CURRENCIES), 'USD');
  assert.equal(normalizeCurrency('Kč', FALLBACK_CURRENCIES), 'CZK');
  assert.equal(normalizeCurrency('€', FALLBACK_CURRENCIES), 'EUR');
  assert.equal(normalizeCurrency('euro', FALLBACK_CURRENCIES), 'EUR');
  assert.equal(normalizeCurrency('Japanese Yen', FALLBACK_CURRENCIES), 'JPY');
  assert.equal(normalizeCurrency('GBP - British Pound', FALLBACK_CURRENCIES), 'GBP');
  assert.equal(normalizeCurrency('XYZ', FALLBACK_CURRENCIES), null);
});

test('suggests matching currencies, exact codes first, at most 25', () => {
  assert.equal(suggestCurrencies('', FALLBACK_CURRENCIES).length, 25);
  assert.equal(suggestCurrencies('cz', FALLBACK_CURRENCIES)[0].value, 'CZK');
  assert.equal(suggestCurrencies('kc', FALLBACK_CURRENCIES)[0].value, 'CZK');
  assert.ok(suggestCurrencies('dollar', FALLBACK_CURRENCIES).some(({ value }) => value === 'USD'));
});

test('formats amounts readably', () => {
  assert.equal(formatMoney(1234.5678, 'EUR'), '1,234.57 EUR');
  assert.equal(formatMoney(0.0412345, 'EUR'), '0.041235 EUR');
});

test('converts with the live rate and caches it', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const json = url.endsWith('/currencies')
      ? { CZK: 'Czech Koruna', EUR: 'Euro', USD: 'United States Dollar' }
      : { amount: 1, base: 'EUR', date: '2026-12-11', rates: { CZK: 24.5 } };
    return { ok: true, status: 200, json: async () => json };
  };
  const feature = createCurrencyFeature(null, { fetchImpl });
  const { embed } = await feature.convert(100, 'eur', 'Kč');
  assert.equal(embed.data.description, '**100 EUR** = **2,450 CZK**');
  assert.match(embed.data.footer.text, /2026-12-11/);
  await feature.convert(5, 'EUR', 'CZK');
  assert.equal(calls.filter(url => url.includes('/latest')).length, 1);
  assert.match(calls.find(url => url.includes('/latest')), /base=EUR&symbols=CZK$/);

  const unknown = await feature.convert(1, 'EUR', 'abc');
  assert.match(unknown.error, /`abc`/);
});

test('keeps working with the built-in list when the currency list is down', async () => {
  const fetchImpl = async url => (url.endsWith('/currencies')
    ? { ok: false, status: 503 }
    : { ok: true, status: 200, json: async () => ({ date: '2026-12-11', rates: { EUR: 0.9 } }) });
  const feature = createCurrencyFeature(null, { fetchImpl });
  const { embed } = await feature.convert(10, 'USD', 'EUR');
  assert.equal(embed.data.description, '**10 USD** = **9 EUR**');
});
