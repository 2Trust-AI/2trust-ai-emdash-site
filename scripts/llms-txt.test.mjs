// LABS-112: tests for /llms.txt (src/pages/llms.txt.ts).
// Runs on Node 23.6+ (native TypeScript type stripping): npm run test:llms
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { GET, LLMS_TXT, prerender } from "../src/pages/llms.txt.ts";
import { viewKind } from "../src/traffic.ts";
import { assignIds } from "../src/traffic-kit/index.js";

const PAGES = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "pages");
const links = [...LLMS_TXT.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => new URL(m[1]));

/** The Astro page file that serves a path, or null. Dynamic [slug] routes do not count: they may 404. */
function pageFile(path) {
	const p = path.replace(/\/$/, "");
	for (const f of [`${p}.astro`, `${p}/index.astro`]) {
		if (existsSync(join(PAGES, f))) return f;
	}
	return null;
}

describe("llms.txt content", () => {
	it("follows the llmstxt.org shape", () => {
		assert.ok(LLMS_TXT.startsWith("# 2Trust.AI\n"), "starts with the H1 brand name");
		assert.match(LLMS_TXT, /^> \S/m, "has a summary blockquote");
		assert.match(LLMS_TXT, /^## Key pages$/m);
		assert.match(LLMS_TXT, /^## Optional$/m);
	});

	it("links only to real public pages on 2trust.ai", () => {
		assert.ok(links.length >= 10, `expected at least 10 links, got ${links.length}`);
		for (const u of links) {
			assert.equal(u.origin, "https://2trust.ai", `${u.href} is on 2trust.ai over https`);
			assert.doesNotMatch(u.pathname, /^\/(api|_emdash|admin|_e$|t\.js$)/, `${u.pathname} is not an API, admin or kit route`);
			assert.ok(pageFile(u.pathname), `${u.pathname} maps to a page in src/pages`);
		}
	});

	it("has no duplicate links", () => {
		const hrefs = links.map((u) => u.href);
		assert.equal(new Set(hrefs).size, hrefs.length);
	});

	it("uses no em or en dashes", () => {
		assert.doesNotMatch(LLMS_TXT, /[–—]/);
	});
});

describe("llms.txt route", () => {
	it("is server-rendered so the worker logs it", () => {
		assert.equal(prerender, false);
	});

	it("returns 200 text/plain utf-8 with the body", async () => {
		const res = await GET(/** @type {any} */ ({}));
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
		assert.equal(await res.text(), LLMS_TXT);
	});

	it("is logged by the traffic log and gets no traffic kit cookies", async () => {
		const req = new Request("https://2trust.ai/llms.txt", { headers: { "user-agent": "Mozilla/5.0" } });
		const res = await GET(/** @type {any} */ ({}));
		assert.equal(viewKind(req, res), "markdown");
		const ids = assignIds(req, { botClass: "human", isHtml: res.headers.get("content-type")?.startsWith("text/html") ?? false });
		assert.deepEqual(ids.setCookies, []);
	});
});
