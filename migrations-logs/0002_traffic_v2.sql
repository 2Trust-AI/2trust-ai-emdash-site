-- LABS-106 (INN-41): traffic logging v2 for 2trust.ai, copied unchanged from src/traffic-kit/migrations/0001_traffic_v2.sql.
-- Apply after 0001_page_views.sql: npx wrangler d1 migrations apply 2trust-ai-site-logs --remote
-- The logs D1 has no events table yet, so no rename is needed. page_views has none of these columns in 0001.

-- INN-41: traffic logging version 2 (traffic-logging-standard section 6). Run on the site's logs-only D1.
-- Rename to the site's next migration number when copying. Each ALTER is one line, so a site that already
-- has a column can delete that line. Rows are never purged (children's hosts follow SANTA-421 instead).

-- 6.1 visitor and session ids on page_views (all nullable)
ALTER TABLE page_views ADD COLUMN visitor_id TEXT;
ALTER TABLE page_views ADD COLUMN session_id TEXT;
ALTER TABLE page_views ADD COLUMN is_new_visitor INTEGER;
ALTER TABLE page_views ADD COLUMN is_new_session INTEGER;
ALTER TABLE page_views ADD COLUMN gpc INTEGER;
ALTER TABLE page_views ADD COLUMN sec_fetch_site TEXT;
ALTER TABLE page_views ADD COLUMN sec_fetch_dest TEXT;
ALTER TABLE page_views ADD COLUMN click_id TEXT;
ALTER TABLE page_views ADD COLUMN utm_term TEXT;
ALTER TABLE page_views ADD COLUMN utm_content TEXT;
ALTER TABLE page_views ADD COLUMN consent_state TEXT;
CREATE INDEX IF NOT EXISTS page_views_visitor ON page_views(visitor_id, ts);
CREATE INDEX IF NOT EXISTS page_views_session ON page_views(session_id, ts);

-- 6.2 one row per page view, upserted by pv_id from the /_e beacon
CREATE TABLE IF NOT EXISTS page_engagement (
  pv_id TEXT PRIMARY KEY,           -- 32 hex, minted in the page
  ts TEXT NOT NULL,                 -- ISO 8601 UTC of the first beacon (same as first_ts)
  day TEXT NOT NULL,                -- YYYY-MM-DD UTC of the first beacon
  first_ts TEXT NOT NULL,
  last_ts TEXT NOT NULL,
  host TEXT,
  path TEXT,
  visitor_id TEXT,                  -- _vid cookie, null for no-cookie countries and child-safe hosts
  session_id TEXT,                  -- _sid cookie
  ip TEXT,                          -- CF-Connecting-IP, full
  ua TEXT,                          -- at most 1000 chars
  country TEXT,
  engaged_ms INTEGER,               -- visible, focused and active time; max over sends
  scroll_pct INTEGER,               -- deepest scroll 0 to 100; max over sends
  doc_h INTEGER,                    -- document height in CSS px; max over sends
  wd INTEGER,                       -- navigator.webdriver (1 = automated browser)
  seq INTEGER,                      -- highest send number seen
  sends INTEGER,                    -- beacon requests received
  screen_w INTEGER,
  screen_h INTEGER,
  viewport_w INTEGER,
  viewport_h INTEGER,
  lang TEXT,
  tz TEXT,
  doc_referrer TEXT,                -- document.referrer, secret params redacted
  nav_type TEXT,                    -- navigate | reload | back_forward | prerender | back_forward_cache | spa
  ttfb INTEGER,                     -- ms
  fcp INTEGER,                      -- ms
  lcp INTEGER,                      -- ms
  cls REAL,
  inp INTEGER                       -- ms, approximation (worst interaction)
);
CREATE INDEX IF NOT EXISTS page_engagement_day ON page_engagement(day);
CREATE INDEX IF NOT EXISTS page_engagement_session ON page_engagement(session_id);
CREATE INDEX IF NOT EXISTS page_engagement_visitor ON page_engagement(visitor_id);
CREATE INDEX IF NOT EXISTS page_engagement_path ON page_engagement(path, day);

-- 6.2 events from the beacon and from logEvent on the server
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  day TEXT NOT NULL,
  host TEXT,
  path TEXT,                        -- page the event happened on
  visitor_id TEXT,
  session_id TEXT,
  pv_id TEXT,                       -- null for server-side events
  type TEXT NOT NULL,               -- outbound | download | contact | form_submit | search | js_error | not_found | goal
  name TEXT,                        -- goal name, link host, file extension, mailto/tel, form id, error message, search term
  target_url TEXT,                  -- link URL (secret params redacted), form action path, error source file, email domain
  value REAL,                       -- goal value or error line
  props TEXT,                       -- JSON object, 10 keys max, string values
  ip TEXT,
  ua TEXT,
  country TEXT
);
CREATE INDEX IF NOT EXISTS events_day ON events(day);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id);
CREATE INDEX IF NOT EXISTS events_visitor ON events(visitor_id);
CREATE INDEX IF NOT EXISTS events_path ON events(path, day);
CREATE INDEX IF NOT EXISTS events_type ON events(type, day);
