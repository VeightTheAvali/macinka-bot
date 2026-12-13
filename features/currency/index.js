import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';

// Frankfurter publishes the European Central Bank reference rates; free and without an API key.
const API = 'https://api.frankfurter.dev/v1';
const RATE_CACHE_MS = 60 * 60 * 1000;
const CURRENCY_LIST_CACHE_MS = 24 * 60 * 60 * 1000;

// Used for suggestions until (or if) the live list can't be loaded.
export const FALLBACK_CURRENCIES = {
  AUD: 'Australian Dollar', BRL: 'Brazilian Real', CAD: 'Canadian Dollar', CHF: 'Swiss Franc',
  CNY: 'Chinese Renminbi Yuan', CZK: 'Czech Koruna', DKK: 'Danish Krone', EUR: 'Euro',
  GBP: 'British Pound', HKD: 'Hong Kong Dollar', HUF: 'Hungarian Forint', IDR: 'Indonesian Rupiah',
  ILS: 'Israeli New Sheqel', INR: 'Indian Rupee', ISK: 'Icelandic Króna', JPY: 'Japanese Yen',
  KRW: 'South Korean Won', MXN: 'Mexican Peso', MYR: 'Malaysian Ringgit', NOK: 'Norwegian Krone',
  NZD: 'New Zealand Dollar', PHP: 'Philippine Peso', PLN: 'Polish Złoty', RON: 'Romanian Leu',
  SEK: 'Swedish Krona', SGD: 'Singapore Dollar', THB: 'Thai Baht', TRY: 'Turkish Lira',
  USD: 'United States Dollar', ZAR: 'South African Rand',
};

const ALIASES = {
  '€': 'EUR', EURO: 'EUR', EUROS: 'EUR',
  $: 'USD', DOLLAR: 'USD', DOLLARS: 'USD',
  '£': 'GBP', POUND: 'GBP', POUNDS: 'GBP',
  KČ: 'CZK', KC: 'CZK', KORUNA: 'CZK', CROWN: 'CZK', CROWNS: 'CZK',
  ZŁ: 'PLN', ZL: 'PLN', ZLOTY: 'PLN',
  FT: 'HUF', FORINT: 'HUF',
  '¥': 'JPY', YEN: 'JPY',
  FRANC: 'CHF',
};

export const currencyCommand = new SlashCommandBuilder()
  .setName('currency')
  .setDescription('Convert an amount from one currency to another')
  .addNumberOption(option => option.setName('amount').setDescription('How much money, e.g. 250').setRequired(true).setMinValue(0).setMaxValue(1e12))
  .addStringOption(option => option.setName('from').setDescription('Currency you have, e.g. EUR').setRequired(true).setAutocomplete(true))
  .addStringOption(option => option.setName('to').setDescription('Currency you want, e.g. CZK').setRequired(true).setAutocomplete(true));

// Turns user input like "usd", "Kč" or "Euro" into a currency code from the list, or null.
export function normalizeCurrency(input, currencies) {
  const text = String(input || '').trim().toUpperCase();
  if (!text) return null;
  const code = ALIASES[text] || text;
  if (currencies[code]) return code;
  // A pasted suggestion label such as "EUR - Euro".
  const prefix = text.match(/^([A-Z]{3})\b/)?.[1];
  if (prefix && currencies[prefix]) return prefix;
  const byName = Object.entries(currencies).find(([, name]) => name.toUpperCase() === text);
  return byName ? byName[0] : null;
}

// Up to 25 autocomplete suggestions, codes that start with the input first.
export function suggestCurrencies(input, currencies) {
  const text = String(input || '').trim().toUpperCase();
  const entries = Object.entries(currencies).sort(([a], [b]) => a.localeCompare(b));
  const score = ([code, name]) => {
    if (!text) return 1;
    if (code === (ALIASES[text] || text)) return 0;
    if (code.startsWith(text)) return 1;
    if (name.toUpperCase().includes(text)) return 2;
    return null;
  };
  return entries
    .map(entry => ({ entry, rank: score(entry) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 25)
    .map(({ entry: [code, name] }) => ({ name: `${code} - ${name}`.slice(0, 100), value: code }));
}

export function formatMoney(value, code) {
  const digits = Math.abs(value) >= 1 || value === 0 ? 2 : 6;
  const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);
  return `${number} ${code}`;
}

export function createCurrencyFeature(client, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  let currencyList = { data: FALLBACK_CURRENCIES, loadedAt: 0 };
  const rateCache = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Currency command registration');
    await channel.guild.commands.create(currencyCommand.toJSON());
  }

  async function api(path) {
    const response = await fetchImpl(`${API}${path}`, {
      headers: { 'User-Agent': 'macinka-bot/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Exchange rates returned HTTP ${response.status}.`);
    return response.json();
  }

  async function getCurrencies() {
    if (currencyList.loadedAt && now() - currencyList.loadedAt < CURRENCY_LIST_CACHE_MS) return currencyList.data;
    try {
      const data = await api('/currencies');
      if (data && typeof data === 'object' && Object.keys(data).length) currencyList = { data, loadedAt: now() };
    } catch (error) {
      console.error('Failed to load the currency list:', error.message);
    }
    return currencyList.data;
  }

  async function getRate(from, to) {
    if (from === to) return { rate: 1, date: null };
    const key = `${from}-${to}`;
    const cached = rateCache.get(key);
    if (cached && now() - cached.loadedAt < RATE_CACHE_MS) return cached;
    const data = await api(`/latest?base=${from}&symbols=${to}`);
    const rate = Number(data?.rates?.[to]);
    if (!(rate > 0)) throw new Error(`No exchange rate for ${from} to ${to}.`);
    const entry = { rate, date: data.date, loadedAt: now() };
    rateCache.set(key, entry);
    return entry;
  }

  async function convert(amount, fromInput, toInput) {
    const currencies = await getCurrencies();
    const from = normalizeCurrency(fromInput, currencies);
    const to = normalizeCurrency(toInput, currencies);
    const unknown = [[fromInput, from], [toInput, to]].filter(([, code]) => !code).map(([input]) => `\`${input}\``);
    if (unknown.length) {
      return { error: `I don't know the currency ${unknown.join(' or ')}. Pick one from the suggestions, e.g. EUR, USD or CZK.` };
    }
    const { rate, date } = await getRate(from, to);
    const embed = new EmbedBuilder()
      .setColor(0x2e7d32)
      .setTitle('💱 Currency exchange')
      .setDescription(`**${formatMoney(amount, from)}** = **${formatMoney(amount * rate, to)}**`)
      .addFields({ name: 'Rate', value: `1 ${from} = ${formatMoney(rate, to)}\n1 ${to} = ${formatMoney(1 / rate, from)}` })
      .setFooter({ text: date ? `European Central Bank reference rate from ${date}` : 'Same currency' });
    return { embed };
  }

  async function handle(interaction) {
    const amount = interaction.options.getNumber('amount', true);
    const result = await convert(amount, interaction.options.getString('from', true), interaction.options.getString('to', true));
    if (result.error) {
      await interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ embeds: [result.embed] });
  }

  async function autocomplete(interaction) {
    const focused = interaction.options.getFocused();
    await interaction.respond(suggestCurrencies(focused, await getCurrencies()));
  }

  function handleInteraction(interaction) {
    if (interaction.commandName !== currencyCommand.name) return;
    if (interaction.isAutocomplete()) {
      void autocomplete(interaction).catch(error => {
        console.error('Failed to suggest currencies:', error);
      });
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    console.log('Received /currency.');
    void handle(interaction).catch(error => {
      console.error('Failed to handle /currency:', error);
      const reply = { content: "Sorry, I couldn't get the exchange rate right now. Try again in a minute.", flags: MessageFlags.Ephemeral };
      void (interaction.replied || interaction.deferred ? interaction.followUp(reply) : interaction.reply(reply)).catch(() => {});
    });
  }

  return { initialize: registerCommands, handleInteraction, convert };
}
