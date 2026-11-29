# Traffic kit, site side (INN-41)

Add-on for a site Worker that already has the `traffic.ts` port (`buildRow`, `logView`, `page_views`). Adds visitor and session ids, the `/t.js` engagement beacon, `/_e` collection and goal events. Contract: `playbooks/traffic-logging-standard.md` sections 1, 2 and 6. Copy the folder into the site (for example `src/traffic-kit/`); do not rewrite it. Plain ES modules, no dependencies, Workers and Node 22+.

## Steps
1. Migration: copy `migrations/0001_traffic_v2.sql` to the site's next number and run it on the logs D1 (`wrangler d1 migrations apply <site>-logs --remote`). Delete any ALTER line whose column already exists. If the logs D1 already has an `events` table with a different shape, rename it first (`ALTER TABLE events RENAME TO events_old`). The migration uses `CREATE TABLE IF NOT EXISTS`, so it would silently keep the old table and the kit's inserts would fail.
2. Ids: in `fetch`, after building the response and before `buildRow`: `const ids = assignIds(request, { botClass: bot.cls, isHtml: res.headers.get('content-type')?.startsWith('text/html') ?? false, childSafe: false })`. Use the site's own `classifyBot`; the kit never classifies bots.
3. Row: spread `v2Columns(request, ids)` into the row and append `V2_COLS` to `COLS`, so the INSERT carries the 11 new columns.
4. Cookies: `return withCookies(res, ids.setCookies)`. Never put that response, or any response with Set-Cookie, in the Cache API or `cf.cacheEverything`. One visitor's ids would be served to everyone.
5. Routes, before anything else: `if (url.pathname === '/t.js') return serveBeacon();` and `if (url.pathname === '/_e' && request.method === 'POST') return handleBeacon(request, env.LOGS_DB, { botClass: bot.cls, ids: readIds(request), cf: request.cf });`. Skip both in `page_views`: `if (isKitPath(url.pathname)) return;` in `viewKind`. Assets-only sites need `run_worker_first` covering `/t.js` and `/_e`.
6. Script tag on every HTML page: `<script src="/t.js" defer></script>`. Goals from the page: `window.track('signup', { plan: 'pro' })` (flat props, 10 keys, values cut to 100 chars). If the page already defines `window.track`, the kit leaves it alone; use `window.__t.track` instead.
7. Server goals (more reliable than the browser): `ctx.waitUntil(logEvent(env.LOGS_DB, request, { type: 'goal', name: 'subscribe', value: 9, ids: readIds(request) }))`. Also `type: 'search'` with the term as `name`, and `type: 'not_found'` on 404s.
8. Child-safe hosts (santaswindow.com child pages, live.santaswindow.com): `childSafe: true`. No `_vid` ever, `_sid` is a browser-session cookie, `consent_state` is `child`. Retention per SANTA-421; the santa session owns the COPPA check.
9. Rate limit: add a Cloudflare rate limiting rule (Security, WAF, Rate limiting rules) on the zone for `http.request.uri.path eq "/_e"`, counted per IP, for example 60 requests per 10 seconds with action Block. `/_e` writes a D1 row per request, so one script could otherwise flood the logs.
10. Long Beach (lbpd.p3labs.ai): no ids and no script tag on the question, voice and referral endpoints (CLIENTS-13, CLIENTS-23).

## EU, EEA, UK and Switzerland
`assignIds` sets no cookies and returns null ids for the 27 EU states plus IS, LI, NO, GB and CH (`NO_COOKIE_COUNTRIES`, from `request.cf.country` or the `country` option). Those rows get `consent_state = 'none'`, others `full` (or `child`). A site that adds a consent banner can pass `noCookieCountries: []` once consent is given. The beacon itself stores nothing on the device; drop the script tag too if the site's counsel wants zero client-side measurement there.

## Privacy page (same PR)
"We use a first-party cookie that recognizes a returning browser, and we measure time on page and scroll depth. We keep IP addresses, user agents, referrers and approximate location with no fixed deletion date, for analytics and security. We do not use these cookies for visitors in the EU, EEA, UK or Switzerland." Children's sites use the SANTA-421 wording instead.

## Reporting rule
Beacon coverage is reported, not assumed. A page view with no `page_engagement` row (beacon blocked, tab killed, bot, SPA quirks) has unknown dwell time, never zero seconds. Dashboards show coverage (beacon rows / human HTML views) and fall back to the gap to the next view, per standard 6.4. Rows with `wd = 1` are automated browsers; exclude them from human reports.

## Verify after deploy
- [ ] A real browser load shows `_vid` (Max-Age 34560000) and `_sid` (Max-Age 1800), both HttpOnly, Secure, SameSite=Lax.
- [ ] `SELECT visitor_id, session_id, consent_state FROM page_views ORDER BY id DESC LIMIT 5` shows filled ids for your view.
- [ ] Open a page, scroll, switch tabs: a `page_engagement` row appears with `engaged_ms` and `scroll_pct`.
- [ ] `curl -sI -A 'Googlebot' https://<host>/` has no Set-Cookie; `/t.js` returns 200 JavaScript; a cross-origin POST to `/_e` writes nothing.
- [ ] The dashboard still 302s to Access when logged out.

## TypeScript
Files are `// @ts-check` JavaScript with JSDoc types. `index.d.ts` types every export of `index.js`, so `import { assignIds } from './traffic-kit/index.js'` type-checks in a TS Worker. Edit `beacon.js`, then run `node build.mjs` to regenerate `beacon-source.js`. Tests: `node --test test/`. The beacon is about 5.9 KB compacted and about 2.8 KB gzipped on the wire.
