// LABS-113: the site's own /sitemap.xml (AIEO standard Must 5).
//
// EmDash injects /sitemap.xml as a sitemap index of its CMS collections. This site's public pages are
// hand-built Astro pages, not CMS entries, so that index was empty. src/worker.ts answers /sitemap.xml with
// this urlset before the Astro handler runs (so ours always wins over the injected route), and sends the
// old EmDash sub-sitemaps (/sitemap-<name>.xml, /sitemap_index.xml) to /sitemap.xml with a 301.
// The response still goes through the worker's traffic log; it is not HTML, so the traffic kit sets no cookies.
//
// URLs come from src/site-pages.ts (shared with /llms.txt). <lastmod> is the date each page's source file last
// changed in git, computed at build time by scripts/page-lastmod.mjs and injected by astro.config.mjs.
import { PUBLIC_PAGES, SITE } from "./site-pages.ts";

declare const __PAGE_LASTMOD__: Record<string, string> | undefined;

/** Build-time lastmod dates by path. Empty outside a Vite build (for example in node --test). */
export const PAGE_LASTMOD: Record<string, string> = typeof __PAGE_LASTMOD__ === "undefined" ? {} : __PAGE_LASTMOD__;

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);

export function sitemapXml(lastmod: Record<string, string> = PAGE_LASTMOD): string {
	const urls = PUBLIC_PAGES.map((p) => {
		const mod = lastmod[p.path];
		const lm = mod ? `\n    <lastmod>${escapeXml(mod)}</lastmod>` : "";
		return `  <url>\n    <loc>${escapeXml(SITE + p.path)}</loc>${lm}\n  </url>`;
	}).join("\n");
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** EmDash's per-collection sitemaps and common legacy names. /sitemap.xml itself is not one. */
export function isLegacySitemapPath(path: string): boolean {
	return /^\/sitemap[-_][^/]*\.xml$/i.test(path);
}

/**
 * The response for a sitemap path on a GET or HEAD request, or null to let the Astro handler serve it.
 * @param lastmod injectable for tests; defaults to the build-time dates.
 */
export function sitemapResponse(
	request: Request,
	lastmod: Record<string, string> = PAGE_LASTMOD,
): Response | null {
	if (request.method !== "GET" && request.method !== "HEAD") return null;
	const url = new URL(request.url);
	if (url.pathname === "/sitemap.xml") {
		return new Response(request.method === "HEAD" ? null : sitemapXml(lastmod), {
			status: 200,
			headers: {
				"Content-Type": "application/xml; charset=utf-8",
				"Cache-Control": "public, max-age=3600",
			},
		});
	}
	if (isLegacySitemapPath(url.pathname)) {
		return new Response(null, {
			status: 301,
			headers: { Location: `${SITE}/sitemap.xml`, "Cache-Control": "public, max-age=86400" },
		});
	}
	return null;
}
