import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb } from './d1.mjs';
import { handleBeacon, logEvent, serveBeacon, isKitPath, SECRET_PARAM, BODY_CAP, normalizeEvent, redactMessage, EVENT_TYPES } from '../collect.js';

const PV = 'c'.repeat(32);
const ids = { visitorId: 'a'.repeat(32), sessionId: 'b'.repeat(32) };
const quiet = () => {
  const orig = console.error;
  console.error = () => {};
  return () => (console.error = orig);
};

function beacon(body, headers = {}) {
  return new Request('https://example.com/_e', {
    method: 'POST',
    headers: { origin: 'https://example.com', 'content-type': 'text/plain', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'Mozilla/5.0 Test', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const base = (over = {}) => ({ pv_id: PV, path: '/post', seq: 1, engaged_ms: 1000, scroll_pct: 40, doc_h: 3000, wd: 0, screen_w: 390, screen_h: 844,
  viewport_w: 390, viewport_h: 700, lang: 'en-US', tz: 'America/New_York', doc_referrer: 'https://www.google.com/', nav_type: 'navigate',
  ttfb: 120, fcp: 400, lcp: 900, cls: 0.05, inp: null, events: [], ...over });
const send = (db, body, headers, opts = {}) => handleBeacon(beacon(body, headers), db, { botClass: 'human', ids, cf: { country: 'US' }, ...opts });
const eng = (db) => db.raw.prepare('SELECT * FROM page_engagement').all();
const evs = (db) => db.raw.prepare('SELECT * FROM events ORDER BY id').all();

test('stores one engagement row with request context', async () => {
  const db = makeDb();
  const res = await send(db, base());
  assert.equal(res.status, 204);
  const rows = eng(db);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.pv_id, PV);
  assert.equal(r.host, 'example.com');
  assert.equal(r.path, '/post');
  assert.equal(r.ip, '203.0.113.9');
  assert.equal(r.ua, 'Mozilla/5.0 Test');
  assert.equal(r.country, 'US');
  assert.equal(r.visitor_id, ids.visitorId);
  assert.equal(r.session_id, ids.sessionId);
  assert.equal(r.engaged_ms, 1000);
  assert.equal(r.lcp, 900);
  assert.equal(r.cls, 0.05);
  assert.equal(r.inp, null);
  assert.equal(r.sends, 1);
  assert.equal(r.ts, r.first_ts);
});

test('origin check: other hosts, null origin and missing headers are dropped', async () => {
  const db = makeDb();
  await send(db, base(), { origin: 'https://evil.example' });
  await send(db, base(), { origin: 'null' });
  await handleBeacon(new Request('https://example.com/_e', { method: 'POST', body: JSON.stringify(base()) }), db, { botClass: 'human', ids });
  assert.equal(eng(db).length, 0);
  // Referer works when Origin is absent.
  await handleBeacon(new Request('https://example.com/_e', { method: 'POST', headers: { referer: 'https://example.com/post' }, body: JSON.stringify(base()) }), db, { botClass: 'human', ids });
  assert.equal(eng(db).length, 1);
});

test('drops bots, non-POST, bad JSON, arrays, bad pv_id and bad path', async () => {
  const db = makeDb();
  for (const botClass of ['ai', 'search', 'other']) await send(db, base(), {}, { botClass });
  await handleBeacon(new Request('https://example.com/_e', { headers: { origin: 'https://example.com' } }), db, { botClass: 'human' });
  await send(db, '{not json');
  await send(db, '[1,2]');
  await send(db, '');
  await send(db, base({ pv_id: 'XYZ' }));
  await send(db, base({ path: 'https://other.example/' }));
  await send(db, base({ path: 42 }));
  assert.equal(eng(db).length, 0);
});

test('body over 4 KB is dropped, with or without content-length', async () => {
  const db = makeDb();
  const big = JSON.stringify(base({ lang: 'x'.repeat(BODY_CAP) }));
  assert.ok(big.length > BODY_CAP);
  await send(db, big);
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  await handleBeacon(new Request('https://example.com/_e', { method: 'POST', headers: { origin: 'https://example.com' }, body: stream, duplex: 'half' }), db, { botClass: 'human', ids });
  assert.equal(eng(db).length, 0);
});

test('clamps and validates every field', async () => {
  const db = makeDb();
  await send(db, base({
    engaged_ms: 1e12, scroll_pct: 250, doc_h: -5, seq: 'x', screen_w: Infinity, viewport_w: NaN, wd: 'yes',
    ttfb: -10, fcp: 1e9, lcp: '900', cls: 1e6, inp: 70000, lang: 'en US<script>', tz: 'Europe/Berlin', nav_type: 'DROP TABLE',
    doc_referrer: 'https://site.example/reset?token=abc&q=ok#frag',
  }));
  const r = eng(db)[0];
  assert.equal(r.engaged_ms, 86400000);
  assert.equal(r.scroll_pct, 100);
  assert.equal(r.doc_h, 0);
  assert.equal(r.seq, null);
  assert.equal(r.screen_w, null);
  assert.equal(r.viewport_w, null);
  assert.equal(r.wd, 0);
  assert.equal(r.ttfb, null);
  assert.equal(r.fcp, 600000);
  assert.equal(r.lcp, null);
  assert.equal(r.cls, 100);
  assert.equal(r.inp, 60000);
  assert.equal(r.lang, null);
  assert.equal(r.tz, 'Europe/Berlin');
  assert.equal(r.nav_type, null);
  assert.equal(r.doc_referrer, 'https://site.example/reset?token=[redacted]&q=ok');
});

test('upsert keeps max engaged, scroll, doc_h, seq and wd; newest non-null vitals win', async () => {
  const db = makeDb();
  await send(db, base({ seq: 1, engaged_ms: 5000, scroll_pct: 60, doc_h: 2000, lcp: 900, inp: null, wd: 0 }));
  await send(db, base({ seq: 3, engaged_ms: 9000, scroll_pct: 30, doc_h: 2500, lcp: 1200, inp: 80, wd: 1 }));
  // A late send with a lower seq does not lower anything or overwrite newer vitals.
  await send(db, base({ seq: 2, engaged_ms: 7000, scroll_pct: 50, doc_h: 1000, lcp: 1000, inp: 300, cls: null, wd: 0 }));
  const rows = eng(db);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.engaged_ms, 9000);
  assert.equal(r.scroll_pct, 60);
  assert.equal(r.doc_h, 2500);
  assert.equal(r.seq, 3);
  assert.equal(r.wd, 1);
  assert.equal(r.lcp, 1200);
  assert.equal(r.inp, 80);
  assert.equal(r.cls, 0.05);
  assert.equal(r.sends, 3);
  // A newer send with null vitals keeps the stored ones.
  await send(db, base({ seq: 4, lcp: null, inp: null }));
  assert.equal(eng(db)[0].lcp, 1200);
});

test('events: validated, redacted, capped at 10 per request', async () => {
  const db = makeDb();
  const many = Array.from({ length: 15 }, (_, i) => ({ type: 'goal', name: `g${i}` }));
  await send(db, base({ events: many }));
  assert.equal(evs(db).length, 10);

  const db2 = makeDb();
  await send(db2, base({ events: [
    { type: 'outbound', name: 'other.example', target_url: 'https://other.example/x?api_key=SECRET&id=7#top' },
    { type: 'download', name: 'pdf', target_url: 'https://example.com/a.pdf' },
    { type: 'contact', name: 'mailto', target_url: 'Example.org' },
    { type: 'contact', name: 'mailto', target_url: 'person@example.org' },
    { type: 'contact', name: 'sms', target_url: null },
    { type: 'form_submit', name: 'signup', target_url: '/subscribe?email=a@b.c' },
    { type: 'js_error', name: 'x'.repeat(500), target_url: 'https://example.com/app.js?v=1', value: 12 },
    { type: 'goal', name: 'signup', props: { plan: 'pro', n: 3, nested: { a: 1 }, ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`k${i}`, 'v'.repeat(120)])) } },
    { type: 'not_found', name: '/x' },
    { type: 'goal' },
    'junk',
  ] }));
  const e = evs(db2);
  assert.deepEqual(e.map((x) => x.type), ['outbound', 'download', 'contact', 'contact', 'form_submit', 'js_error', 'goal']);
  assert.equal(e[0].target_url, 'https://other.example/x?api_key=[redacted]&id=7');
  assert.equal(e[0].pv_id, PV);
  assert.equal(e[0].path, '/post');
  assert.equal(e[0].ip, '203.0.113.9');
  assert.equal(e[2].target_url, 'example.org');
  assert.equal(e[3].target_url, null, 'a full email address is never stored');
  assert.equal(e[4].target_url, '/subscribe');
  assert.equal(e[5].name.length, 200);
  assert.equal(e[5].target_url, 'https://example.com/app.js');
  assert.equal(e[5].value, 12);
  const props = JSON.parse(e[6].props);
  assert.equal(Object.keys(props).length, 10);
  assert.equal(props.plan, 'pro');
  assert.equal(props.n, '3');
  assert.equal(props.nested, undefined);
  assert.ok(Object.values(props).every((v) => v.length <= 100));
});

test('never throws on a failing db', async () => {
  const restore = quiet();
  try {
    const throwing = { prepare() { throw new Error('no table'); } };
    const rejecting = { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error('D1 down')) }) }), batch: () => Promise.reject(new Error('D1 down')) };
    for (const db of [throwing, rejecting, undefined, null]) {
      const res = await send(db, base({ events: [{ type: 'goal', name: 'x' }] }));
      assert.equal(res.status, 204);
      await logEvent(db, new Request('https://example.com/signup'), { type: 'goal', name: 'signup' });
    }
    // Garbage input does not throw either.
    assert.equal((await handleBeacon(beacon(base()), makeDb(), undefined)).status, 204);
    await logEvent(makeDb(), new Request('https://example.com/'), undefined);
  } finally {
    restore();
  }
});

test('logEvent writes a server-side goal with request context', async () => {
  const db = makeDb();
  const r = new Request('https://example.com/checkout?session=abc', { headers: { 'cf-connecting-ip': '2001:db8::1', 'user-agent': 'UA' } });
  Object.defineProperty(r, 'cf', { value: { country: 'CA' } });
  await logEvent(db, r, { type: 'goal', name: 'purchase', value: 49.5, props: { plan: 'pro' }, ids });
  await logEvent(db, r, { type: 'search', name: 'blue shoes' });
  const restore = quiet();
  await logEvent(db, r, { type: 'bogus', name: 'x' });
  restore();
  const e = evs(db);
  assert.equal(e.length, 2);
  assert.equal(e[0].type, 'goal');
  assert.equal(e[0].name, 'purchase');
  assert.equal(e[0].value, 49.5);
  assert.equal(e[0].path, '/checkout');
  assert.equal(e[0].ip, '2001:db8::1');
  assert.equal(e[0].country, 'CA');
  assert.equal(e[0].visitor_id, ids.visitorId);
  assert.equal(e[0].pv_id, null);
  assert.equal(e[1].name, 'blue shoes');
});

test('serveBeacon, isKitPath and SECRET_PARAM', async () => {
  const res = serveBeacon();
  assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.ok((await res.text()).length > 100);
  assert.equal(isKitPath('/t.js'), true);
  assert.equal(isKitPath('/_e'), true);
  assert.equal(isKitPath('/t.jsx'), false);
  for (const k of ['token', 'api_key', 'sig', 'code', 'password', 'auth', 'session', 'magic', 'reset', 'secret', 'jwt', 'otp']) assert.ok(SECRET_PARAM.test(k), k);
  assert.ok(!SECRET_PARAM.test('q'));
});

test('migration ALTERs are one per line and the tables exist', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../migrations/0001_traffic_v2.sql', import.meta.url), 'utf8');
  const alters = sql.split('\n').filter((l) => /ALTER TABLE/i.test(l));
  assert.equal(alters.length, 11);
  for (const l of alters) assert.match(l, /^ALTER TABLE page_views ADD COLUMN \w+ \w+;$/);
  const db = makeDb();
  const cols = db.raw.prepare('PRAGMA table_info(page_views)').all().map((c) => c.name);
  for (const c of ['visitor_id', 'session_id', 'is_new_visitor', 'is_new_session', 'gpc', 'sec_fetch_site', 'sec_fetch_dest', 'click_id', 'utm_term', 'utm_content', 'consent_state']) assert.ok(cols.includes(c), c);
  const idx = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
  for (const i of ['page_views_visitor', 'page_views_session', 'events_type', 'events_path', 'page_engagement_path', 'page_engagement_day']) assert.ok(idx.includes(i), i);
});

test('collector redacts js_error messages: URL queries and emails', () => {
  assert.equal(redactMessage('at https://example.com/a.js?token=abc#x:1:2 by bob@example.com'), 'at https://example.com/a.js by [email]');
  assert.equal(redactMessage('no urls here'), 'no urls here');
  assert.equal(redactMessage(null), null);
  const e = normalizeEvent({ type: 'js_error', name: 'GET https://api.example.com/x?key=SECRET failed for a.b@c.org' }, EVENT_TYPES);
  assert.equal(e.name, 'GET https://api.example.com/x failed for [email]');
  const long = normalizeEvent({ type: 'js_error', name: 'x'.repeat(500) }, EVENT_TYPES);
  assert.equal(long.name.length, 200);
  assert.equal(normalizeEvent({ type: 'goal', name: 'me@example.com' }, EVENT_TYPES).name, 'me@example.com', 'only js_error is redacted');
});
