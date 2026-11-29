// Types for the traffic kit, site side (INN-41). Mirrors the JSDoc in ids.js and collect.js.

export type BotClass = 'human' | 'search' | 'ai' | 'other';
export type ConsentState = 'full' | 'none' | 'child';

export interface Ids {
  visitorId: string | null;
  sessionId: string | null;
  isNewVisitor: boolean | null;
  isNewSession: boolean | null;
  consentState: ConsentState | null;
  setCookies: string[];
}

export interface AssignIdsOptions {
  botClass: BotClass | string;
  isHtml: boolean;
  childSafe?: boolean;
  country?: string | null;
  noCookieCountries?: readonly string[];
  now?: Date;
}

export interface V2Row {
  visitor_id: string | null;
  session_id: string | null;
  is_new_visitor: 0 | 1 | null;
  is_new_session: 0 | 1 | null;
  gpc: 0 | 1;
  sec_fetch_site: string | null;
  sec_fetch_dest: string | null;
  click_id: string | null;
  utm_term: string | null;
  utm_content: string | null;
  consent_state: ConsentState | null;
}

/** Minimal D1 surface. A real D1Database satisfies it. */
export interface D1Like {
  prepare(sql: string): { bind(...values: unknown[]): any };
  batch?(statements: any[]): Promise<unknown>;
}

export type IdsLike = { visitorId?: string | null; sessionId?: string | null } | null | undefined;

export type EventType = 'outbound' | 'download' | 'contact' | 'form_submit' | 'search' | 'js_error' | 'not_found' | 'goal';

// ids.js
export const VID_COOKIE: '_vid';
export const SID_COOKIE: '_sid';
export const VID_MAX_AGE: number;
export const SID_MAX_AGE: number;
export const NO_COOKIE_COUNTRIES: readonly string[];
export const CLICK_ID_PARAMS: readonly string[];
export const V2_COLS: readonly (keyof V2Row)[];
export function parseCookies(header: string | null): Map<string, string>;
export function readIds(request: Request): { visitorId: string | null; sessionId: string | null };
export function newId(): string;
export function clickIdType(url: URL): string | null;
export function assignIds(request: Request, opts: AssignIdsOptions): Ids;
/** Never cache the returned response: it carries Set-Cookie. */
export function withCookies(response: Response, setCookies: string[]): Response;
export function v2Columns(request: Request, ids: Partial<Ids> | null | undefined): V2Row;

// collect.js
export const BEACON_PATH: '/t.js';
export const COLLECT_PATH: '/_e';
export const BODY_CAP: number;
export const MAX_EVENTS: number;
export const REDACTED: '[redacted]';
export const SECRET_PARAM: RegExp;
export const EVENT_TYPES: readonly EventType[];
export function isKitPath(pathname: string): boolean;
export function serveBeacon(): Response;
export function clampNum(v: unknown, min: number, max: number, o?: { round?: boolean; nullBelow?: boolean }): number | null;
export function capStr(v: unknown, n: number): string | null;
export function sanitizeUrl(raw: unknown, o?: { noQuery?: boolean; cap?: number }): string | null;
export function sanitizePath(v: unknown): string | null;
export function redactMessage(m: string | null): string | null;
export function sanitizeProps(p: unknown): string | null;
export function normalizeEvent(
  e: unknown,
  allowed: Set<string> | readonly string[],
): { type: string; name: string | null; target_url: string | null; value: number | null; props: string | null } | null;
/** POST /_e. Always resolves to a 204 and never throws. */
export function handleBeacon(request: Request, db: D1Like | undefined, opts: { botClass: BotClass | string; ids?: IdsLike; cf?: unknown }): Promise<Response>;
/** Server-side event. Never throws. */
export function logEvent(
  db: D1Like | undefined,
  request: Request,
  ev: { type: EventType; name?: string | null; value?: number | null; props?: Record<string, unknown> | null; ids?: IdsLike; targetUrl?: string | null; cf?: unknown },
): Promise<void>;

// beacon-source.js
export const BEACON_SOURCE: string;
