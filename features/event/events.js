// Pure spot bookkeeping for /event: who is going, maybe, or waiting for a spot.
// Each change returns { changed, message, promoted } where `promoted` lists members
// who moved from the waitlist into a spot.

export const MAX_SPOTS = 100;

export function newEvent({ id, hostId, guildId, channelId, title, startsAt, spots, where = '', details = '' }) {
  return {
    id, hostId, guildId, channelId, messageId: null,
    title, startsAt, spots, where, details,
    going: [], maybe: [], waitlist: [],
    status: 'open', reminded: false, createdAt: Date.now(),
  };
}

function without(list, userId) {
  return list.filter(id => id !== userId);
}

// Fills free spots from the front of the waitlist.
function promote(event) {
  const promoted = [];
  while (event.going.length < event.spots && event.waitlist.length) {
    const next = event.waitlist.shift();
    event.going.push(next);
    promoted.push(next);
  }
  return promoted;
}

export function join(event, userId) {
  if (event.status !== 'open') return { changed: false, message: 'This event is no longer open.' };
  if (event.going.includes(userId)) return { changed: false, message: 'You already have a spot.' };
  if (event.waitlist.includes(userId)) {
    return { changed: false, message: `You're already on the waitlist (#${event.waitlist.indexOf(userId) + 1}).` };
  }
  event.maybe = without(event.maybe, userId);
  if (event.going.length < event.spots) {
    event.going.push(userId);
    return { changed: true, message: `You're in! ${event.going.length}/${event.spots} spots taken.` };
  }
  event.waitlist.push(userId);
  return { changed: true, message: `It's full, so you're on the waitlist (#${event.waitlist.length}). I'll DM you if a spot opens.` };
}

export function leave(event, userId) {
  const wasIn = event.going.includes(userId) || event.waitlist.includes(userId) || event.maybe.includes(userId);
  if (!wasIn) return { changed: false, message: "You weren't signed up." };
  event.going = without(event.going, userId);
  event.waitlist = without(event.waitlist, userId);
  event.maybe = without(event.maybe, userId);
  const promoted = event.status === 'open' ? promote(event) : [];
  return { changed: true, message: 'You left the event.', promoted };
}

export function maybe(event, userId) {
  if (event.status !== 'open') return { changed: false, message: 'This event is no longer open.' };
  if (event.maybe.includes(userId)) return { changed: false, message: "You're already a maybe." };
  const hadSpot = event.going.includes(userId);
  event.going = without(event.going, userId);
  event.waitlist = without(event.waitlist, userId);
  event.maybe.push(userId);
  const promoted = hadSpot ? promote(event) : [];
  return { changed: true, message: "Marked as maybe. Maybes don't take a spot.", promoted };
}

// Changing the number of spots: more spots pull people off the waitlist; fewer spots
// move the latest joiners back to the front of the waitlist.
export function setSpots(event, spots) {
  event.spots = spots;
  if (event.going.length > spots) {
    const bumped = event.going.splice(spots);
    event.waitlist.unshift(...bumped);
    return { changed: true, promoted: [], bumped };
  }
  return { changed: true, promoted: promote(event), bumped: [] };
}

export function kick(event, userId) {
  const result = leave(event, userId);
  return result.changed ? { ...result, message: `<@${userId}> was removed from the event.` } : { ...result, message: "They weren't signed up." };
}

export function canManage(event, userId, hasModPermission) {
  return event.hostId === userId || Boolean(hasModPermission);
}
