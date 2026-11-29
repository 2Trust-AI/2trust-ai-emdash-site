import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { BEACON_SOURCE } from '../beacon-source.js';
import { compact } from '../build.mjs';

test('beacon source parses', () => {
  assert.doesNotThrow(() => new Function(BEACON_SOURCE));
  assert.doesNotThrow(() => new Function(readFileSync(new URL('../beacon.js', import.meta.url), 'utf8')));
});

test('beacon-source.js is up to date with beacon.js', () => {
  const fresh = compact(readFileSync(new URL('../beacon.js', import.meta.url), 'utf8')) + '\n';
  assert.equal(BEACON_SOURCE, fresh, 'run node build.mjs');
});

test('beacon size budget', () => {
  assert.ok(gzipSync(BEACON_SOURCE).length < 3072, `gzip ${gzipSync(BEACON_SOURCE).length}`);
  assert.ok(Buffer.byteLength(BEACON_SOURCE) < 6144, `raw ${Buffer.byteLength(BEACON_SOURCE)}`);
});

test('beacon uses no storage, cookies or fingerprinting APIs', () => {
  for (const bad of ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'canvas', 'getContext', 'innerHTML', 'outerHTML', 'textContent', 'input']) {
    assert.ok(!BEACON_SOURCE.includes(bad), bad);
  }
});

// Runs the beacon against a small fake browser and checks what it sends.
function fakeBrowser({ webdriver = false, win = {} } = {}) {
  const listeners = {};
  const on = (target) => (t, fn) => ((listeners[`${target}:${t}`] ??= []).push(fn));
  const fire = (target, t, e = {}) => (listeners[`${target}:${t}`] ?? []).forEach((fn) => fn(e));
  let clock = 0;
  const sent = [];
  const loc = { pathname: '/a', href: 'https://example.com/a', origin: 'https://example.com', host: 'example.com' };
  const document = {
    visibilityState: 'visible', referrer: 'https://www.google.com/', hasFocus: () => true,
    documentElement: { scrollHeight: 2000 }, body: { scrollHeight: 2000 }, addEventListener: on('d'),
  };
  const window = {
    scrollY: 0, innerHeight: 500, innerWidth: 400, addEventListener: on('w'),
    performance: { now: () => clock, getEntriesByType: () => [{ type: 'navigate', responseStart: 80, activationStart: 0 }] },
    JSON, ...win,
  };
  const navigator = {
    webdriver, language: 'en-US',
    sendBeacon: (url, blob) => { sent.push({ url, blob }); return true; },
  };
  const history = { pushState(s, t, u) { loc.pathname = u; }, replaceState(s, t, u) { loc.pathname = u; } };
  const intervals = [];
  const g = {
    window, document, navigator, location: loc, history, screen: { width: 400, height: 800 },
    crypto: globalThis.crypto, Blob, URL, Intl, Uint8Array, Math, String, Object, PerformanceObserver: undefined,
    fetch: () => { throw new Error('no fetch'); }, setInterval: (fn) => intervals.push(fn),
  };
  const run = new Function(...Object.keys(g), BEACON_SOURCE);
  run(...Object.values(g));
  const bodies = async () => Promise.all(sent.map(async (s) => JSON.parse(await s.blob.text())));
  return { window, document, loc, history, fire, sent, bodies, intervals, advance: (ms) => (clock += ms), setClock: (ms) => (clock = ms) };
}

test('engaged time from timestamps, idle cap, scroll depth, send on hide', async () => {
  const b = fakeBrowser({ webdriver: true });
  b.advance(10000);
  b.fire('w', 'scroll');
  b.window.scrollY = 1500;
  b.advance(10000);
  b.fire('w', 'scroll');
  // 2 minutes idle: only 60 s after the last activity count.
  b.advance(120000);
  b.document.visibilityState = 'hidden';
  b.fire('d', 'visibilitychange');
  const [p] = await b.bodies();
  assert.equal(b.sent[0].url, '/_e');
  assert.equal(b.sent[0].blob.type, 'text/plain');
  assert.match(p.pv_id, /^[0-9a-f]{32}$/);
  assert.equal(p.path, '/a');
  assert.equal(p.seq, 1);
  assert.equal(p.engaged_ms, 80000);
  assert.equal(p.scroll_pct, 100);
  assert.equal(p.doc_h, 2000);
  assert.equal(p.wd, 1);
  assert.equal(p.ttfb, 80);
  assert.equal(p.nav_type, 'navigate');
  // pagehide right after with nothing new does not send again.
  b.fire('w', 'pagehide');
  assert.equal(b.sent.length, 1);
});

test('SPA navigation and bfcache restore start new page views', async () => {
  const b = fakeBrowser();
  b.advance(2000);
  b.history.pushState({}, '', '/b');
  b.advance(1000);
  b.fire('w', 'pagehide');
  b.fire('w', 'pageshow', { persisted: true });
  const ps = await b.bodies();
  assert.equal(ps[0].path, '/a');
  assert.equal(ps[1].path, '/b');
  assert.equal(ps[1].nav_type, 'spa');
  assert.equal(ps[1].doc_referrer, 'https://example.com/a');
  assert.notEqual(ps[0].pv_id, ps[1].pv_id);
  assert.equal(ps.length, 2, 'the restored page view sends on its next hide');
  const pvB = ps[1].pv_id;
  b.document.visibilityState = 'hidden';
  b.fire('d', 'visibilitychange');
  const ps2 = await b.bodies();
  assert.equal(ps2.length, 3);
  assert.equal(ps2[2].nav_type, 'back_forward_cache');
  assert.notEqual(ps2[2].pv_id, pvB);
});

test('15 s engaged send, goals and outbound links', async () => {
  const b = fakeBrowser();
  b.window.track('signup', { plan: 'pro', big: 'x'.repeat(500) });
  for (let i = 0; i < 4; i++) { b.advance(5000); b.fire('w', 'keydown'); b.intervals[0](); }
  assert.equal(b.sent.length, 1);
  const a = { href: 'https://other.example/p?token=abc&x=1', closest: () => a };
  b.fire('d', 'click', { target: { closest: () => a } });
  const m = { href: 'mailto:Person@Example.org?subject=hi', closest: () => m };
  b.fire('d', 'click', { target: { closest: () => m } });
  b.fire('w', 'pagehide');
  const ps = await b.bodies();
  assert.ok(ps[0].engaged_ms >= 15000);
  assert.equal(ps[0].events[0].type, 'goal');
  assert.equal(ps[0].events[0].props.big.length, 100);
  const evs = ps[1].events;
  assert.equal(evs[0].type, 'outbound');
  assert.equal(evs[0].target_url, 'https://other.example/p?token=[redacted]&x=1');
  assert.deepEqual([evs[1].type, evs[1].name, evs[1].target_url], ['contact', 'mailto', 'example.org']);
});

test('a beacon error inside history hooks never reaches the host page', () => {
  let boom = false;
  const b = fakeBrowser();
  // send() reads innerWidth, so this makes route() throw inside the beacon.
  Object.defineProperty(b.window, 'innerWidth', { get() { if (boom) throw new Error('boom'); return 400; } });
  boom = true;
  assert.doesNotThrow(() => b.history.pushState({}, '', '/b'));
  assert.equal(b.loc.pathname, '/b', 'the original pushState still ran');
  assert.doesNotThrow(() => b.history.replaceState({}, '', '/c'));
  assert.equal(b.loc.pathname, '/c');
  b.loc.pathname = '/d';
  assert.doesNotThrow(() => b.fire('w', 'popstate'));
});

test('replaceState to a new path starts a new page view', async () => {
  const b = fakeBrowser();
  b.history.replaceState({}, '', '/r');
  b.fire('w', 'pagehide');
  const ps = await b.bodies();
  assert.deepEqual(ps.map((p) => p.path), ['/a', '/r']);
});

test('an existing window.track is kept and window.__t.track always exists', async () => {
  const mine = () => 'site';
  const b = fakeBrowser({ win: { track: mine } });
  assert.equal(b.window.track, mine);
  assert.equal(typeof b.window.__t.track, 'function');
  b.window.__t.track('signup');
  b.fire('w', 'pagehide');
  const [p] = await b.bodies();
  assert.equal(p.events[0].type, 'goal');
  assert.equal(p.events[0].name, 'signup');
  const b2 = fakeBrowser();
  assert.equal(b2.window.track, b2.window.__t.track);
});

test('js_error messages drop URL queries and emails', async () => {
  const b = fakeBrowser();
  b.fire('w', 'error', { message: 'Failed https://api.example.com/v1/u?token=abc&id=9#frag for jane.doe+x@mail.example.co.uk', filename: 'https://example.com/app.js?v=2', lineno: 7 });
  b.fire('w', 'unhandledrejection', { reason: new Error('fetch http://x.test/p?q=secret failed, contact a@b.io') });
  b.fire('w', 'pagehide');
  const [p] = await b.bodies();
  assert.equal(p.events[0].name, 'Failed https://api.example.com/v1/u for [email]');
  assert.equal(p.events[0].target_url, 'https://example.com/app.js');
  assert.equal(p.events[1].name, 'fetch http://x.test/p failed, contact [email]');
  assert.ok(!JSON.stringify(p).includes('secret'));
});
