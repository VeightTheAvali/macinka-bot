// Command usage is counted per command and subcommand ("furdle guess"), per local day,
// so /usage can show the last 7 or 30 days as well as all time.
export const KEEP_DAYS = 120;
const DAY_MS = 86_400_000;

export function commandKey(interaction) {
  const parts = [interaction.commandName];
  const options = interaction.options;
  const group = options?.getSubcommandGroup?.(false);
  const subcommand = options?.getSubcommand?.(false);
  if (group) parts.push(group);
  if (subcommand) parts.push(subcommand);
  return parts.join(' ');
}

export function emptyUsageState(now = new Date()) {
  return { since: now.toISOString(), commands: {} };
}

export function recordUse(state, key, userId, day, now = new Date()) {
  const entry = state.commands[key] ??= { total: 0, users: [], days: {} };
  entry.total += 1;
  entry.lastUsedAt = now.toISOString();
  if (userId && !entry.users.includes(userId)) entry.users.push(userId);
  const dayEntry = entry.days[day] ??= { uses: 0, users: [] };
  dayEntry.uses += 1;
  if (userId && !dayEntry.users.includes(userId)) dayEntry.users.push(userId);
}

export function pruneDays(state, today, keepDays = KEEP_DAYS) {
  const cutoff = shiftDay(today, -(keepDays - 1));
  for (const entry of Object.values(state.commands)) {
    for (const day of Object.keys(entry.days)) {
      if (day < cutoff) delete entry.days[day];
    }
  }
}

// day is YYYY-MM-DD; returns the day `offset` days later (negative = earlier).
export function shiftDay(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
}

// Every command and subcommand key a registered command can produce.
export function registeredCommandKeys(commands) {
  const keys = [];
  for (const command of commands) {
    if (command.type !== undefined && command.type !== 1) continue; // chat input only
    const subcommands = [];
    for (const option of command.options ?? []) {
      if (option.type === 1) subcommands.push(`${command.name} ${option.name}`);
      if (option.type === 2) {
        for (const nested of option.options ?? []) {
          if (nested.type === 1) subcommands.push(`${command.name} ${option.name} ${nested.name}`);
        }
      }
    }
    keys.push(...(subcommands.length ? subcommands : [command.name]));
  }
  return keys;
}

// days: number of days back including today, or null for all time.
export function summarizeUsage(state, { days = null, today, registered = [] } = {}) {
  const fromDay = days ? shiftDay(today, -(days - 1)) : null;
  const rows = [];

  for (const [key, entry] of Object.entries(state.commands)) {
    let uses;
    let users;
    if (fromDay) {
      uses = 0;
      const people = new Set();
      for (const [day, dayEntry] of Object.entries(entry.days)) {
        if (day < fromDay || day > today) continue;
        uses += dayEntry.uses;
        for (const user of dayEntry.users) people.add(user);
      }
      users = people.size;
    } else {
      uses = entry.total;
      users = entry.users.length;
    }
    if (uses > 0) rows.push({ key, uses, users, lastUsedAt: entry.lastUsedAt });
  }

  rows.sort((a, b) => b.uses - a.uses || a.key.localeCompare(b.key));
  const used = new Set(rows.map(row => row.key));
  const unused = [...new Set(registered)].filter(key => !used.has(key)).sort();
  return { rows, unused, totalUses: rows.reduce((sum, row) => sum + row.uses, 0) };
}
