// Parses the "when" of a reminder: "10m", "in 2 hours 30 min", "18:30", "tomorrow 9:00",
// "friday 17:00", "24.12. 18:00", "2026-12-24 18:00". Clock times are in the given time zone.

const UNIT_MS = {
  s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000,
  m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000,
  h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, hour: 3_600_000, hours: 3_600_000,
  d: 86_400_000, day: 86_400_000, days: 86_400_000,
  w: 604_800_000, week: 604_800_000, weeks: 604_800_000,
};
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DEFAULT_HOUR = 9;

// The time zone's UTC offset (ms) at a moment.
function offsetAt(timestamp, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(timestamp)).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(timestamp / 1000) * 1000;
}

// Wall-clock date and time in a time zone -> timestamp.
export function zonedTime({ year, month, day, hour = 0, minute = 0 }, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess, timeZone);
  return guess - offsetAt(first, timeZone);
}

// Timestamp -> wall-clock date parts in a time zone.
export function zonedParts(timestamp, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'long',
  }).formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), weekday: WEEKDAYS.indexOf(parts.weekday.toLowerCase()),
  };
}

// Same wall-clock time, `days` days later (keeps 9:00 at 9:00 across daylight saving changes).
export function addLocalDays(timestamp, days, timeZone) {
  const parts = zonedParts(timestamp, timeZone);
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return zonedTime({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: parts.hour, minute: parts.minute }, timeZone);
}

function parseClock(text) {
  if (!text) return { hour: DEFAULT_HOUR, minute: 0 };
  const match = text.match(/^(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!match || (!match[2] && !match[3])) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[3] === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseRelative(text) {
  const cleaned = text.replace(/^in\s+/, '').replace(/,|\band\b/g, ' ').trim();
  const pattern = /(\d+(?:[.,]\d+)?)\s*([a-z]+)\s*/gy;
  let total = 0;
  let consumed = 0;
  let match;
  while ((match = pattern.exec(cleaned))) {
    const unit = UNIT_MS[match[2]];
    if (!unit) return null;
    total += Number(match[1].replace(',', '.')) * unit;
    consumed = pattern.lastIndex;
  }
  return consumed === cleaned.length && total > 0 ? Math.round(total) : null;
}

// Returns the timestamp the text means, or null when it can't be understood.
export function parseWhen(input, now, timeZone) {
  const text = String(input || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return null;

  const relative = parseRelative(text);
  if (relative) return now + relative;

  const today = zonedParts(now, timeZone);
  const onDay = (offsetDays, clock) => {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offsetDays));
    return zonedTime({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), ...clock }, timeZone);
  };

  // "18:30", "6pm", "at 9:15": the next time the clock shows it.
  const clockOnly = parseClock(text);
  if (clockOnly) {
    const at = onDay(0, clockOnly);
    return at > now ? at : onDay(1, clockOnly);
  }

  let match = text.match(/^(today|tonight|tomorrow|day after tomorrow)(?:\s+(.+))?$/);
  if (match) {
    const clock = match[2] ? parseClock(match[2]) : (match[1] === 'tonight' ? { hour: 20, minute: 0 } : { hour: DEFAULT_HOUR, minute: 0 });
    if (!clock) return null;
    return onDay({ today: 0, tonight: 0, tomorrow: 1, 'day after tomorrow': 2 }[match[1]], clock);
  }

  match = text.match(/^(?:next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+(.+))?$/);
  if (match) {
    const clock = parseClock(match[2]);
    if (!clock) return null;
    let days = (WEEKDAYS.indexOf(match[1]) - today.weekday + 7) % 7;
    if (days === 0 && onDay(0, clock) <= now) days = 7;
    return onDay(days, clock);
  }

  // Dates: 2026-12-24, 24.12.2026, 24.12., 24/12/2026, each with an optional time after it.
  match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ t]+(.+))?$/);
  let date;
  if (match) date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), rest: match[4], explicitYear: true };
  match = match || text.match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{4})?)?\.?(?:\s+(.+))?$/);
  if (match && !date) {
    date = { year: match[3] ? Number(match[3]) : today.year, month: Number(match[2]), day: Number(match[1]), rest: match[4], explicitYear: Boolean(match[3]) };
  }
  if (date) {
    const clock = parseClock(date.rest);
    if (!clock || !validDate(date.year, date.month, date.day)) return null;
    let at = zonedTime({ ...date, ...clock }, timeZone);
    if (at <= now && !date.explicitYear && validDate(date.year + 1, date.month, date.day)) {
      at = zonedTime({ ...date, year: date.year + 1, ...clock }, timeZone);
    }
    return at;
  }
  return null;
}
