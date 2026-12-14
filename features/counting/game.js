// A count is a message that starts with a whole number, e.g. "42" or "42 nice".
export function parseCount(content) {
  const match = /^\s*(\d{1,9})(?!\d)(?![.,]\d)/.exec(content ?? '');
  return match ? Number(match[1]) : null;
}

export function emptyCountingState() {
  return { current: 0, lastUserId: null, highScore: 0, ruined: {}, counted: {} };
}

// Returns { ok, reason, streak } and updates the state.
export function applyCount(state, userId, number) {
  const streak = state.current;
  if (number === state.current + 1 && userId !== state.lastUserId) {
    state.current = number;
    state.lastUserId = userId;
    state.counted[userId] = (state.counted[userId] || 0) + 1;
    const record = number > state.highScore;
    if (record) state.highScore = number;
    return { ok: true, record, streak: number };
  }
  const reason = number === state.current + 1 ? 'double' : 'wrong';
  state.current = 0;
  state.lastUserId = null;
  if (streak > 0) state.ruined[userId] = (state.ruined[userId] || 0) + 1;
  return { ok: false, reason, streak };
}

export function fillRoast(template, { userId, next, streak }) {
  return template
    .replaceAll('{user}', `<@${userId}>`)
    .replaceAll('{next}', String(next))
    .replaceAll('{streak}', String(streak));
}
