import { readJsonState } from '../../lib/json-state.js';

export function isValidBirthday(month, day) {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  const date = new Date(Date.UTC(2000, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

export function normalizeBirthdayState(saved) {
  if (saved === null) return { version: 1, members: {} };
  if (
    typeof saved !== 'object'
    || Array.isArray(saved)
    || typeof saved.members !== 'object'
    || saved.members === null
    || Array.isArray(saved.members)
  ) {
    throw new Error('Saved birthday data has an invalid format.');
  }

  for (const [userId, birthday] of Object.entries(saved.members)) {
    if (
      !/^\d{1,20}$/.test(userId)
      || !birthday
      || typeof birthday !== 'object'
      || !isValidBirthday(birthday.month, birthday.day)
      || (
        birthday.timeZone !== null
        && birthday.timeZone !== undefined
        && !isValidTimeZone(birthday.timeZone)
      )
    ) {
      throw new Error(`Saved birthday data for member ${userId} is invalid.`);
    }
  }

  return { ...saved, version: 1, members: saved.members };
}

export async function loadBirthdayState(path) {
  return normalizeBirthdayState(await readJsonState(path));
}

export function parseCsv(text) {
  const input = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error('Birthday CSV contains an unterminated quoted field.');
  if (field.length || row.length) {
    row.push(field);
    if (row.some(value => value.trim())) rows.push(row);
  }
  return rows;
}

export function parseBirthdayBotCsv(csv) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error('Birthday CSV has no member rows.');

  const header = rows[0].map(value => value.trim().toLowerCase());
  const columns = {
    userId: header.indexOf('userid'),
    month: header.indexOf('month'),
    day: header.indexOf('day'),
    timeZone: header.indexOf('timezone'),
  };
  if (columns.userId < 0 || columns.month < 0 || columns.day < 0) {
    throw new Error('Birthday CSV must include UserId, Month, and Day columns.');
  }

  const seen = new Set();
  return rows.slice(1).map((row, index) => {
    const rowNumber = index + 2;
    const userId = row[columns.userId]?.trim();
    const month = Number(row[columns.month]);
    const day = Number(row[columns.day]);
    const rawTimeZone = columns.timeZone >= 0 ? row[columns.timeZone]?.trim() : '';
    const timeZone = rawTimeZone || null;

    if (!/^\d{1,20}$/.test(userId || '')) {
      throw new Error(`Birthday CSV row ${rowNumber} has an invalid UserId.`);
    }
    if (!isValidBirthday(month, day)) {
      throw new Error(`Birthday CSV row ${rowNumber} has an invalid month or day.`);
    }
    if (timeZone && !isValidTimeZone(timeZone)) {
      throw new Error(`Birthday CSV row ${rowNumber} has an invalid timezone.`);
    }
    if (seen.has(userId)) {
      throw new Error(`Birthday CSV contains duplicate UserId values (row ${rowNumber}).`);
    }
    seen.add(userId);
    return { userId, month, day, timeZone };
  });
}

export function mergeBirthdayRecords(state, records) {
  const members = { ...state.members };
  let added = 0;
  let updated = 0;

  for (const record of records) {
    const existing = members[record.userId];
    members[record.userId] = {
      ...existing,
      month: record.month,
      day: record.day,
      timeZone: record.timeZone ?? existing?.timeZone ?? null,
    };
    if (existing) updated += 1;
    else added += 1;
  }

  return { state: { ...state, version: 1, members }, added, updated };
}

export function localDateParts(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function birthdayInYear(month, day, year) {
  if (month === 2 && day === 29 && !isLeapYear(year)) return { month: 2, day: 28 };
  return { month, day };
}

export function daysUntilBirthday(birthday, dateParts) {
  const targetThisYear = birthdayInYear(birthday.month, birthday.day, dateParts.year);
  const todayUtc = Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day);
  let targetUtc = Date.UTC(dateParts.year, targetThisYear.month - 1, targetThisYear.day);
  let occurrence = targetThisYear;
  let year = dateParts.year;

  if (targetUtc < todayUtc) {
    year += 1;
    occurrence = birthdayInYear(birthday.month, birthday.day, year);
    targetUtc = Date.UTC(year, occurrence.month - 1, occurrence.day);
  }

  return {
    days: Math.round((targetUtc - todayUtc) / 86_400_000),
    month: occurrence.month,
    day: occurrence.day,
  };
}
