// First-party engagement beacon (INN-41, traffic-logging-standard 6.2). The site Worker serves it at /t.js.
// It posts JSON to /_e on the same origin. Each send carries cumulative values; the server keeps the max.
// No cookies, no storage, no fingerprinting, no typed text, no DOM capture.
// build.mjs strips comment lines and indentation into beacon-source.js, so keep comments on their own lines.
(function () {
  var w = window, d = document, n = navigator, L = location, P = w.performance;
  if (w.__tk || !P || !P.now || !w.JSON) return;
  w.__tk = 1;
  var IDLE = 60000;
  var SECRET = /token|key|sig|signature|code|password|pass|auth|session|magic|reset|secret|jwt|otp|hmac|nonce|credential|^t$|^sid$|^pin$/i;
  var DL = /\.(pdf|zip|csv|xlsx|docx|pptx|mp3|mp4|dmg|exe)$/i;
  var clk = function () { return P.now(); };
  var tz, pv0, stop = 1 / 0;
  // Per page view: id, path, referrer, nav type, engaged ms, clock start (null = stopped), last activity,
  // scroll %, doc height, send count, event queue, 15 s sent, error count, last signature.
  var pv, path, ref, nav, eng, on, act, scr, docH, seq, q, s15, errs, last;
  // Web Vitals: ttfb, fcp, lcp, cls, inp, plus the current CLS session window (sum, start, last).
  var ttfb, fcp, lcp, cls, inp, cs, c0, c1;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (x) {}

  function sup(t) {
    try { return PerformanceObserver.supportedEntryTypes.indexOf(t) > -1; } catch (x) { return false; }
  }

  function hex() {
    var a = new Uint8Array(16), s = '', i;
    crypto.getRandomValues(a);
    for (i = 0; i < 16; i++) s += (a[i] + 256).toString(16).slice(1);
    return s;
  }

  function start(navType, referrer) {
    pv = hex(); path = L.pathname; ref = referrer || null; nav = navType;
    eng = 0; on = null; act = clk(); scr = 0; docH = 0; seq = 0; q = []; s15 = 0; errs = 0; last = '';
    ttfb = fcp = lcp = inp = null; cls = sup('layout-shift') ? 0 : null; cs = 0;
    tick(); depth();
  }

  // Engaged time comes from timestamps, not tick counts. The clock runs while the tab is visible and
  // focused and the last pointer, key, scroll or touch activity is under 60 s old.
  function tick() {
    var t = clk();
    if (on !== null) { eng += Math.max(0, Math.min(t, act + IDLE) - on); on = null; }
    if (d.visibilityState == 'visible' && d.hasFocus() && t - act < IDLE) on = t;
  }

  function depth() {
    var h = Math.max(d.documentElement.scrollHeight, d.body ? d.body.scrollHeight : 0);
    if (h > docH) docH = h;
    if (h) scr = Math.max(scr, Math.min(100, Math.round((w.scrollY + w.innerHeight) / h * 100)));
  }

  function send() {
    tick(); depth();
    var e = q.splice(0, 10), sig = [Math.round(eng), scr, fcp, lcp, cls, inp].join(), o, b;
    if (seq && !e.length && sig == last) return;
    last = sig;
    o = { pv_id: pv, path: path, seq: ++seq, engaged_ms: Math.round(eng), scroll_pct: scr, doc_h: docH,
      wd: n.webdriver ? 1 : 0, screen_w: screen.width, screen_h: screen.height, viewport_w: w.innerWidth,
      viewport_h: w.innerHeight, lang: n.language, tz: tz, doc_referrer: ref, nav_type: nav,
      ttfb: ttfb, fcp: fcp, lcp: lcp, cls: cls, inp: inp, events: e };
    b = new Blob([JSON.stringify(o)], { type: 'text/plain' });
    // The server drops bodies over 4 KB, so drop the events rather than lose the engagement.
    if (b.size > 4000) { o.events = []; b = new Blob([JSON.stringify(o)], { type: 'text/plain' }); }
    try { if (n.sendBeacon && n.sendBeacon('/_e', b)) return; } catch (x) {}
    try { fetch('/_e', { method: 'POST', body: b, keepalive: true, credentials: 'same-origin' }); } catch (x) {}
  }

  function ev(type, name, url, value, props) {
    if (q.length < 30) q.push({ type: type, name: name, target_url: url, value: value, props: props });
    if (q.length >= 10) send();
  }

  // URL with fragment and credentials dropped and secret-like param values replaced. noQuery drops the query.
  function clean(u, noQuery) {
    var x = new URL(u, L.href), p = [];
    if (!noQuery) x.searchParams.forEach(function (v, k) {
      p.push(encodeURIComponent(k) + '=' + (SECRET.test(k) ? '[redacted]' : encodeURIComponent(v)));
    });
    return (x.origin + x.pathname + (p.length ? '?' + p.join('&') : '')).slice(0, 500);
  }

  function obs(type, cb, opts) {
    try {
      var po = new PerformanceObserver(function (l) { l.getEntries().forEach(cb); });
      opts = opts || {}; opts.type = type; opts.buffered = true;
      po.observe(opts);
    } catch (x) {}
  }

  function stopLcp() { if (stop > clk()) stop = clk(); }

  // Runs inside the host page's history calls, so it must never throw into the SPA's navigation.
  function route() {
    try { if (L.pathname != path) { send(); start('spa', L.origin + path); } } catch (x) {}
  }

  // Error text with URL queries and fragments dropped and email addresses replaced, capped at 200 chars.
  function red(m) {
    return String(m).replace(/(\b[a-z][\w+.-]*:\/\/[^\s?#'"]*)[?#][^\s'"]*/gi, '$1').replace(/[\w.%+-]+@[\w-]+(\.[\w-]+)+/g, '[email]').slice(0, 200);
  }

  function click(e) {
    try {
      var a = e.target && e.target.closest && e.target.closest('a[href]'), h, x, m;
      if (!a) return;
      h = String(a.href);
      if (/^mailto:/i.test(h)) {
        m = h.match(/@([^?,;&\s]+)/);
        return ev('contact', 'mailto', m ? m[1].toLowerCase().slice(0, 100) : null);
      }
      if (/^tel:/i.test(h)) return ev('contact', 'tel', null);
      x = new URL(h);
      if (!/^https?:$/.test(x.protocol)) return;
      m = x.pathname.match(DL);
      if (m) ev('download', m[1].toLowerCase(), clean(h));
      else if (x.host != L.host) ev('outbound', x.hostname, clean(h));
    } catch (x) {}
  }

  start('navigate', d.referrer);
  pv0 = pv;
  try {
    var nv = P.getEntriesByType('navigation')[0];
    if (nv) { nav = nv.type; ttfb = Math.round(Math.max(0, nv.responseStart - (nv.activationStart || 0))); }
  } catch (x) {}

  obs('paint', function (e) {
    if (e.name == 'first-contentful-paint' && pv == pv0) fcp = Math.round(e.startTime);
  });
  // LCP: the last candidate before the first input or the first hide.
  obs('largest-contentful-paint', function (e) {
    if (pv == pv0 && e.startTime < stop) lcp = Math.round(e.startTime);
  });
  // CLS: largest session window (shifts under 1 s apart, window at most 5 s), ignoring shifts after input.
  obs('layout-shift', function (e) {
    if (e.hadRecentInput) return;
    if (cs && e.startTime - c1 < 1000 && e.startTime - c0 < 5000) cs += e.value;
    else { cs = e.value; c0 = e.startTime; }
    c1 = e.startTime;
    if (cs > cls) cls = Math.round(cs * 10000) / 10000;
  });
  // INP approximation: the worst interaction duration seen (true INP takes a high percentile across
  // interactions). Interactions under the 40 ms threshold are not reported, so a fast page stays null.
  obs('event', function (e) {
    if (e.interactionId && e.duration > (inp || 0)) inp = Math.round(e.duration);
  }, { durationThreshold: 40 });

  ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach(function (t) {
    w.addEventListener(t, function () {
      if (t == 'pointerdown' || t == 'keydown') stopLcp();
      if (t == 'scroll') depth();
      if (on === null || clk() - act > 1000) { tick(); act = clk(); tick(); }
    }, { capture: true, passive: true });
  });
  w.addEventListener('focus', tick);
  w.addEventListener('blur', tick);
  d.addEventListener('visibilitychange', function () {
    tick();
    if (d.visibilityState == 'hidden') { stopLcp(); send(); }
  });
  w.addEventListener('pagehide', function () { stopLcp(); send(); });
  w.addEventListener('pageshow', function (e) { if (e.persisted) start('back_forward_cache', d.referrer); });

  ['pushState', 'replaceState'].forEach(function (k) {
    var f = history[k];
    if (f) history[k] = function () { var r = f.apply(this, arguments); route(); return r; };
  });
  w.addEventListener('popstate', route);

  d.addEventListener('click', click, true);
  d.addEventListener('auxclick', click, true);
  d.addEventListener('submit', function (e) {
    try {
      var f = e.target;
      ev('form_submit', (f.id || f.getAttribute('name') || '').slice(0, 100) || null, new URL(f.getAttribute('action') || '', L.href).pathname);
    } catch (x) {}
  }, true);
  w.addEventListener('error', function (e) {
    try { if (e.message && errs++ < 5) ev('js_error', red(e.message), e.filename ? clean(e.filename, 1) : null, e.lineno || null); } catch (x) {}
  });
  w.addEventListener('unhandledrejection', function (e) {
    try { var r = e.reason; if (errs++ < 5) ev('js_error', red((r && r.message) || r), null, null); } catch (x) {}
  });

  // Goals: window.track('signup', { plan: 'pro' }). Flat props, 10 keys max, values become strings of 100 chars max.
  // Always on window.__t.track; window.track only when the page has not defined its own.
  w.__t = { track: function (name, props) {
    var o = {}, k = 0, i;
    if (props && typeof props == 'object') for (i in props) {
      if (k < 10 && Object.prototype.hasOwnProperty.call(props, i)) { o[String(i).slice(0, 40)] = String(props[i]).slice(0, 100); k++; }
    }
    ev('goal', String(name).slice(0, 100), null, null, o);
  } };
  if (w.track === void 0) w.track = w.__t.track;

  // One send at 15 s of engaged time, so long reads on mobile survive a killed tab.
  setInterval(function () {
    tick();
    if (!s15 && eng >= 15000) { s15 = 1; send(); }
  }, 5000);
})();
