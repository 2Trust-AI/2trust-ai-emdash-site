// LABS-106: tests for the traffic kit v2 wiring on 2trust.ai (src/traffic.ts, src/traffic-events.ts,
// src/worker.ts, Base.astro, the privacy page and migrations-logs/0002_traffic_v2.sql).
// The kit itself has its own tests: node --test src/traffic-kit/test/
// Runs on Node 23.6+ (native TypeScript type stripping and node:sqlite): npm run test:traffic
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";

import { COLS, buildRow, logView, viewKind } from "../src/traffic.ts";
import { FORM_SUBMIT_PATH, serverEvents } from "../src/traffic-events.ts";
import { V2_COLS, assignIds, handleBeacon, logEvent, readIds, withCookies } from "../src/traffic-kit/index.js";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const VID = "a".repeat(32);
const SID = "b".repeat(32);
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

function req(url, { method = "GET", headers = {}, country = "US", body } = {}) {
	const r = new Request(url, { method, body, headers: { "user-agent": CHROME, "cf-connecting-ip": "203.0.113.7", ...headers } });
	Object.defineProperty(r, "cf", { value: { country } });
	return r;
}
const html = (status = 200) => new Response("<!doctype html><p>hi</p>", { status, headers: { "content-type": "text/html; charset=utf-8" } });
const json = (status = 200) => new Response("{}", { status, headers: { "content-type": "application/json" } });

/** D1-shaped adapter over node:sqlite with both logs migrations applied, as on the real database. */
function memoryD1() {
	const db = new DatabaseSync(":memory:");
	db.exec(read("../migrations-logs/0001_page_views.sql"));
	db.exec(read("../migrations-logs/0002_traffic_v2.sql"));
	const stmt = (sql, args = []) => ({
		bind: (...a) => stmt(sql, a),
		run: async () => db.prepare(sql).run(...args),
	});
	return {
		db,
		d1: {
			prepare: (sql) => stmt(sql),
			async batch(stmts) {
				for (const s of stmts) await s.run();
			},
		},
	};
}

describe("migration 0002", () => {
	it("adds every v2 column to page_views and creates page_engagement and events", () => {
		const { db } = memoryD1();
		const cols = db.prepare("PRAGMA table_info(page_views)").all().map((c) => c.name).filter((c) => c !== "id");
		assert.deepEqual([...cols].sort(), [...COLS].sort());
		for (const c of V2_COLS) assert.ok(cols.includes(c), c);
		const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
		for (const t of ["page_views", "page_engagement", "events"]) assert.ok(tables.includes(t), t);
	});

	it("is the kit migration, unchanged", () => {
		const kit = read("../src/traffic-kit/migrations/0001_traffic_v2.sql");
		assert.ok(read("../migrations-logs/0002_traffic_v2.sql").endsWith(kit));
	});
});

describe("page_views rows carry v2 columns", () => {
	it("writes visitor and session ids for a human HTML view", async () => {
		const { db, d1 } = memoryD1();
		const r = req("https://2trust.ai/pricing?utm_source=newsletter&utm_term=ai+governance&gclid=XYZ", {
			headers: { cookie: `_vid=${VID}`, "sec-gpc": "1", "sec-fetch-site": "none", "sec-fetch-dest": "document" },
		});
		const res = html();
		const ids = assignIds(r, { botClass: "human", isHtml: true, childSafe: false });
		await logView(d1, r, res, 5, ids);
		const row = db.prepare("SELECT * FROM page_views").get();
		assert.equal(row.visitor_id, VID);
		assert.match(row.session_id, /^[0-9a-f]{32}$/);
		assert.equal(row.is_new_visitor, 0);
		assert.equal(row.is_new_session, 1);
		assert.equal(row.gpc, 1);
		assert.equal(row.sec_fetch_site, "none");
		assert.equal(row.sec_fetch_dest, "document");
		assert.equal(row.click_id, "gclid");
		assert.equal(row.utm_term, "ai governance");
		assert.equal(row.consent_state, "full");
	});

	it("bots and EU visitors get no ids and no cookies", () => {
		const bot = assignIds(req("https://2trust.ai/", { headers: { "user-agent": "Googlebot/2.1" } }), { botClass: "search", isHtml: true });
		assert.equal(bot.visitorId, null);
		assert.deepEqual(bot.setCookies, []);
		const eu = req("https://2trust.ai/", { country: "DE" });
		const ids = assignIds(eu, { botClass: "human", isHtml: true });
		assert.deepEqual(ids.setCookies, []);
		assert.equal(buildRow(eu, html(), "page", 1, new Date(), null, ids).consent_state, "none");
	});

	it("rows without ids still insert (null v2 ids)", () => {
		const row = buildRow(req("https://2trust.ai/"), html(), "page");
		assert.equal(row.visitor_id, null);
		assert.equal(row.session_id, null);
		assert.equal(row.gpc, 0);
	});

	it("the kit routes are not page views", () => {
		assert.equal(viewKind(req("https://2trust.ai/t.js"), new Response("", { headers: { "content-type": "text/javascript" } })), null);
		assert.equal(viewKind(req("https://2trust.ai/_e", { method: "POST" }), new Response(null, { status: 204 })), null);
	});

	it("cookies are HttpOnly, Secure, SameSite=Lax and make the response private", () => {
		const ids = assignIds(req("https://2trust.ai/"), { botClass: "human", isHtml: true });
		const out = withCookies(html(), ids.setCookies);
		const sc = out.headers.getSetCookie();
		assert.equal(sc.length, 2);
		assert.ok(sc.some((c) => c.startsWith("_vid=") && c.includes("Max-Age=34560000")));
		assert.ok(sc.some((c) => c.startsWith("_sid=") && c.includes("Max-Age=1800")));
		for (const c of sc) assert.match(c, /HttpOnly; Secure; SameSite=Lax/);
		assert.equal(out.headers.get("cache-control"), "private, no-cache");
	});
});

describe("server-side events (traffic-events.ts)", () => {
	const cookie = { cookie: `_vid=${VID}; _sid=${SID}` };

	it("a successful demo-request form post is a goal with the page's ids", () => {
		const r = req(`https://2trust.ai${FORM_SUBMIT_PATH}`, { method: "POST", headers: cookie, body: '{"formId":"demo-request","data":{"email":"person@example.com"}}' });
		const evs = serverEvents(r, json(200), "human", assignIds(r, { botClass: "human", isHtml: false }));
		assert.equal(evs.length, 1);
		assert.equal(evs[0].type, "goal");
		assert.equal(evs[0].name, "demo_request");
		assert.deepEqual(evs[0].ids, { visitorId: VID, sessionId: SID });
		assert.equal(r.bodyUsed, false, "the form body is never read");
	});

	it("no goal for a failed submission, a GET, or a bot", () => {
		const post = () => req(`https://2trust.ai${FORM_SUBMIT_PATH}`, { method: "POST", headers: cookie });
		assert.deepEqual(serverEvents(post(), json(400), "human", null), []);
		assert.deepEqual(serverEvents(req(`https://2trust.ai${FORM_SUBMIT_PATH}`), json(200), "human", null), []);
		assert.deepEqual(serverEvents(post(), json(200), "other", null), []);
	});

	it("search terms and 404s", () => {
		const s = req("https://2trust.ai/search?q=%20model%20risk%20");
		const ids = assignIds(s, { botClass: "human", isHtml: true });
		const evs = serverEvents(s, html(), "human", ids);
		assert.deepEqual(evs.map((e) => [e.type, e.name]), [["search", "model risk"]]);
		assert.equal(evs[0].ids.sessionId, ids.sessionId);
		assert.deepEqual(serverEvents(req("https://2trust.ai/search"), html(), "human", null), []);
		assert.deepEqual(serverEvents(req("https://2trust.ai/nope"), html(404), "human", null).map((e) => e.type), ["not_found"]);
		assert.deepEqual(serverEvents(req("https://2trust.ai/wp-login.php"), html(404), "other", null), []);
	});

	it("logEvent writes the goal to the events table", async () => {
		const { db, d1 } = memoryD1();
		const r = req(`https://2trust.ai${FORM_SUBMIT_PATH}`, { method: "POST", headers: cookie });
		for (const ev of serverEvents(r, json(200), "human", null)) await logEvent(d1, r, ev);
		const row = db.prepare("SELECT * FROM events").get();
		assert.equal(row.type, "goal");
		assert.equal(row.name, "demo_request");
		assert.equal(row.visitor_id, VID);
		assert.equal(row.session_id, SID);
		assert.equal(row.path, FORM_SUBMIT_PATH);
		assert.equal(row.ip, "203.0.113.7");
	});
});

describe("beacon collection (/_e)", () => {
	const body = JSON.stringify({ pv_id: "c".repeat(32), path: "/platform", engaged_ms: 4200, scroll_pct: 63, seq: 1 });

	it("same-origin human beacons write page_engagement with the cookie ids", async () => {
		const { db, d1 } = memoryD1();
		const r = req("https://2trust.ai/_e", { method: "POST", body, headers: { origin: "https://2trust.ai", cookie: `_vid=${VID}; _sid=${SID}`, "content-type": "application/json" } });
		const res = await handleBeacon(r, d1, { botClass: "human", ids: readIds(r) });
		assert.equal(res.status, 204);
		const row = db.prepare("SELECT * FROM page_engagement").get();
		assert.equal(row.engaged_ms, 4200);
		assert.equal(row.scroll_pct, 63);
		assert.equal(row.visitor_id, VID);
	});

	it("cross-origin posts write nothing", async () => {
		const { db, d1 } = memoryD1();
		const r = req("https://2trust.ai/_e", { method: "POST", body, headers: { origin: "https://evil.example" } });
		assert.equal((await handleBeacon(r, d1, { botClass: "human", ids: readIds(r) })).status, 204);
		assert.equal(db.prepare("SELECT COUNT(*) n FROM page_engagement").get().n, 0);
	});
});

describe("wiring in the Worker, layout and privacy page", () => {
	const worker = read("../src/worker.ts");

	it("serves /t.js and POST /_e before the Astro handler", () => {
		const handlerAt = worker.indexOf("handler.fetch(");
		assert.ok(worker.indexOf('"/t.js") return serveBeacon()') > 0 && worker.indexOf('"/t.js") return serveBeacon()') < handlerAt);
		assert.ok(worker.indexOf("handleBeacon(request, env.LOGS") > 0 && worker.indexOf("handleBeacon(request, env.LOGS") < handlerAt);
	});

	it("assigns ids before logging, passes them to logView and sets the cookies", () => {
		assert.ok(worker.indexOf("assignIds(request") < worker.indexOf("logView(env.LOGS"));
		assert.ok(worker.includes("logView(env.LOGS, request, response, Date.now() - started, ids)"));
		assert.match(worker, /withCookies\(response, ids\.setCookies\)/);
		assert.match(worker, /logEvent\(env\.LOGS, request, ev\)/);
		assert.ok(!/cacheEverything:\s*true|caches\.(default|open)/.test(worker), "the Worker never caches responses");
	});

	it("every page loads the beacon from the shared layout", () => {
		assert.match(read("../src/layouts/Base.astro"), /<script is:inline src="\/t\.js" defer><\/script>/);
	});

	it("the privacy page states the cookie, the measurement and the EU exclusion", () => {
		const p = read("../src/pages/privacy-policy.astro");
		assert.ok(p.includes("We use a first-party cookie that recognizes a returning browser, and we measure time on page and scroll depth."));
		assert.ok(p.includes("We do not use these cookies for visitors in the EU, EEA, UK or Switzerland."));
		assert.ok(p.includes("<code>_vid</code>") && p.includes("<code>_sid</code>"));
	});
});
