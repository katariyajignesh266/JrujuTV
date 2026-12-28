import { parse } from 'tldts';

const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const shorteners = new Set(['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly']);
// These services host unrelated sites even where the Public Suffix List doesn't
// classify the parent as a private suffix.
const shared = new Set(['wordpress.com', 'tumblr.com', 'sharepoint.com']);
const invalid = 'Enter a public website, such as example.com, or paste an HTTP or HTTPS link.';
export const youtubeAliases = ['youtu.be', 'youtube-nocookie.com'];

type Detection = { domain: string; error?: never } | { error: string; domain?: never };

// Parse locally. Neither the copied path nor its query string goes to the server.
export function detectWebsite(input: string): Detection {
  const value = input.trim();
  const address = value.replace(/^https?:\/\//i, '');
  const authority = address.split(/[/?#]/, 1)[0];
  // URL would silently repair backslashes, extra slashes and line breaks.
  if (!authority || /[\s@*\\]/.test(authority) || /[\r\n\t]/.test(value) || authority.endsWith(':')) return { error: invalid };
  let url: URL;
  try { url = new URL('https://' + address); }
  catch { return { error: invalid }; }
  const host = url.hostname.replace(/\.$/, '');
  if (host.length > 253 || !hostPattern.test(host)) return { error: invalid };
  const suffix = parse(host, { allowPrivateDomains: true, extractHostname: false });
  if (!suffix.isIcann && !suffix.isPrivate) return { error: invalid };
  if (!suffix.domain || shared.has(host)) return { error: 'This address covers many unrelated sites. Paste a link to one site instead.' };
  if (shorteners.has(suffix.domain) && (url.pathname !== '/' || url.search)) {
    return { error: 'Open this short link first, then copy the destination. This link service is shared by many sites.' };
  }
  const base = suffix.domain;
  if (base === 'youtube.com' || youtubeAliases.includes(base)) return { domain: 'youtube.com' };
  if (base === 'chatgpt.com') return { domain: base };
  // A service such as docs.google.com must not expand to all of google.com.
  // Stop at the tenant boundary, even for tenants named "www" or "m".
  let domain = host;
  while (domain !== base && /^(?:www|m|mobile)\./.test(domain)) {
    const parent = domain.slice(domain.indexOf('.') + 1);
    if (shared.has(parent)) break;
    domain = parent;
  }
  return { domain };
}

function covers(rule: string, host: string, aliases: boolean) {
  const names = aliases && rule === 'youtube.com' ? [rule, ...youtubeAliases] : [rule];
  return names.some(name => host === name || host.endsWith('.' + name));
}

// Replacing an older, narrower rule is an explicit edit. Never rewrite the
// saved list simply because it was displayed or another setting was changed.
export function addWebsite(domains: string[], input: string, aliases: boolean) {
  const { domain, error } = detectWebsite(input);
  if (!domain) return { error };
  const existing = domains.find(rule => covers(rule, domain, aliases));
  if (existing) return { error: existing + ' is already listed and covers this site.' };
  const replaced = domains.filter(rule => covers(domain, rule, aliases));
  const remaining = domains.filter(rule => !replaced.includes(rule));
  if (remaining.length >= 250) return { error: 'Remove a website before adding more than 250 rules.' };
  return { domain, replaced, domains: [...remaining, domain].sort() };
}
