// Server-side traffic events for 2trust.ai (LABS-106, INN-41, traffic kit README step 7).
// The Worker (src/worker.ts) passes each event to the kit's logEvent in ctx.waitUntil. Server events are more
// reliable than browser ones: ad blockers and closed tabs do not lose them.

import { readIds, type Ids, type logEvent } from './traffic-kit/index.js';

export type ServerEvent = Parameters<typeof logEvent>[2];

/** The EmDash forms plugin endpoint. The contact page posts the demo-request form here as JSON. */
export const FORM_SUBMIT_PATH = '/_emdash/api/plugins/emdash-forms/submit';

/**
 * Events for one served request. Pure: no I/O, and the request body is never read.
 * - goal "demo_request": a successful form submission. Demo request (/contact) is the site's only lead form,
 *   and the forms plugin answers 2xx only when it accepted the submission.
 * - search: the term from /search?q= on a 200 response.
 * - not_found: every 404.
 * Humans only: bot traffic is already in page_views and is not a conversion.
 */
export function serverEvents(request: Request, response: Response, botClass: string, ids: Partial<Ids> | null): ServerEvent[] {
  if (botClass !== 'human') return [];
  const url = new URL(request.url);
  // Form posts are fetch() calls with a JSON response, so assignIds gives them no ids; use the page's cookies.
  const known = ids?.visitorId || ids?.sessionId ? ids : readIds(request);
  const ref = { visitorId: known?.visitorId ?? null, sessionId: known?.sessionId ?? null };
  const out: ServerEvent[] = [];
  const method = request.method.toUpperCase();
  if (method === 'POST' && url.pathname === FORM_SUBMIT_PATH && response.ok) {
    out.push({ type: 'goal', name: 'demo_request', props: { form: 'demo-request', page: 'contact' }, ids: ref });
  }
  if (method === 'GET' && url.pathname === '/search' && response.status === 200) {
    const q = url.searchParams.get('q')?.trim();
    if (q) out.push({ type: 'search', name: q, ids: ref });
  }
  if (response.status === 404) out.push({ type: 'not_found', ids: ref });
  return out;
}
