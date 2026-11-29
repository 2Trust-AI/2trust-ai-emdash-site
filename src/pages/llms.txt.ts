// LABS-112: /llms.txt (llmstxt.org format) for AI assistants and answer engines.
//
// Served as a server-rendered route, like EmDash's own /robots.txt, so every request still passes through
// src/worker.ts and is logged to the LOGS D1 database (viewKind classifies /llms.txt as "markdown").
// Do not prerender it: a prerendered file would be served from static assets and skip the worker's log.
// The traffic kit sets no cookies on it because the response is not HTML.
//
// The key pages are hand-built Astro pages in src/pages, so a fixed list stays truthful. Every fact below
// comes from those pages or the site's JSON-LD. scripts/llms-txt.test.mjs checks every link is a real page.
import type { APIRoute } from "astro";

export const prerender = false;

export const LLMS_TXT = `# 2Trust.AI

> 2Trust.AI is the enterprise control plane for LLMs. It sits between your people, your customers, your data, and every LLM, enforcing safety, alignment, compliance, and auditability on every prompt and every response.

2Trust.AI is an AI governance platform for regulated enterprises. One product covers safety filtering, compliance, model abstraction across providers (OpenAI, Anthropic, Amazon Bedrock, or local LLMs), and document intelligence, with a versioned REST API and native MCP support. It deploys inside the customer's VPC, as a managed control plane, or air-gapped. Industries served: financial services, healthcare, legal, pharma and life sciences, public sector and education, and enterprise IT. 2Trust.AI was founded in 2023 by security leaders. Contact: info@2trust.ai, or book a demo at https://2trust.ai/contact.

## Key pages

- [Home](https://2trust.ai/): What 2Trust.AI does, in one page
- [Platform](https://2trust.ai/platform): Safety, compliance, model abstraction, and document intelligence, plus deployment options
- [Governance](https://2trust.ai/governance): Governance you configure once, not a spreadsheet you maintain forever
- [Developers](https://2trust.ai/developers): Versioned REST API, native MCP support, and token-based auth
- [Pricing](https://2trust.ai/pricing): Governance pricing with no per-prompt fees
- [About](https://2trust.ai/about): Who founded 2Trust.AI and how the company got here
- [Book a demo](https://2trust.ai/contact): Walk through the platform with a 2Trust solutions engineer

## Solutions

- [Solutions overview](https://2trust.ai/solutions): Built for regulated industries, deployed inside your VPC
- [Financial Services](https://2trust.ai/solutions/financial-services): Block MNPI, SSNs, and client data across every AI tool
- [Healthcare](https://2trust.ai/solutions/healthcare): HIPAA-aligned AI governance for patient-facing workflows
- [Legal](https://2trust.ai/solutions/legal): Privilege-aware AI governance for law firms and in-house teams
- [Pharma and Life Sciences](https://2trust.ai/solutions/pharma): GxP-aware AI governance for regulated research
- [Public Sector and Education](https://2trust.ai/solutions/public-sector): Sovereign, in-VPC AI governance for government agencies and educational institutions
- [Enterprise IT](https://2trust.ai/solutions/enterprise-it): One control plane for every AI deployment, provider-agnostic and multi-tenant

## Partners and news

- [Partners](https://2trust.ai/partners): Government distributors, technology integrators, and implementation advisories
- [Press releases](https://2trust.ai/partners/press-releases): News from 2Trust.AI
- [2Trust.AI and Carahsoft partnership](https://2trust.ai/partners/press-releases/carahsoft-partnership): The platform is available to government agencies through Carahsoft contract vehicles

## Optional

- [Privacy Policy](https://2trust.ai/privacy-policy): How 2Trust.AI collects, uses, and protects personal information
- [Terms and Conditions](https://2trust.ai/terms): Terms governing use of the 2Trust.AI website
`;

export const GET: APIRoute = () =>
	new Response(LLMS_TXT, {
		status: 200,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "public, max-age=86400",
		},
	});
