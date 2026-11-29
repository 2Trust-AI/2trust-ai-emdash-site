// @ts-check
// Beacon collector, server-side events and the /t.js route (INN-41, traffic-logging-standard 6.2).
//
// POST /_e rules: same origin only, body 4 KB max, JSON only, human class only, always 204, never throws.
// Every field is validated and clamped. No field values, no typed text, no session replay.
// Writes go to the site's logs-only D1 (env.LOGS_DB): page_engagement (one row per pv_id) and events.

import { BEACON_SOURCE } from './beacon-source.js';

/** @typedef {import('./ids.js').BotClass} BotClass */
/**
 * Minimal D1 surface the kit uses.
 * @typedef {{ prepare(sql: string): { bind(...v: unknown[]): any }, batch?(stmts: any[]): Promise<unknown> }} D1Like
 */
/** @typedef {{ visitorId?: string | null, sessionId?: string | null } | null | undefined} IdsLike */

export const BEACON_PATH = '/t.js';
export const COLLECT_PATH = '/_e';
export const BODY_CAP = 4096;
export const MAX_EVENTS = 10;
export const REDACTED = '[redacted]';

// Query parameters whose values may be secrets. The standard section 2 list, plus the reference
// logger's extras (hmac, nonce, credential, t, sid, pin). Over-redacting a harmless name is fine.
export const SECRET_PARAM = /token|key|sig|signature|code|password|pass|auth|session|magic|reset|secret|jwt|otp|hmac|nonce|credential|^t$|^sid$|^pin$/i;

/** Every event type the events table holds. */
export const EVENT_TYPES = Object.freeze(['outbound', 'download', 'contact', 'form_submit', 'search', 'js_error', 'not_found', 'goal']);
/** Types the browser may send. search and not_found come from the server only. */
const BEACON_EVENT_TYPES = new Set(['outbound', 'download', 'contact', 'form_submit', 'js_error', 'goal']);

const NO_CONTENT = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

/** True for the kit's own routes. Sites skip these in page_views. @param {string} pathname */
export const isKitPath = (pathname) => pathname === BEACON_PATH || pathname === COLLECT_PATH;

/** The /t.js response. */
export function serveBeacon() {
  return new Response(BEACON_SOURCE, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=86400' },
  });
}

// ---------- validation helpers ----------

/**
 * Finite number clamped to [min, max] and rounded, else null. Values below min become null when nullBelow is set.
 * @param {unknown} v @param {number} min @param {number} max @param {{ round?: boolean, nullBelow?: boolean }} [o]
 */
export function clampNum(v, min, max, o = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < min && o.nullBelow) return null;
  const c = Math.min(max, Math.max(min, v));
  return o.round === false ? c : Math.round(c);
}

/** Trimmed string capped at n chars, or null. Non-strings are null. @param {unknown} v @param {number} n */
export function capStr(v, n) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, n) : null;
}

/** String matching re (after capping), else null. @param {unknown} v @param {number} n @param {RegExp} re */
const match = (v, n, re) => {
  const s = capStr(v, n);
  return s && re.test(s) ? s : null;
};

/**
 * http(s) URL with credentials and fragment dropped and secret-like values redacted. noQuery drops the query.
 * @param {unknown} raw @param {{ noQuery?: boolean, cap?: number }} [o]
 */
export function sanitizeUrl(raw, o = {}) {
  if (typeof raw !== 'string' || !raw) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const parts = [];
  if (!o.noQuery) for (const [k, v] of u.searchParams) parts.push(`${encodeURIComponent(k)}=${SECRET_PARAM.test(k.trim()) ? REDACTED : encodeURIComponent(v)}`);
  return `${u.protocol}//${u.host}${u.pathname}${parts.length ? `?${parts.join('&')}` : ''}`.slice(0, o.cap ?? 1000);
}

/**
 * Error text with the query and fragment dropped from any URL in it and email addresses replaced with
 * [email]. The beacon does the same; this covers old or forged clients. @param {string | null} m
 */
export function redactMessage(m) {
  if (!m) return m;
  return m.replace(/(\b[a-z][\w+.-]*:\/\/[^\s?#'"]*)[?#][^\s'"]*/gi, '$1').replace(/[\w.%+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
}

/** A site path: starts with "/", query and fragment dropped, capped. @param {unknown} v */
export function sanitizePath(v) {
  if (typeof v !== 'string' || !v.startsWith('/')) return null;
  const p = v.split(/[?#]/)[0];
  return p.slice(0, 1000);
}

/** Flat props: 10 keys max, keys 40 chars, values to strings of 100 chars. JSON text or null. @param {unknown} p */
export function sanitizeProps(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  /** @type {Record<string, string>} */
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(p)) {
    if (n >= 10) break;
    if (v === null || v === undefined || typeof v === 'object' || typeof v === 'function') continue;
    const key = String(k).slice(0, 40);
    if (!key) continue;
    out[key] = String(v).slice(0, 100);
    n++;
  }
  return n ? JSON.stringify(out) : null;
}

/** @param {Request} req */
function clientIp(req) {
  const v = (req.headers.get('cf-connecting-ip') ?? '').trim();
  if (!v || v.length > 45) return null;
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(v) || (/^[0-9a-f:.]+$/i.test(v) && v.includes(':')) ? v.toLowerCase() : null;
}

/** @param {Request} req @param {unknown} cf */
function requestMeta(req, cf) {
  const c = /** @type {any} */ (cf ?? /** @type {any} */ (req).cf ?? {});
  const ts = new Date().toISOString();
  return {
    ts,
    day: ts.slice(0, 10),
    host: new URL(req.url).host.slice(0, 200),
    ip: clientIp(req),
    ua: (req.headers.get('user-agent') ?? '').slice(0, 1000) || null,
    country: capStr(c.country, 8),
  };
}

/**
 * Validates one event. Returns the type-specific columns, or null to drop it.
 * @param {any} e
 * @param {Set<string> | readonly string[]} allowed
 */
export function normalizeEvent(e, allowed) {
  if (!e || typeof e !== 'object') return null;
  const type = typeof e.type === 'string' ? e.type : '';
  const ok = allowed instanceof Set ? allowed.has(type) : allowed.includes(type);
  if (!ok) return null;
  let name = type === 'js_error' ? capStr(redactMessage(capStr(e.name, 2000)), 200) : capStr(e.name, 100);
  let target = null;
  if (type === 'outbound' || type === 'download') target = sanitizeUrl(e.target_url);
  else if (type === 'js_error') target = sanitizeUrl(e.target_url, { noQuery: true, cap: 500 });
  else if (type === 'form_submit') target = sanitizePath(e.target_url);
  else if (type === 'contact') {
    // Scheme only, plus the domain of an email address. Never the full address or number.
    if (name !== 'mailto' && name !== 'tel') return null;
    target = name === 'mailto' ? match(typeof e.target_url === 'string' ? e.target_url.toLowerCase() : null, 100, /^[a-z0-9.-]+\.[a-z0-9-]+$/) : null;
  }
  if (type === 'goal' && !name) return null;
  return {
    type,
    name,
    target_url: target,
    value: clampNum(e.value, -1e12, 1e12, { round: false }),
    props: sanitizeProps(e.props),
  };
}

const EVENT_COLS = ['ts', 'day', 'host', 'path', 'visitor_id', 'session_id', 'pv_id', 'type', 'name', 'target_url', 'value', 'props', 'ip', 'ua', 'country'];
const INSERT_EVENT = `INSERT INTO events (${EVENT_COLS.join(', ')}) VALUES (${EVENT_COLS.map(() => '?').join(', ')})`;

const ENG_COLS = [
  'pv_id', 'ts', 'day', 'first_ts', 'last_ts', 'host', 'path', 'visitor_id', 'session_id', 'ip', 'ua', 'country',
  'engaged_ms', 'scroll_pct', 'doc_h', 'wd', 'seq', 'sends', 'screen_w', 'screen_h', 'viewport_w', 'viewport_h',
  'lang', 'tz', 'doc_referrer', 'nav_type', 'ttfb', 'fcp', 'lcp', 'cls', 'inp',
];
const VITALS = ['ttfb', 'fcp', 'lcp', 'cls', 'inp'];
const KEEP_FIRST = ['visitor_id', 'session_id', 'ip', 'ua', 'country', 'screen_w', 'screen_h', 'viewport_w', 'viewport_h', 'lang', 'tz', 'doc_referrer', 'nav_type'];
const KEEP_MAX = ['engaged_ms', 'scroll_pct', 'doc_h', 'wd', 'seq'];
// Upsert by pv_id. Counters keep the max. Vitals take the newest non-null value, judged by seq, so a late
// out-of-order send never overwrites a newer one. Context fields keep the first non-null value.
// SQLite evaluates every SET expression against the old row, so the order here does not matter.
const UPSERT_ENGAGEMENT = `INSERT INTO page_engagement (${ENG_COLS.join(', ')}) VALUES (${ENG_COLS.map(() => '?').join(', ')})
ON CONFLICT(pv_id) DO UPDATE SET
  last_ts = excluded.last_ts,
  sends = COALESCE(page_engagement.sends, 0) + 1,
  ${KEEP_MAX.map((c) => `${c} = MAX(COALESCE(page_engagement.${c}, 0), COALESCE(excluded.${c}, 0))`).join(',\n  ')},
  ${VITALS.map((c) => `${c} = CASE WHEN COALESCE(excluded.seq, 0) >= COALESCE(page_engagement.seq, 0) THEN COALESCE(excluded.${c}, page_engagement.${c}) ELSE COALESCE(page_engagement.${c}, excluded.${c}) END`).join(',\n  ')},
  ${KEEP_FIRST.map((c) => `${c} = COALESCE(page_engagement.${c}, excluded.${c})`).join(',\n  ')}`;

/** Reads at most cap bytes of the body as text. Null when it is larger. @param {Request} req @param {number} cap */
async function readCapped(req, cap) {
  const len = Number(req.headers.get('content-length'));
  if (Number.isFinite(len) && len > cap) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/** Host of the Origin header, else of the Referer, else null. @param {Request} req */
function callerHost(req) {
  for (const h of ['origin', 'referer']) {
    const v = req.headers.get(h);
    if (!v || v === 'null') continue;
    try {
      return new URL(v).host.toLowerCase();
    } catch {
      return null;
    }
  }
  return null;
}

/** @param {D1Like} db @param {any[]} stmts */
async function runAll(db, stmts) {
  if (!stmts.length) return;
  if (typeof db.batch === 'function') await db.batch(stmts);
  else for (const s of stmts) await s.run();
}

/**
 * Handles POST /_e. Always returns 204 and never throws.
 * @param {Request} request
 * @param {D1Like | undefined} db env.LOGS_DB
 * @param {{ botClass: BotClass | string, ids?: IdsLike, cf?: unknown }} opts ids from readIds(request)
 * @returns {Promise<Response>}
 */
export async function handleBeacon(request, db, { botClass, ids, cf } = /** @type {any} */ ({})) {
  try {
    if (!db || request.method !== 'POST' || botClass !== 'human') return NO_CONTENT();
    const host = new URL(request.url).host.toLowerCase();
    if (callerHost(request) !== host) return NO_CONTENT();
    const text = await readCapped(request, BODY_CAP);
    if (!text) return NO_CONTENT();
    let b;
    try {
      b = JSON.parse(text);
    } catch {
      return NO_CONTENT();
    }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return NO_CONTENT();
    const pvId = match(b.pv_id, 32, /^[0-9a-f]{32}$/);
    const path = sanitizePath(b.path);
    if (!pvId || !path) return NO_CONTENT();

    const m = requestMeta(request, cf);
    const visitorId = ids?.visitorId ?? null;
    const sessionId = ids?.sessionId ?? null;
    /** @type {Record<string, unknown>} */
    const row = {
      pv_id: pvId,
      ts: m.ts,
      day: m.day,
      first_ts: m.ts,
      last_ts: m.ts,
      host: m.host,
      path,
      visitor_id: visitorId,
      session_id: sessionId,
      ip: m.ip,
      ua: m.ua,
      country: m.country,
      engaged_ms: clampNum(b.engaged_ms, 0, 86400000),
      scroll_pct: clampNum(b.scroll_pct, 0, 100),
      doc_h: clampNum(b.doc_h, 0, 1000000),
      wd: b.wd === 1 || b.wd === true ? 1 : 0,
      seq: clampNum(b.seq, 0, 100000),
      sends: 1,
      screen_w: clampNum(b.screen_w, 0, 20000),
      screen_h: clampNum(b.screen_h, 0, 20000),
      viewport_w: clampNum(b.viewport_w, 0, 20000),
      viewport_h: clampNum(b.viewport_h, 0, 20000),
      lang: match(b.lang, 35, /^[A-Za-z0-9-]+$/),
      tz: match(b.tz, 64, /^[A-Za-z0-9_+\-/]+$/),
      doc_referrer: sanitizeUrl(b.doc_referrer, { cap: 2000 }),
      nav_type: match(b.nav_type, 20, /^[a-z_-]+$/),
      ttfb: clampNum(b.ttfb, 0, 600000, { nullBelow: true }),
      fcp: clampNum(b.fcp, 0, 600000, { nullBelow: true }),
      lcp: clampNum(b.lcp, 0, 600000, { nullBelow: true }),
      cls: clampNum(b.cls, 0, 100, { round: false, nullBelow: true }),
      inp: clampNum(b.inp, 0, 60000, { nullBelow: true }),
    };
    const stmts = [db.prepare(UPSERT_ENGAGEMENT).bind(...ENG_COLS.map((c) => row[c]))];
    const evs = Array.isArray(b.events) ? b.events.slice(0, MAX_EVENTS) : [];
    for (const raw of evs) {
      const e = normalizeEvent(raw, BEACON_EVENT_TYPES);
      if (!e) continue;
      /** @type {Record<string, unknown>} */
      const er = { ...m, path, visitor_id: visitorId, session_id: sessionId, pv_id: pvId, ...e };
      stmts.push(db.prepare(INSERT_EVENT).bind(...EVENT_COLS.map((c) => er[c] ?? null)));
    }
    await runAll(db, stmts);
  } catch (err) {
    console.error('beacon log failed', String(err));
  }
  return NO_CONTENT();
}

/**
 * Records a server-side event (signup, subscribe, checkout, purchase as type 'goal'; also 'search' with the
 * term as name, 'not_found', and the browser types). Path, IP, UA and country come from the request.
 * Never throws.
 * @param {D1Like | undefined} db env.LOGS_DB
 * @param {Request} request the request that produced the event
 * @param {{ type: string, name?: string | null, value?: number | null, props?: Record<string, unknown> | null, ids?: IdsLike, targetUrl?: string | null, cf?: unknown }} ev
 * @returns {Promise<void>}
 */
export async function logEvent(db, request, { type, name = null, value = null, props = null, ids = null, targetUrl = null, cf } = /** @type {any} */ ({})) {
  try {
    if (!db) return;
    const e = normalizeEvent({ type, name, value, props, target_url: targetUrl }, EVENT_TYPES);
    if (!e) {
      console.error('logEvent: dropped invalid event', String(type));
      return;
    }
    const m = requestMeta(request, cf);
    /** @type {Record<string, unknown>} */
    const er = { ...m, path: sanitizePath(new URL(request.url).pathname), visitor_id: ids?.visitorId ?? null, session_id: ids?.sessionId ?? null, pv_id: null, ...e };
    await db.prepare(INSERT_EVENT).bind(...EVENT_COLS.map((c) => er[c] ?? null)).run();
  } catch (err) {
    console.error('event log failed', String(err));
  }
}
