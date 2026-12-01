// LABS-112: /llms.txt (llmstxt.org format) for AI assistants and answer engines.
//
// Served as a server-rendered route, like EmDash's own /robots.txt, so every request still passes through
// src/worker.ts and is logged to the LOGS D1 database (viewKind classifies /llms.txt as "markdown").
// Do not prerender it: a prerendered file would be served from static assets and skip the worker's log.
// The traffic kit sets no cookies on it because the response is not HTML.
//
// The key pages are hand-built Astro pages in src/pages, listed once in src/site-pages.ts (shared with
// /sitemap.xml, LABS-113), so a fixed list stays truthful. Every fact below comes from those pages or the
// site's JSON-LD. scripts/llms-txt.test.mjs checks every link is a real page.
import type { APIRoute } from "astro";

import { PUBLIC_PAGES, SECTIONS, SITE } from "../site-pages.ts";

export const prerender = false;

const INTRO = `# 2Trust.AI

> 2Trust.AI is the enterprise control plane for LLMs. It sits between your people, your customers, your data, and every LLM, enforcing safety, alignment, compliance, and auditability on every prompt and every response.

2Trust.AI is an AI governance platform for regulated enterprises. One product covers safety filtering, compliance, model abstraction across providers (OpenAI, Anthropic, Amazon Bedrock, or local LLMs), and document intelligence, with a versioned REST API and native MCP support. It deploys inside the customer's VPC, as a managed control plane, or air-gapped. Industries served: financial services, healthcare, legal, pharma and life sciences, public sector and education, and enterprise IT. 2Trust.AI was founded in 2023 by security leaders. Contact: info@2trust.ai, or book a demo at https://2trust.ai/contact.

`;

const sections = SECTIONS.map((section) => {
	const links = PUBLIC_PAGES.filter((p) => p.section === section).map(
		(p) => `- [${p.title}](${SITE}${p.path}): ${p.summary}`,
	);
	return `## ${section}\n\n${links.join("\n")}\n`;
});

export const LLMS_TXT = `${INTRO}${sections.join("\n")}`;

export const GET: APIRoute = () =>
	new Response(LLMS_TXT, {
		status: 200,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "public, max-age=86400",
		},
	});
