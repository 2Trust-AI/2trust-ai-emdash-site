import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readIds, assignIds, withCookies, v2Columns, parseCookies, newId, NO_COOKIE_COUNTRIES, V2_COLS } from '../ids.js';

const VID = 'a'.repeat(32);
const SID = 'b'.repeat(32);
const req = (url = 'https://example.com/page', headers = {}) => new Request(url, { headers });
const human = { botClass: 'human', isHtml: true, country: 'US' };

test('parseCookies and readIds validate 32 lowercase hex', () => {
  assert.equal(parseCookies('a=1; b = 2 ;c').get('b'), '2');
  assert.deepEqual(readIds(req(undefined, { cookie: `_vid=${VID}; _sid=${SID}` })), { visitorId: VID, sessionId: SID });
  assert.deepEqual(readIds(req(undefined, { cookie: `_vid=${VID.toUpperCase()}; _sid=xyz` })), { visitorId: null, sessionId: null });
  assert.deepEqual(readIds(req(undefined, { cookie: `_vid=${VID}0` })), { visitorId: null, sessionId: null });
  assert.deepEqual(readIds(req()), { visitorId: null, sessionId: null });
  assert.match(newId(), /^[0-9a-f]{32}$/);
  assert.notEqual(newId(), newId());
});

test('first visit mints both ids with the right cookie flags', () => {
  const r = assignIds(req(), human);
  assert.match(r.visitorId, /^[0-9a-f]{32}$/);
  assert.match(r.sessionId, /^[0-9a-f]{32}$/);
  assert.equal(r.isNewVisitor, true);
  assert.equal(r.isNewSession, true);
  assert.equal(r.consentState, 'full');
  assert.equal(r.setCookies.length, 2);
  assert.equal(r.setCookies[0], `_vid=${r.visitorId}; Max-Age=34560000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  assert.equal(r.setCookies[1], `_sid=${r.sessionId}; Max-Age=1800; Path=/; HttpOnly; Secure; SameSite=Lax`);
});

test('returning visitor in a live session keeps ids and renews cookies', () => {
  const r = assignIds(req('https://example.com/x', { cookie: `_vid=${VID}; _sid=${SID}`, referer: 'https://example.com/' }), human);
  assert.equal(r.visitorId, VID);
  assert.equal(r.sessionId, SID);
  assert.equal(r.isNewVisitor, false);
  assert.equal(r.isNewSession, false);
  assert.equal(r.setCookies.length, 2);
  assert.ok(r.setCookies[1].startsWith(`_sid=${SID};`));
});

test('www and bare host count as the same site; empty referrer is ignored', () => {
  const c = { cookie: `_vid=${VID}; _sid=${SID}` };
  assert.equal(assignIds(req('https://www.example.com/', { ...c, referer: 'https://example.com/a' }), human).isNewSession, false);
  assert.equal(assignIds(req('https://example.com/', { ...c, referer: '' }), human).isNewSession, false);
  assert.equal(assignIds(req('https://example.com/', { ...c, referer: 'not a url' }), human).isNewSession, false);
});

test('new session on missing _sid, utm_source, click id or outside referrer', () => {
  const c = `_vid=${VID}; _sid=${SID}`;
  const cases = [
    req('https://example.com/', { cookie: `_vid=${VID}` }),
    req('https://example.com/?utm_source=news', { cookie: c }),
    req('https://example.com/?gclid=abc', { cookie: c }),
    req('https://example.com/?li_fat_id=abc', { cookie: c }),
    req('https://example.com/', { cookie: c, referer: 'https://www.google.com/' }),
  ];
  for (const r of cases) {
    const ids = assignIds(r, human);
    assert.equal(ids.isNewSession, true, r.url);
    assert.notEqual(ids.sessionId, SID);
    assert.equal(ids.visitorId, VID);
    assert.equal(ids.isNewVisitor, false);
  }
});

test('bots and non-HTML responses get nothing', () => {
  for (const botClass of ['search', 'ai', 'other']) {
    const r = assignIds(req(), { ...human, botClass });
    assert.equal(r.visitorId, null);
    assert.equal(r.sessionId, null);
    assert.equal(r.isNewSession, null);
    assert.deepEqual(r.setCookies, []);
  }
  const r = assignIds(req(), { ...human, isHtml: false });
  assert.deepEqual(r.setCookies, []);
  assert.equal(r.visitorId, null);
});

test('childSafe: no _vid, session cookie without Max-Age', () => {
  const r = assignIds(req(undefined, { cookie: `_vid=${VID}` }), { ...human, childSafe: true });
  assert.equal(r.visitorId, null);
  assert.equal(r.isNewVisitor, null);
  assert.equal(r.consentState, 'child');
  assert.equal(r.setCookies.length, 1);
  assert.equal(r.setCookies[0], `_sid=${r.sessionId}; Path=/; HttpOnly; Secure; SameSite=Lax`);
  assert.ok(!r.setCookies.some((c) => c.startsWith('_vid')));
});

test('no-cookie countries get no cookies and consent_state none', () => {
  assert.equal(NO_COOKIE_COUNTRIES.length, 32);
  for (const country of ['DE', 'FR', 'gb', 'CH', 'NO', 'IS', 'LI']) {
    const r = assignIds(req(undefined, { cookie: `_vid=${VID}; _sid=${SID}` }), { ...human, country });
    assert.equal(r.consentState, 'none', country);
    assert.equal(r.visitorId, null);
    assert.equal(r.sessionId, null);
    assert.deepEqual(r.setCookies, []);
  }
  // childSafe in the EU is still none: stricter wins.
  assert.equal(assignIds(req(), { ...human, country: 'IE', childSafe: true }).consentState, 'none');
  // A custom list overrides the default.
  assert.equal(assignIds(req(), { ...human, country: 'DE', noCookieCountries: [] }).consentState, 'full');
  // Country falls back to request.cf.country.
  const r = req();
  Object.defineProperty(r, 'cf', { value: { country: 'NL' } });
  assert.equal(assignIds(r, { botClass: 'human', isHtml: true }).consentState, 'none');
});

test('withCookies appends and keeps existing Set-Cookie headers', () => {
  const h = new Headers({ 'content-type': 'text/html' });
  h.append('set-cookie', 'app=1; Path=/');
  const res = new Response('<p>hi</p>', { status: 201, headers: h });
  const out = withCookies(res, ['_vid=x; Path=/', '_sid=y; Path=/']);
  assert.equal(out.status, 201);
  assert.deepEqual(out.headers.getSetCookie(), ['app=1; Path=/', '_vid=x; Path=/', '_sid=y; Path=/']);
  assert.equal(withCookies(res, []), res);
});

test('v2Columns maps ids and request headers', async () => {
  const r = req('https://example.com/?fbclid=SECRETVALUE&utm_term=shoes&utm_content=ad1', {
    'sec-gpc': '1', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document',
  });
  const ids = assignIds(r, human);
  const c = v2Columns(r, ids);
  assert.deepEqual(Object.keys(c), [...V2_COLS]);
  assert.equal(c.visitor_id, ids.visitorId);
  assert.equal(c.is_new_visitor, 1);
  assert.equal(c.is_new_session, 1);
  assert.equal(c.gpc, 1);
  assert.equal(c.sec_fetch_site, 'cross-site');
  assert.equal(c.sec_fetch_dest, 'document');
  assert.equal(c.click_id, 'fbclid');
  assert.ok(!Object.values(c).includes('SECRETVALUE'));
  assert.equal(c.utm_term, 'shoes');
  assert.equal(c.utm_content, 'ad1');
  assert.equal(c.consent_state, 'full');
  const none = v2Columns(req(), null);
  assert.equal(none.visitor_id, null);
  assert.equal(none.gpc, 0);
  assert.equal(none.is_new_session, null);
});

test('withCookies sets Cache-Control private, no-cache when missing or public, keeps others', async () => {
  const mk = (cc) => {
    const h = new Headers({ 'content-type': 'text/html' });
    if (cc) h.set('cache-control', cc);
    h.append('set-cookie', 'app=1; Path=/');
    return new Response('<p>hi</p>', { status: 203, headers: h });
  };
  const none = withCookies(mk(null), ['_sid=y; Path=/']);
  assert.equal(none.headers.get('cache-control'), 'private, no-cache');
  assert.equal(none.status, 203);
  assert.equal(none.headers.get('content-type'), 'text/html');
  assert.deepEqual(none.headers.getSetCookie(), ['app=1; Path=/', '_sid=y; Path=/']);
  assert.equal(await none.text(), '<p>hi</p>');
  assert.equal(withCookies(mk('public, max-age=600'), ['_sid=y']).headers.get('cache-control'), 'private, no-cache');
  assert.equal(withCookies(mk('Public'), ['_sid=y']).headers.get('cache-control'), 'private, no-cache');
  for (const cc of ['no-store', 'private, max-age=60', 'no-cache']) {
    assert.equal(withCookies(mk(cc), ['_sid=y']).headers.get('cache-control'), cc);
  }
  const untouched = mk('public, max-age=600');
  assert.equal(withCookies(untouched, []), untouched);
  assert.equal(untouched.headers.get('cache-control'), 'public, max-age=600');
  assert.equal(withCookies(untouched, null), untouched);
});

test('withCookies keeps a streaming body', async () => {
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('a')); c.enqueue(new TextEncoder().encode('b')); c.close(); } });
  const out = withCookies(new Response(body), ['_sid=y']);
  assert.equal(await out.text(), 'ab');
});
