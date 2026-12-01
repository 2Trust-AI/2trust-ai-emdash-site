import handler from "@astrojs/cloudflare/entrypoints/server";

import { classifyBot, logView } from "./traffic";
import { serverEvents } from "./traffic-events";
import { sitemapResponse } from "./sitemap";
import { assignIds, handleBeacon, logEvent, readIds, serveBeacon, withCookies, type Ids } from "./traffic-kit/index.js";

export { PluginBridge } from "@emdash-cms/cloudflare/sandbox";

type Env = { LOGS?: D1Database } & Record<string, unknown>;

/**
 * Astro's handler serves the request; the traffic log (LABS-95) records it afterwards in
 * ctx.waitUntil, so logging never delays or breaks a response. See src/traffic.ts.
 *
 * Version 2 (LABS-106, INN-41): the traffic kit in src/traffic-kit adds visitor and session ids (first-party
 * _vid and _sid cookies on human HTML responses, none for bots or EU, EEA, UK and Swiss visitors), the /t.js
 * engagement beacon, POST /_e collection and server-side events (src/traffic-events.ts).
 *
 * Caching: this site configures no Astro or EmDash route cache and never uses cf.cacheEverything.
 * Cookies are added here, after the Astro handler returns, so even a future cache inside the handler would
 * store the response without Set-Cookie. Never move withCookies into a cached path.
 *
 * Sitemap (LABS-113): /sitemap.xml is answered here, before EmDash's injected sitemap route can run, and the
 * old EmDash sub-sitemaps 301 to it. It is still logged below like any other request. See src/sitemap.ts.
 */
export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const bot = classifyBot(request.headers.get("user-agent") ?? "");

		// Kit routes first. Neither is a page view (viewKind skips them).
		if (url.pathname === "/t.js") return serveBeacon();
		if (url.pathname === "/_e" && request.method === "POST") {
			return handleBeacon(request, env.LOGS, { botClass: bot.cls, ids: readIds(request), cf: (request as { cf?: unknown }).cf });
		}

		const started = Date.now();
		const response = sitemapResponse(request) ?? (await handler.fetch(request, env as never, ctx));
		let ids: Ids | null = null;
		try {
			ids = assignIds(request, {
				botClass: bot.cls,
				isHtml: response.headers.get("content-type")?.startsWith("text/html") ?? false,
				childSafe: false,
			});
			ctx.waitUntil(logView(env.LOGS, request, response, Date.now() - started, ids));
			for (const ev of serverEvents(request, response, bot.cls, ids)) ctx.waitUntil(logEvent(env.LOGS, request, ev));
		} catch (err) {
			console.error("page view log failed", String(err));
		}
		return ids ? withCookies(response, ids.setCookies) : response;
	},
};
