// @ts-check
// Visitor and session ids for traffic logging v2 (INN-41, traffic-logging-standard section 6.1).
//
// Two first-party cookies, set by the Worker on HTML responses to human requests only:
//   _vid  visitor, random 128-bit hex, Max-Age 400 days, renewed on every HTML view.
//   _sid  session, random 128-bit hex, Max-Age 30 minutes, renewed on every HTML view.
// Bots never get a cookie. Visitors from no-cookie countries (EU, EEA, UK, CH) get none either.
// Child-safe hosts never get _vid, and _sid is a browser-session cookie.
// A response that carries Set-Cookie must never be stored in the Cache API.

/** @typedef {'human' | 'search' | 'ai' | 'other'} BotClass */
/** @typedef {'full' | 'none' | 'child'} ConsentState */

/**
 * @typedef {object} Ids
 * @property {string | null} visitorId
 * @property {string | null} sessionId
 * @property {boolean | null} isNewVisitor
 * @property {boolean | null} isNewSession
 * @property {ConsentState | null} consentState
 * @property {string[]} setCookies
 */

const HEX32 = /^[0-9a-f]{32}$/;

export const VID_COOKIE = '_vid';
export const SID_COOKIE = '_sid';
export const VID_MAX_AGE = 34560000; // 400 days, the browser maximum
export const SID_MAX_AGE = 1800; // 30 minutes idle ends a session
const FLAGS = 'Path=/; HttpOnly; Secure; SameSite=Lax';

/** The 27 EU states plus Iceland, Liechtenstein, Norway, the UK and Switzerland (Cloudflare country codes). */
export const NO_COOKIE_COUNTRIES = Object.freeze([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
  'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO', 'GB', 'CH',
]);

/** Ad click id parameters. Only the name is stored, never the value. */
export const CLICK_ID_PARAMS = Object.freeze(['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id', 'twclid', 'dclid']);

/** Columns v2Columns returns, in INSERT order. */
export const V2_COLS = Object.freeze([
  'visitor_id', 'session_id', 'is_new_visitor', 'is_new_session', 'gpc', 'sec_fetch_site', 'sec_fetch_dest',
  'click_id', 'utm_term', 'utm_content', 'consent_state',
]);

/**
 * Parses the Cookie header into a map. Later duplicates do not override the first value.
 * @param {string | null} header
 * @returns {Map<string, string>}
 */
export function parseCookies(header) {
  const out = new Map();
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !out.has(k)) out.set(k, v);
  }
  return out;
}

/** @param {string | undefined} v */
const validId = (v) => (v && HEX32.test(v) ? v : null);

/**
 * Reads the visitor and session ids from the request cookies. Invalid values come back null.
 * @param {Request} request
 * @returns {{ visitorId: string | null, sessionId: string | null }}
 */
export function readIds(request) {
  const c = parseCookies(request.headers.get('cookie'));
  return { visitorId: validId(c.get(VID_COOKIE)), sessionId: validId(c.get(SID_COOKIE)) };
}

/** A new random 128-bit id as 32 lowercase hex chars. */
export function newId() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += b.toString(16).padStart(2, '0');
  return s;
}

/**
 * The click id type on the URL (gclid, fbclid, ...), or null.
 * @param {URL} url
 */
export function clickIdType(url) {
  for (const p of CLICK_ID_PARAMS) if (url.searchParams.has(p)) return p;
  return null;
}

/** @param {string} h */
const bareHost = (h) => h.toLowerCase().replace(/^www\./, '');

/**
 * Referrer hostname when it is a different host than the request, else null. Empty or bad referrers are null.
 * @param {Request} request
 * @param {URL} url
 */
function outsideReferrerHost(request, url) {
  const raw = request.headers.get('referer');
  if (!raw) return null;
  try {
    const r = new URL(raw);
    if (r.protocol !== 'http:' && r.protocol !== 'https:') return null;
    return bareHost(r.hostname) === bareHost(url.hostname) ? null : r.hostname;
  } catch {
    return null;
  }
}

/**
 * @param {string} name
 * @param {string} value
 * @param {number | null} maxAge null for a browser-session cookie
 */
const cookie = (name, value, maxAge) => `${name}=${value}; ${maxAge === null ? '' : `Max-Age=${maxAge}; `}${FLAGS}`;

/**
 * Decides the visitor and session ids for one request and the Set-Cookie headers to send.
 *
 * Rules (standard 6.1): ids only for human requests that get an HTML response. A new session starts when
 * _sid is missing, the URL carries utm_source or a click id, or the Referer is an outside host.
 * Countries in noCookieCountries get no cookies and null ids (consentState 'none'). childSafe never reads or
 * mints _vid, and _sid has no Max-Age (consentState 'child'). Everything else is 'full'.
 *
 * @param {Request} request
 * @param {object} opts
 * @param {BotClass | string} opts.botClass from the site's classifyBot
 * @param {boolean} opts.isHtml true when the response is an HTML page
 * @param {boolean} [opts.childSafe] children's hosts
 * @param {string | null} [opts.country] ISO country code; defaults to request.cf.country
 * @param {readonly string[]} [opts.noCookieCountries]
 * @param {Date} [opts.now] unused today (cookies use Max-Age); kept so callers can pass a clock
 * @returns {Ids}
 */
export function assignIds(request, { botClass, isHtml, childSafe = false, country, noCookieCountries = NO_COOKIE_COUNTRIES, now } = /** @type {any} */ ({})) {
  void now;
  const cfCountry = /** @type {any} */ (request).cf?.country;
  const cc = String(country ?? cfCountry ?? '').trim().toUpperCase();
  /** @type {ConsentState} */
  const consentState = cc && noCookieCountries.includes(cc) ? 'none' : childSafe ? 'child' : 'full';
  /** @type {Ids} */
  const empty = { visitorId: null, sessionId: null, isNewVisitor: null, isNewSession: null, consentState, setCookies: [] };
  if (botClass !== 'human' || !isHtml || consentState === 'none') return empty;

  const url = new URL(request.url);
  const prev = readIds(request);
  const campaign = url.searchParams.has('utm_source') || clickIdType(url) !== null;
  const isNewSession = !prev.sessionId || campaign || outsideReferrerHost(request, url) !== null;
  const sessionId = isNewSession ? newId() : /** @type {string} */ (prev.sessionId);
  /** @type {string[]} */
  const setCookies = [];

  let visitorId = null;
  let isNewVisitor = null;
  if (!childSafe) {
    isNewVisitor = !prev.visitorId;
    visitorId = prev.visitorId ?? newId();
    setCookies.push(cookie(VID_COOKIE, visitorId, VID_MAX_AGE));
  }
  setCookies.push(cookie(SID_COOKIE, sessionId, childSafe ? null : SID_MAX_AGE));
  return { visitorId, sessionId, isNewVisitor, isNewSession, consentState, setCookies };
}

/**
 * Returns a copy of the response with the Set-Cookie headers appended. Existing Set-Cookie headers are kept.
 * When Cache-Control is missing or public it becomes "private, no-cache".
 * Never put the returned response (or anything carrying Set-Cookie) in the Cache API or a shared cache:
 * one visitor's ids would be served to everyone.
 * @param {Response} response
 * @param {string[]} setCookies
 * @returns {Response}
 */
export function withCookies(response, setCookies) {
  if (!setCookies || setCookies.length === 0) return response;
  const out = new Response(response.body, response);
  for (const c of setCookies) out.headers.append('set-cookie', c);
  // A response that sets ids must not be stored by a shared cache. Other Cache-Control values are kept.
  const cc = out.headers.get('cache-control');
  if (!cc || /\bpublic\b/i.test(cc)) out.headers.set('cache-control', 'private, no-cache');
  return out;
}

/**
 * @param {string | null} v
 * @param {number} n
 */
const cap = (v, n) => {
  const t = (v ?? '').trim();
  return t ? t.slice(0, n) : null;
};
/** @param {boolean | null | undefined} b */
const bit = (b) => (b === true ? 1 : b === false ? 0 : null);

/**
 * The extra page_views values for version 2, keyed by column name (see V2_COLS).
 * @param {Request} request
 * @param {Partial<Ids> | null | undefined} ids the result of assignIds
 */
export function v2Columns(request, ids) {
  const url = new URL(request.url);
  const h = request.headers;
  return {
    visitor_id: ids?.visitorId ?? null,
    session_id: ids?.sessionId ?? null,
    is_new_visitor: bit(ids?.isNewVisitor),
    is_new_session: bit(ids?.isNewSession),
    gpc: (h.get('sec-gpc') ?? '').trim() === '1' ? 1 : 0,
    sec_fetch_site: cap(h.get('sec-fetch-site'), 40),
    sec_fetch_dest: cap(h.get('sec-fetch-dest'), 40),
    click_id: clickIdType(url),
    utm_term: cap(url.searchParams.get('utm_term'), 200),
    utm_content: cap(url.searchParams.get('utm_content'), 200),
    consent_state: ids?.consentState ?? null,
  };
}
