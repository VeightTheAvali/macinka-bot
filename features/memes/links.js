import { mediaExtension } from './library.js';

const MAX_LINK_LENGTH = 1_000;
// Discord's own file links stop working after about a day, so those files are saved instead.
const DISCORD_FILE_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

// Reads "instagram.com=kkinstagram.com,tiktok.com=tnktok.com" into a map.
export function parseFixers(value) {
  return new Map(String(value ?? '').split(',').map(pair => pair.trim().toLowerCase()).filter(Boolean)
    .map(pair => {
      const [site, fixer, ...rest] = pair.split('=').map(part => part.trim());
      if (rest.length || ![site, fixer].every(host => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host ?? ''))) {
        throw new Error(`MEME_LINK_FIXERS must look like "instagram.com=kkinstagram.com", not "${pair}".`);
      }
      return [site, fixer];
    }));
}

// The link in its normal form, or null when it isn't a web link.
export function cleanLink(value) {
  let url;
  try {
    // Members may paste <link> to hide its embed; here the embed is the point.
    url = new URL(String(value ?? '').trim().replace(/^<(.*)>$/, '$1'));
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  if (!url.hostname.includes('.') || url.href.length > MAX_LINK_LENGTH) return null;
  return url.href;
}

// The file name behind a link to a file uploaded to Discord, or null for any other link.
export function discordFileName(link) {
  const url = new URL(link);
  if (url.protocol !== 'https:' || !DISCORD_FILE_HOSTS.has(url.host)) return null;
  const name = url.pathname.split('/').at(-1);
  return mediaExtension(name) ? name : null;
}

// Some sites don't let Discord show their videos, so their links go through a service that does.
export function embedLink(link, fixers) {
  const url = new URL(link);
  for (const [site, fixer] of fixers) {
    // vm.tiktok.com and old.reddit.com style subdomains count too; the short ones have to be kept.
    if (url.hostname === site || url.hostname === `www.${site}`) {
      url.hostname = fixer;
      break;
    }
    if (url.hostname.endsWith(`.${site}`)) {
      const subdomain = url.hostname.slice(0, -site.length - 1);
      url.hostname = ['vm', 'vt'].includes(subdomain) ? `${subdomain}.${fixer}` : fixer;
      break;
    }
  }
  return url.href;
}
