// LABS-113: tests for /sitemap.xml (src/sitemap.ts, served by src/worker.ts).
// Runs on Node 23.6+ (native TypeScript type stripping): npm run test:sitemap
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { LLMS_TXT } from "../src/pages/llms.txt.ts";
import { PUBLIC_PAGES, SITE, pageSourceFile } from "../src/site-pages.ts";
import { isLegacySitemapPath, sitemapResponse, sitemapXml } from "../src/sitemap.ts";
import { viewKind } from "../src/traffic.ts";
import { assignIds } from "../src/traffic-kit/index.js";
import { pageLastmod } from "./page-lastmod.mjs";

const PAGES = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "pages");
const LASTMOD = pageLastmod({ log: () => {} });
const XML = sitemapXml(LASTMOD);
const entries = [...XML.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({
	loc: m[1].match(/<loc>([^<]*)<\/loc>/)?.[1],
	lastmod: m[1].match(/<lastmod>([^<]*)<\/lastmod>/)?.[1],
}));
const req = (path, method = "GET") =>
	new Request(`https://2trust.ai${path}`, { method, headers: { "user-agent": "Mozilla/5.0" } });

describe("sitemap.xml content", () => {
	it("is a urlset in the sitemaps.org namespace", () => {
		assert.ok(XML.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
		assert.match(XML, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
		assert.doesNotMatch(XML, /<sitemapindex/);
	});

	it("lists more than zero URLs, one per public page, with no duplicates", () => {
		assert.ok(entries.length > 0);
		assert.equal(entries.length, PUBLIC_PAGES.length);
		assert.equal(new Set(entries.map((e) => e.loc)).size, entries.length);
	});

	it("puts every loc on the canonical host with no trailing slash", () => {
		for (const { loc } of entries) {
			const u = new URL(loc);
			assert.equal(u.origin, SITE, `${loc} is on ${SITE}`);
			assert.equal(u.search + u.hash, "", `${loc} has no query or fragment`);
			if (u.pathname !== "/") assert.doesNotMatch(u.pathname, /\/$/, `${loc} has no trailing slash`);
		}
	});

	it("lists only real public routes", () => {
		for (const { loc } of entries) {
			const path = new URL(loc).pathname;
			assert.doesNotMatch(path, /^\/(api|_emdash|admin|_e$|t\.js$|search|posts|pages|category|tag)(\/|$)/, `${path} is public`);
			const file = pageSourceFile(path);
			assert.doesNotMatch(file, /\[/, `${path} is not a dynamic route that may 404`);
			assert.ok(existsSync(join(PAGES, file)), `${path} maps to src/pages/${file}`);
		}
	});

	it("gives every entry a W3C date lastmod that is not in the future", () => {
		const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
		for (const { loc, lastmod } of entries) {
			assert.match(lastmod ?? "", /^\d{4}-\d{2}-\d{2}$/, `${loc} has a lastmod`);
			assert.ok(lastmod <= tomorrow, `${loc} lastmod ${lastmod} is not in the future`);
		}
	});

	it("lists the same pages as llms.txt, so the two cannot drift", () => {
		const llms = [...LLMS_TXT.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]).sort();
		assert.deepEqual(entries.map((e) => e.loc).sort(), llms);
	});

	it("uses no em or en dashes", () => {
		assert.doesNotMatch(XML, /[\u2013\u2014]/);
	});
});

describe("sitemap.xml route", () => {
	it("returns 200 application/xml utf-8 with the urlset on GET", async () => {
		const res = sitemapResponse(req("/sitemap.xml"), LASTMOD);
		assert.equal(res?.status, 200);
		assert.equal(res.headers.get("content-type"), "application/xml; charset=utf-8");
		assert.equal(await res.text(), XML);
	});

	it("returns headers and no body on HEAD", async () => {
		const res = sitemapResponse(req("/sitemap.xml", "HEAD"), LASTMOD);
		assert.equal(res?.status, 200);
		assert.equal(await res.text(), "");
	});

	it("leaves other methods and paths to the Astro handler", () => {
		assert.equal(sitemapResponse(req("/sitemap.xml", "POST")), null);
		assert.equal(sitemapResponse(req("/")), null);
		assert.equal(sitemapResponse(req("/robots.txt")), null);
		assert.equal(sitemapResponse(req("/llms.txt")), null);
	});

	it("sends old EmDash sub-sitemaps to /sitemap.xml with a 301", () => {
		for (const path of ["/sitemap-pages.xml", "/sitemap-posts.xml", "/sitemap-index.xml", "/sitemap-0.xml", "/sitemap_index.xml"]) {
			assert.ok(isLegacySitemapPath(path), path);
			const res = sitemapResponse(req(path));
			assert.equal(res?.status, 301, path);
			assert.equal(res.headers.get("location"), `${SITE}/sitemap.xml`);
		}
		assert.equal(isLegacySitemapPath("/sitemap.xml"), false);
		assert.equal(isLegacySitemapPath("/posts/sitemap-1.xml"), false);
	});

	it("is logged by the traffic log and gets no traffic kit cookies", () => {
		const r = req("/sitemap.xml");
		const res = sitemapResponse(r, LASTMOD);
		assert.equal(viewKind(r, res), "feed");
		const ids = assignIds(r, { botClass: "human", isHtml: res.headers.get("content-type")?.startsWith("text/html") ?? false });
		assert.deepEqual(ids.setCookies, []);
		assert.equal(res.headers.get("set-cookie"), null);
	});
});

describe("page lastmod from git", () => {
	it("has a date for every public page", () => {
		assert.deepEqual(Object.keys(LASTMOD).sort(), PUBLIC_PAGES.map((p) => p.path).sort());
	});
});
