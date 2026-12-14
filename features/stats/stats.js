import { getLocalDateTime } from '../../lib/time.js';

export const KEEP_DAYS = 30;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SPARK = '▁▂▃▄▅▆▇█';

export function emptyStats(now = new Date()) {
  return {
    since: new Date(now).toISOString(),
    total: 0,
    users: {},
    hours: Array(24).fill(0),
    weekdays: Array(7).fill(0),
    channels: {},
    days: {},
  };
}

// Monday = 0 for a YYYY-MM-DD date.
export function weekdayIndex(date) {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

export function recordMessage(stats, { userId, channelId, at = new Date() }) {
  const { date, time } = getLocalDateTime(at);
  const hour = Number(time.slice(0, 2));
  const user = stats.users[userId] ||= { count: 0, hours: Array(24).fill(0) };
  user.count += 1;
  user.hours[hour] += 1;
  stats.total += 1;
  stats.hours[hour] += 1;
  stats.weekdays[weekdayIndex(date)] += 1;
  stats.channels[channelId] = (stats.channels[channelId] || 0) + 1;
  stats.days[date] = (stats.days[date] || 0) + 1;

  const days = Object.keys(stats.days).sort();
  for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete stats.days[old];
  return stats;
}

export function isValidStats(stats) {
  return stats && typeof stats === 'object'
    && Number.isSafeInteger(stats.total)
    && Array.isArray(stats.hours) && stats.hours.length === 24
    && Array.isArray(stats.weekdays) && stats.weekdays.length === 7
    && stats.users && typeof stats.users === 'object'
    && stats.channels && typeof stats.channels === 'object'
    && stats.days && typeof stats.days === 'object';
}

export function topEntries(object, limit, value = entry => entry) {
  return Object.entries(object)
    .map(([key, entry]) => [key, value(entry)])
    .filter(([, count]) => count > 0)
    .sort(([keyA, a], [keyB, b]) => b - a || keyA.localeCompare(keyB))
    .slice(0, limit);
}

export function sparkline(values) {
  const max = Math.max(...values);
  if (max === 0) return SPARK[0].repeat(values.length);
  return values.map(value => SPARK[Math.min(SPARK.length - 1, Math.floor((value / max) * (SPARK.length - 1)))]).join('');
}

export function bar(value, max, width = 12) {
  const filled = max === 0 ? 0 : Math.round((value / max) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

export function busiestHour(hours) {
  const max = Math.max(...hours);
  return max === 0 ? null : hours.indexOf(max);
}

const pad = hour => String(hour).padStart(2, '0');
export const hourRange = hour => `${pad(hour)}:00–${pad((hour + 1) % 24)}:00`;

export function hourChart(hours) {
  return `\`\`\`\n${sparkline(hours)}\n0     6     12    18   23\n\`\`\``;
}

export function weekdayLines(weekdays) {
  const max = Math.max(...weekdays);
  return weekdays.map((count, index) => `\`${WEEKDAYS[index]} ${bar(count, max, 10)}\` ${count}`).join('\n');
}

export function lastDaysLines(days, today, count = 7) {
  const dates = [];
  const base = new Date(`${today}T12:00:00Z`);
  for (let i = count - 1; i >= 0; i -= 1) {
    dates.push(new Date(base.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  }
  const values = dates.map(date => days[date] || 0);
  const max = Math.max(...values);
  return dates.map((date, index) => `\`${date.slice(8, 10)}.${date.slice(5, 7)}. ${bar(values[index], max, 10)}\` ${values[index]}`).join('\n');
}
