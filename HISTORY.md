# HISTORY

- 2026-11-28 LABS-106 (INN-41): traffic kit v2 wired on branch labs-106-traffic-v2, stacked on LABS-95 (v1 logger, PR #1, not merged or deployed). Visitor and session cookies, /t.js beacon, POST /_e, demo_request goal, search and not_found events, migration 0002, privacy wording. Not deployed; needs independent review.
- 2026-11-29 LABS-112: added /llms.txt (src/pages/llms.txt.ts, server-rendered text/plain route listing key public pages, facts from site content only) and scripts/llms-txt.test.mjs (npm test). Logged by the worker, no cookies. Not deployed; needs independent review.
- 2026-12-01 LABS-113: serve our own /sitemap.xml from src/worker.ts (urlset of the 19 public pages, canonical https://2trust.ai, lastmod from each page's git history at build time). One shared page list (src/site-pages.ts) now feeds both llms.txt and the sitemap. Old EmDash sub-sitemaps 301 to /sitemap.xml. scripts/sitemap.test.mjs added to npm test. Not deployed; needs independent review.
