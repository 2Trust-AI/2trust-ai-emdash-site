# HISTORY: site

Append-only log of what each agent session did in this folder. Newest at the bottom.

- 2026-11-28 22:13: Built the beacon, collector, and tests from the spec in SPEC_KIT.md, including its addendum. All 28 tests pass with `node --test test/`, but the beacon misses the under-3 KB target: it is 5.7 KB after whitespace compaction, about 2.7 KB gzipped. (session 3ed0f129; wiki: sessions/2026-11-28-site-3ed0f129.md)
- 2026-11-28: INN-41 review fixes: beacon history hooks (pushState, replaceState, popstate) can no longer throw into the host SPA; an existing window.track is kept and window.__t.track always exists; js_error messages drop URL queries and emails in the beacon and the collector (redactMessage); withCookies sets Cache-Control private, no-cache when it was missing or public; README adds a /_e rate limit step and the events-table rename note. beacon-source.js rebuilt. 35 of 35 tests pass. Not committed or deployed.
