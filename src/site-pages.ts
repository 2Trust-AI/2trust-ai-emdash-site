// LABS-113: the one list of public pages on 2trust.ai. Both /llms.txt (src/pages/llms.txt.ts) and
// /sitemap.xml (src/sitemap.ts) are built from it, so they cannot drift apart.
//
// Each entry is a hand-built Astro page in src/pages. When you add, remove or rename a public page, update
// this list. scripts/llms-txt.test.mjs and scripts/sitemap.test.mjs check that every path maps to a real page.
// No imports, so node --test, astro.config.mjs and the worker can all load it.
//
// Left out on purpose: /search (a utility page), /posts and the CMS [slug] routes (no published entries
// today; add them here, or read them from EmDash, once posts or pages are published), /404, /rss.xml,
// /llms.txt, /robots.txt, and every /_emdash, /api, /admin or signed-in route.

/** Canonical origin: https, apex host, no trailing slash on paths (matches the Organization JSON-LD). */
export const SITE = "https://2trust.ai";

export type PageSection = "Key pages" | "Solutions" | "Partners and news" | "Optional";

export interface PublicPage {
	/** URL path on SITE. "/" or a path with no trailing slash. */
	path: string;
	/** Link text in llms.txt. */
	title: string;
	/** One-line summary in llms.txt, from the page's own content. */
	summary: string;
	/** llms.txt section. */
	section: PageSection;
}

/** llms.txt section order. */
export const SECTIONS: PageSection[] = ["Key pages", "Solutions", "Partners and news", "Optional"];

export const PUBLIC_PAGES: PublicPage[] = [
	{ section: "Key pages", path: "/", title: "Home", summary: "What 2Trust.AI does, in one page" },
	{
		section: "Key pages",
		path: "/platform",
		title: "Platform",
		summary: "Safety, compliance, model abstraction, and document intelligence, plus deployment options",
	},
	{
		section: "Key pages",
		path: "/governance",
		title: "Governance",
		summary: "Governance you configure once, not a spreadsheet you maintain forever",
	},
	{
		section: "Key pages",
		path: "/developers",
		title: "Developers",
		summary: "Versioned REST API, native MCP support, and token-based auth",
	},
	{ section: "Key pages", path: "/pricing", title: "Pricing", summary: "Governance pricing with no per-prompt fees" },
	{ section: "Key pages", path: "/about", title: "About", summary: "Who founded 2Trust.AI and how the company got here" },
	{
		section: "Key pages",
		path: "/contact",
		title: "Book a demo",
		summary: "Walk through the platform with a 2Trust solutions engineer",
	},

	{
		section: "Solutions",
		path: "/solutions",
		title: "Solutions overview",
		summary: "Built for regulated industries, deployed inside your VPC",
	},
	{
		section: "Solutions",
		path: "/solutions/financial-services",
		title: "Financial Services",
		summary: "Block MNPI, SSNs, and client data across every AI tool",
	},
	{
		section: "Solutions",
		path: "/solutions/healthcare",
		title: "Healthcare",
		summary: "HIPAA-aligned AI governance for patient-facing workflows",
	},
	{
		section: "Solutions",
		path: "/solutions/legal",
		title: "Legal",
		summary: "Privilege-aware AI governance for law firms and in-house teams",
	},
	{
		section: "Solutions",
		path: "/solutions/pharma",
		title: "Pharma and Life Sciences",
		summary: "GxP-aware AI governance for regulated research",
	},
	{
		section: "Solutions",
		path: "/solutions/public-sector",
		title: "Public Sector and Education",
		summary: "Sovereign, in-VPC AI governance for government agencies and educational institutions",
	},
	{
		section: "Solutions",
		path: "/solutions/enterprise-it",
		title: "Enterprise IT",
		summary: "One control plane for every AI deployment, provider-agnostic and multi-tenant",
	},

	{
		section: "Partners and news",
		path: "/partners",
		title: "Partners",
		summary: "Government distributors, technology integrators, and implementation advisories",
	},
	{
		section: "Partners and news",
		path: "/partners/press-releases",
		title: "Press releases",
		summary: "News from 2Trust.AI",
	},
	{
		section: "Partners and news",
		path: "/partners/press-releases/carahsoft-partnership",
		title: "2Trust.AI and Carahsoft partnership",
		summary: "The platform is available to government agencies through Carahsoft contract vehicles",
	},

	{
		section: "Optional",
		path: "/privacy-policy",
		title: "Privacy Policy",
		summary: "How 2Trust.AI collects, uses, and protects personal information",
	},
	{
		section: "Optional",
		path: "/terms",
		title: "Terms and Conditions",
		summary: "Terms governing use of the 2Trust.AI website",
	},
];

/** The Astro source file under src/pages that renders a public path ("/" is index.astro). */
export function pageSourceFile(path: string): string {
	return path === "/" ? "index.astro" : `${path.slice(1)}.astro`;
}
