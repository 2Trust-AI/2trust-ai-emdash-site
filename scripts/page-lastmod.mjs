// LABS-113: build-time <lastmod> dates for /sitemap.xml.
//
// For each public page (src/site-pages.ts), the date its content last changed is the date of the last git
// commit that touched its Astro source file in src/pages. A file with uncommitted changes gets today's date,
// since a build from that tree ships new content. astro.config.mjs calls this once per build or dev start and
// injects the result into the worker bundle as __PAGE_LASTMOD__, so the dates never depend on request time.
//
// Node only (child_process, fs). Never import this from code that runs in the Worker.
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PUBLIC_PAGES, pageSourceFile } from "../src/site-pages.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function git(args) {
	return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** YYYY-MM-DD in local time. */
function isoDate(d) {
	const pad = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Map of public path to W3C date (YYYY-MM-DD) when that page's content last changed.
 * Falls back to the file's modification time only when git history is unavailable, and warns.
 * @param {{ today?: Date, log?: (msg: string) => void }} [opts]
 * @returns {Record<string, string>}
 */
export function pageLastmod(opts = {}) {
	const today = isoDate(opts.today ?? new Date());
	const log = opts.log ?? ((msg) => console.warn(msg));
	let hasGit = true;
	try {
		if (git(["rev-parse", "--is-shallow-repository"]) === "true") {
			log("[sitemap] shallow git clone: <lastmod> dates may be too recent; fetch full history before building.");
		}
	} catch {
		hasGit = false;
		log("[sitemap] git history unavailable: using file modification times for <lastmod>.");
	}

	/** @type {Record<string, string>} */
	const out = {};
	for (const page of PUBLIC_PAGES) {
		const rel = `src/pages/${pageSourceFile(page.path)}`;
		let date = "";
		if (hasGit) {
			try {
				const dirty = git(["status", "--porcelain", "--", rel]) !== "";
				date = dirty ? today : git(["log", "-1", "--format=%cs", "--", rel]);
			} catch {
				date = "";
			}
		}
		if (!DATE_RE.test(date)) {
			try {
				date = isoDate(statSync(join(ROOT, rel)).mtime);
				if (hasGit) log(`[sitemap] no git history for ${rel}: using its file modification time.`);
			} catch {
				throw new Error(`[sitemap] ${page.path}: source file ${rel} not found. Update src/site-pages.ts.`);
			}
		}
		out[page.path] = date;
	}
	return out;
}
