import type { Challenge, ChallengeDetail, ChallengeRunResult, ChallengeSubmitResult, Chapter, Competition, CompetitionDetail, CompetitionRegistration, CompetitionResult, CompetitionSubmission, Course, Enrollment, ExerciseDetail, ExerciseResult, LessonDetail, Project, PracticalAdmin, PracticalClass, PracticalClassAdmin, PracticalDetail, PracticalSubject, PracticalSubjectAdmin, PracticalSummary } from "@/types";

/**
 * API client for Code-Yaar learning platform.
 * Connects the Next.js frontend to the Django REST API.
 *
 * Auth model:
 * - The access token lives in memory only, never in storage, so a script
 *   injected into the page cannot lift a durable credential out of it.
 * - The refresh token is an HttpOnly cookie issued by the API. JavaScript
 *   cannot read it; `credentials: 'include'` sends it to `/auth/*` endpoints,
 *   which additionally require a CSRF double-submit header.
 * - A single boolean storage hint records "this browser had a session" so a
 *   first-time visitor does not pay for two pointless requests on load.
 *
 * All progress, XP, and exercise state is managed server-side.
 * The frontend only requests actions; Django validates and returns authoritative state.
 */

// Normalize the API base so a trailing slash in NEXT_PUBLIC_API_URL can't
// produce double slashes (e.g. ``api//me/certificates/``) that break routing.
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api').replace(/\/+$/, '');

const SESSION_HINT_KEY = 'cy_has_session';

/** Endpoints that must never trigger an access-token refresh from their own 401. */
const NO_REFRESH = new Set([
  '/auth/csrf/',
  '/auth/login/',
  '/auth/register/',
  '/auth/logout/',
  '/auth/token/refresh/',
  '/auth/password-reset/',
  '/auth/password-reset/confirm/',
  '/auth/verify-email/',
]);

// ─── Token storage (memory only) ────────────────────────────────────────────

let accessToken: string | null = null;
let currentUserId: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string) {
  if (accessToken !== token) clearResponseCache();
  accessToken = token;
}

export function clearAccessToken() {
  accessToken = null;
  currentUserId = null;
}

// Legacy aliases: several modules still import these names.
export const getToken = getAccessToken;
export const setToken = setAccessToken;

/** True when this browser previously signed in (survives a reload). */
export function hasSessionHint(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
}

function markSessionHint() {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SESSION_HINT_KEY, '1');
}

function clearSessionHint() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SESSION_HINT_KEY);
}

/** Forget the session locally. The refresh cookie is only cleared server-side. */
export function clearToken() {
  clearAccessToken();
  clearResponseCache();
  clearSessionHint();
  clearCache();
}

export { getCacheMetrics };

// ─── Errors ─────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  /** DRF field errors keyed by field name, e.g. `{ email: ['Already taken.'] }`. */
  fieldErrors?: Record<string, string[]>;
  /** Machine-readable code the API may attach (e.g. `token_expired`). */
  code?: string;
  /** Account address the API named in the error, when it is safe to show. */
  email?: string;

  constructor(
    status: number,
    message: string,
    fieldErrors?: Record<string, string[]>,
    code?: string,
    email?: string
  ) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
    this.fieldErrors = fieldErrors;
    this.code = code;
    this.email = email;
  }
}

function flattenErrors(data: unknown, prefix = ''): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  if (!data || typeof data !== 'object') return errors;

  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    const field = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      if (key !== 'detail' && key !== 'error' && key !== 'code') {
        (errors[field] ||= []).push(value);
      }
    } else if (Array.isArray(value)) {
      const messages = value.filter((item): item is string => typeof item === 'string');
      if (messages.length) {
        errors[field] = messages;
      } else {
        value.forEach((item) => Object.assign(errors, flattenErrors(item, field)));
      }
    } else if (value && typeof value === 'object') {
      Object.assign(errors, flattenErrors(value, field));
    }
  }
  return errors;
}

async function readError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let fieldErrors: Record<string, string[]> | undefined;
  let code: string | undefined;
  let email: string | undefined;

  const text = await res.text().catch(() => '');
  if (text) {
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      const flattened = flattenErrors(data);
      if (Object.keys(flattened).length) fieldErrors = flattened;

      if (typeof data.detail === 'string') message = data.detail;
      else if (typeof data.error === 'string') message = data.error;
      else if (fieldErrors) message = Object.values(fieldErrors)[0]?.[0] ?? message;
      if (typeof data.code === 'string') code = data.code;
      if (typeof data.email === 'string' && data.email) email = data.email;
    } catch {
      // A server error under DEBUG answers with Django's HTML debug page.
      // Rendering that in the UI is noise, so it becomes a short message.
      const body = text.trim();
      if (body.startsWith('<')) {
        message = `The API returned a server error (${res.status}). Check the server log for the traceback.`;
      } else if (body) {
        message = body.slice(0, 300);
      }
    }
  }
  return new ApiError(res.status, message, fieldErrors, code, email);
}

/**
 * Human-readable reason a verification-email request failed.
 *
 * DRF answers 429 with "Request was throttled. Expected available in N
 * seconds.", which is accurate but reads like a stack trace to a user, so the
 * wait is restated in minutes. Anything that is not an ApiError never reached
 * the server at all (offline, API stopped), and saying so is more useful than
 * pretending the mail was sent.
 */
export function describeResendError(caught: unknown): string {
  if (!(caught instanceof ApiError)) {
    return "We couldn't reach the API, so no email was sent. Check your connection and try again.";
  }
  if (caught.status === 429) {
    const seconds = Number(/(\d+)\s*second/i.exec(caught.message)?.[1] ?? 0);
    if (seconds > 0) {
      const minutes = Math.ceil(seconds / 60);
      return `Too many requests. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
    }
    return 'Too many requests. Try again in a few minutes.';
  }
  return caught.message || 'The verification email could not be sent. Please try again.';
}

/**
 * Turn a failed credential-download response into an actionable error.
 *
 * Downloads stream through `authorizedFetch`, so a non-2xx here almost always
 * means the session lapsed mid-flight (401/403) or the API is unreachable
 * (status 0) — both read as a baffling "Download failed" unless named plainly.
 */
async function readDownloadError(res: Response, format: string): Promise<ApiError> {
  const err = await readError(res);
  if (err.status === 401 || err.status === 403) {
    return new ApiError(
      err.status,
      'Your session has expired. Please sign in again to download this file.',
      undefined,
      'auth_expired'
    );
  }
  if (err.status === 0) {
    return new ApiError(0, `Can't reach the server to build the ${format}. Check your connection and try again.`);
  }
  return err;
}

// Wording shared by every screen that asks for verification mail, so a transport
// problem always reads the same way instead of being paraphrased per page.
export const MAIL_DISABLED_MESSAGE =
  "This server can't send email right now — its mail settings need to be fixed before any link can arrive.";
export const MAIL_REFUSED_MESSAGE =
  "The server could not hand the message to the mail service. Check the API's SMTP settings and try again.";

// DRF paginates list endpoints globally (PageNumberPagination): they return
// { count, next, previous, results } rather than a bare array. Normalize so
// callers always get a plain array.
export type Paginated<T> = T[] | { results: T[]; count: number; next: string | null; previous: string | null };

function nextEndpoint(next: string): string {
  if (!next) return '';
  try {
    if (next.startsWith('http://') || next.startsWith('https://')) {
      const base = new URL(API_BASE);
      const u = new URL(next);
      if (u.pathname.startsWith(base.pathname)) {
        const path = u.pathname.slice(base.pathname.length) || '/';
        return `${path.startsWith('/') ? path : `/${path}`}${u.search}`;
      }
      const path = u.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
      return `${path.startsWith('/') ? path : `/${path}`}${u.search}`;
    }
  } catch {
    // fall through
  }
  return next;
}

/** Hard cap on any list page_size so no caller can pull an unbounded catalogue. */
export const MAX_PAGE_SIZE = 50;

async function fetchAllPages<T>(endpoint: string, options?: ApiRequestOptions): Promise<T[]> {
  let url: string | null = endpoint;
  const all: T[] = [];
  while (url) {
    const data: Paginated<T> = await request<Paginated<T>>(url, options);
    if (Array.isArray(data)) return data;
    all.push(...(data.results || []));
    url = data.next ? nextEndpoint(data.next) : null;
  }
  return all;
}

/** Clamp a requested page_size to the hard cap. */
function cappedPageSize(requested?: number): number {
  const size = requested == null ? MAX_PAGE_SIZE : Math.min(Math.max(Number(requested), 1), MAX_PAGE_SIZE);
  return size;
}

function unwrapList<T>(data: Paginated<T>): T[] {
  return Array.isArray(data) ? data : data.results;
}

// ─── CSRF + refresh plumbing ────────────────────────────────────────────────

/**
 * `fetch` rejects with a bare "Failed to fetch" when the API is unreachable
 * (server down, wrong origin rejected by CORS, DNS failure). That message is
 * unactionable in the UI, so it becomes an ApiError naming the API base URL.
 * `status: 0` marks it as a transport failure rather than an HTTP status.
 */
const FETCH_TIMEOUT_MS = 15000;
const MAX_FETCH_RETRIES = 2;
const RETRY_BACKOFF_MS = 400;

/**
 * Only requests that are safe to send twice are retried.
 *
 * Retrying a write cannot fix a slow connection: each attempt waits out the
 * full transport timeout, so a single slow POST turned into three attempts
 * (~46s) before the UI said anything, and a request that did reach the server
 * could be applied twice. Reads keep the retry; writes fail once and fast.
 */
const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function methodOf(init: RequestInit): string {
  return (init.method ?? 'GET').toUpperCase();
}

async function fetchOrThrow(url: string, init: RequestInit = {}): Promise<Response> {
  const maxRetries = RETRYABLE_METHODS.has(methodOf(init)) ? MAX_FETCH_RETRIES : 0;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: init.signal ?? controller.signal });
      clearTimeout(timeout);
      // Retry on transient server errors, but not on client errors (4xx) which
      // retrying cannot fix.
      if (res.status >= 500 && attempt < maxRetries) {
        lastError = res;
        await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS * (attempt + 1)));
        continue;
      }
      return res;
    } catch (caught) {
      clearTimeout(timeout);
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        if (timedOut) {
          lastError = new ApiError(0, `The API request timed out after ${FETCH_TIMEOUT_MS / 1000} seconds.`);
        } else {
          throw caught;
        }
      } else {
        lastError = caught;
      }
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  if (lastError instanceof Response) {
    throw await readError(lastError);
  }
  // A timeout already explained itself; replacing it with "can't reach the
  // API" hid the fact that the request was sent and the server was just slow.
  if (lastError instanceof ApiError) {
    throw lastError;
  }
  const hint = API_BASE.includes('localhost') || API_BASE.includes('127.0.0.1')
    ? ' Is the Django server running? (start both with scripts/dev.ps1)'
    : '';
  throw new ApiError(0, `Can't reach the API at ${API_BASE}.${hint}`);
}

let csrfToken: string | null = null;
let csrfInFlight: Promise<string> | null = null;

/** Read the CSRF token from the cookie Django already set on the response. */
function csrfFromCookie(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

async function fetchCsrfToken(): Promise<string> {
  // Django sets the CSRF cookie on the first response. Reading it locally
  // avoids a blocking network round trip on every fresh page load, where the
  // session restore used to wait for CSRF + refresh + /me/ in sequence.
  const cookieToken = csrfFromCookie();
  if (cookieToken) {
    csrfToken = cookieToken;
    return csrfToken;
  }
  const res = await fetchOrThrow(`${API_BASE}/auth/csrf/`, { credentials: 'include' });
  if (!res.ok) return '';
  const data = (await res.json()) as { csrfToken?: string };
  csrfToken = data.csrfToken || '';
  return csrfToken;
}

/** Fetch (once per page load) the token echoed back in `X-CSRFToken`. */
export function ensureCsrfToken(): Promise<string> {
  if (csrfToken) return Promise.resolve(csrfToken);
  if (!csrfInFlight) {
    csrfInFlight = fetchCsrfToken()
      .catch(() => '')
      .finally(() => { csrfInFlight = null; });
  }
  return csrfInFlight;
}

let refreshInFlight: Promise<string | null> | null = null;

async function performRefreshOnce(): Promise<{ token: string | null; rejected: boolean }> {
  const token = await ensureCsrfToken();
  if (!token) return { token: null, rejected: false };

  const res = await fetchOrThrow(`${API_BASE}/auth/token/refresh/`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': token },
  });

  if (!res.ok) {
    // 401/403 means the API rejected the refresh cookie outright.
    return { token: null, rejected: res.status === 401 || res.status === 403 };
  }

  const data = (await res.json()) as { access?: string };
  accessToken = data.access ?? null;
  markSessionHint();
  return { token: accessToken, rejected: false };
}

async function performRefresh(): Promise<string | null> {
  // With rotating refresh tokens shared across tabs, one tab's refresh can
  // race another's rotation and momentarily hit a just-blacklisted cookie.
  // A short bounded retry lets the settled cookie answer, so a healthy
  // session is not torn down by a transient collision.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { token, rejected } = await performRefreshOnce();
    if (token) return token;
    if (!rejected) return null; // transport / CSRF problem — retrying won't help
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 350));
      csrfToken = null; // force a fresh CSRF token tied to the settled cookie
    }
  }
  // Both attempts were rejected: the cookie is genuinely gone. Mirror that.
  clearToken();
  return null;
}

/**
 * Exchange the HttpOnly refresh cookie for a new access token.
 * Concurrent callers share one request so a burst of 401s cannot rotate the
 * refresh token several times in parallel (which would invalidate itself).
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh()
      .catch(() => null)
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

// ─── Request core ───────────────────────────────────────────────────────────

type CachePolicy = string;

export interface ApiRequestOptions extends RequestInit {
  /** Attach the in-memory access token. Defaults to true. */
  withAuth?: boolean;
  /** Disable the automatic refresh-and-retry on 401. */
  retryOnUnauthorized?: boolean;
  cachePolicy?: CachePolicy;
}

async function send(
  endpoint: string,
  init: RequestInit,
  withAuth: boolean
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (withAuth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  // Join base + endpoint with exactly one slash so callers can pass endpoints
  // with or without a leading slash without creating ``//`` in the URL.
  return fetchOrThrow(`${API_BASE}/${endpoint.replace(/^\/+/, '')}`, {
    ...init,
    headers,
    credentials: 'include',
  });
}

// Response cache for GET requests. Keys are cache-scope:policy:endpoint strings.
// In-flight deduplication prevents duplicate requests for the same key while a
// request is already pending.
const responseCache = new Map<string, { expiresAt: number; value: unknown }>();
const inFlightRequests = new Map<string, Promise<unknown>>();

function clearResponseCache(): void {
  responseCache.clear();
}

function clearCache(): void {
  clearResponseCache();
  inFlightRequests.clear();
  emitCacheInvalidation(['*']);
}

/**
 * Cache-invalidation event bridge.
 *
 * `lib/api.ts` owns the HTTP cache and knows when a mutation has invalidated a
 * read; TanStack Query owns the per-component cache. Without this bridge a
 * mutation dropped the HTTP entry while a mounted `useQuery` kept serving the
 * pre-mutation object until its staleTime expired — the mutation looked like
 * it had silently failed. Listeners receive the same prefixes mutations pass
 * to `invalidateCache`, or `['*']` when everything (including another account's
 * data) must go.
 */
type CacheInvalidationListener = (patterns: string[]) => void;
const cacheInvalidationListeners = new Set<CacheInvalidationListener>();

export function onApiCacheInvalidated(listener: CacheInvalidationListener): () => void {
  cacheInvalidationListeners.add(listener);
  return () => { cacheInvalidationListeners.delete(listener); };
}

function emitCacheInvalidation(patterns: string[]): void {
  for (const listener of cacheInvalidationListeners) listener(patterns);
}

function getCacheMetrics() {
  return { cached: responseCache.size, inFlight: inFlightRequests.size };
}

export function setCurrentUser(userId: number | string | null): void {
  currentUserId = userId == null ? null : String(userId);
}

export function getCurrentUserId(): string | null {
  return currentUserId;
}

function invalidateCache(...prefixes: string[]): void {
  if (prefixes.length === 0) {
    clearResponseCache();
    emitCacheInvalidation(['*']);
    return;
  }
  for (const prefix of prefixes) {
    for (const key of responseCache.keys()) {
      if (key.startsWith(prefix)) responseCache.delete(key);
    }
  }
  emitCacheInvalidation(prefixes);
}

function cacheScope(withAuth: boolean): string | null {
  return withAuth ? 'auth' : 'anon';
}

async function requestUncached<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { withAuth = true, retryOnUnauthorized = true, cachePolicy, ...init } = options;

  let res = await send(endpoint, init, withAuth);

  if (res.status === 401 && withAuth && retryOnUnauthorized && !NO_REFRESH.has(endpoint)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await send(endpoint, init, withAuth);
  }

  if (!res.ok) throw await readError(res);

  // Handle 204 No Content
  if (res.status === 204) return {} as T;

  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

function ttlForPolicy(cachePolicy: string): number {
  const ms = {
    leaderboard: 45_000,   // matches backend leaderboard cache TTL (45s)
    progress: 15_000,
    analytics: 60_000,
    profile: 60_000,
    dashboard: 60_000,
    courses: 600_000,      // matches backend course-list cache TTL (600s)
    tracks: 600_000,       // matches backend track-list cache TTL (600s)
    competitions: 60_000,
    practicals: 60_000,
    projects: 60_000,
  }[cachePolicy];
  return ms ?? 60_000;
}

async function cachedRequest<T>(
  cacheKey: string,
  ttl: number,
  execute: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.value as T;

  const inFlight = inFlightRequests.get(cacheKey);
  if (inFlight) return inFlight as Promise<T>;

  const pending = execute().finally(() => inFlightRequests.delete(cacheKey));
  inFlightRequests.set(cacheKey, pending);

  try {
    const value = await pending;
    if (ttl > 0) {
      responseCache.set(cacheKey, { expiresAt: now + ttl, value });
    }
    return value;
  } catch (error) {
    // Stale-while-error: if a transient/transport failure hits and we already
    // have a cached (even expired) value, serve it instead of surfacing a
    // "Connection Lost" for data that is merely out of date.
    if (cached !== undefined) {
      return cached.value as T;
    }
    throw error;
  }
}

export async function request<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { withAuth = true, cachePolicy, method = 'GET' } = options;
  if (!cachePolicy || method.toUpperCase() !== 'GET') {
    return requestUncached<T>(endpoint, options);
  }
  const scope = cacheScope(withAuth);
  if (!scope) return requestUncached<T>(endpoint, options);
  return cachedRequest(
    `${scope}:${cachePolicy}:${endpoint}`,
    ttlForPolicy(cachePolicy),
    () => requestUncached<T>(endpoint, options),
  );
}

/** Raw fetch on a protected endpoint with the same refresh-and-retry policy. */
async function authorizedFetch(endpoint: string, init: RequestInit = {}): Promise<Response> {
  let res = await send(endpoint, init, true);
  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await send(endpoint, init, true);
  }
  return res;
}

// ─── Auth Endpoints ─────────────────────────────────────────────────────────

export type UserRole = 'student' | 'instructor' | 'administrator';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  date_joined: string;
  role: UserRole;
  email_verified: boolean;
  is_super_admin: boolean;
}

export interface ProfileFields {
  avatar: string;
  bio: string;
  institution: string;
  education_level: string;
  github_url: string;
  linkedin_url: string;
}

export interface UserProfileData extends ProfileFields {
  full_name: string;
  role: string;
  email_verified: boolean;
  email_verified_at: string | null;
  xp_points: number;
  streak_days: number;
  level: number;
  last_active_at: string | null;
  created_at: string;
}

/** Payload of `GET /auth/me/`: nested `user`/`profile` plus flat profile keys. */
export interface MePayload extends ProfileFields {
  user: AuthUser;
  profile: UserProfileData;
  role: string;
  email_verified: boolean;
  xp_points: number;
  streak_days: number;
  level: number;
  last_active_at: string | null;
  email_changed?: boolean;
  verification_email_sent?: boolean;
  // Added by the profile upgrade: shareable + privacy + preference fields.
  location: string;
  website_url: string;
  is_profile_public: boolean;
  show_badges: boolean;
  show_activity: boolean;
  show_courses: boolean;
  notification_preferences: NotificationPreferences;
  longest_streak: number;
}

/** Name kept for existing consumers of the old `/auth/profile/` shape. */
export type AuthProfileData = MePayload;

export interface SessionResponse {
  access: string;
  token_type: string;
  expires_in: number;
  user: AuthUser;
  verification_email_sent?: boolean;
}

/**
 * Registration answer. When the API enforces email verification it withholds
 * the session until the address is confirmed, so `access` is absent and the
 * client must show the "check your email" screen instead of signing in.
 */
export interface RegisterResponse {
  user: AuthUser;
  access?: string;
  token_type?: string;
  expires_in?: number;
  verification_email_sent?: boolean;
}

export interface RegisterPayload {
  full_name: string;
  username: string;
  email: string;
  password: string;
  confirm_password: string;
}

/** Fields the profile API accepts. Privilege fields are rejected server-side. */
export interface UpdateProfilePayload extends Partial<ProfileFields> {
  username?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  // `avatar` is read-only here: writes are rejected in favour of the upload
  // endpoint, but the field is echoed back in the profile payload.
  location?: string;
  website_url?: string;
  is_profile_public?: boolean;
  show_badges?: boolean;
  show_activity?: boolean;
  show_courses?: boolean;
}

export const auth = {
  /** Echoes back the CSRF secret needed by cookie-authenticated endpoints. */
  csrf: () =>
    request<{ csrfToken: string }>('/auth/csrf/', {
      withAuth: false,
      retryOnUnauthorized: false,
    }),

  register: async (data: RegisterPayload): Promise<RegisterResponse> => {
    const session = await request<RegisterResponse>('/auth/register/', {
      method: 'POST',
      body: JSON.stringify(data),
      withAuth: false,
      retryOnUnauthorized: false,
    });
    if (session.access) {
      clearCache();
      setAccessToken(session.access);
      setCurrentUser(session.user.id);
      markSessionHint();
    }
    return session;
  },

  /** `identifier` is either an email address or a username. */
  login: async (data: { identifier: string; password: string }): Promise<SessionResponse> => {
    const session = await request<SessionResponse>('/auth/login/', {
      method: 'POST',
      body: JSON.stringify(data),
      withAuth: false,
      retryOnUnauthorized: false,
    });
    clearCache();
    setAccessToken(session.access);
    setCurrentUser(session.user.id);
    markSessionHint();
    return session;
  },

  logout: async (): Promise<void> => {
    const token = await ensureCsrfToken();
    try {
      await request<{ detail: string }>('/auth/logout/', {
        method: 'POST',
        headers: token ? { 'X-CSRFToken': token } : undefined,
        withAuth: false,
        retryOnUnauthorized: false,
      });
    } finally {
      clearToken();
      csrfToken = null;
    }
  },

  me: async () => {
    const me = await request<MePayload>('/auth/me/', { cachePolicy: 'profile' });
    setCurrentUser(me.user.id);
    return me;
  },

  updateMe: async (data: UpdateProfilePayload) => {
    const me = await request<MePayload>('/auth/me/', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    setCurrentUser(me.user.id);
    invalidateCache('profile:', 'profileStats:');
    return me;
  },

  changePassword: async (data: {
    current_password: string;
    new_password: string;
    confirm_password: string;
  }): Promise<{ detail: string; access: string }> => {
    const result = await request<{ detail: string; access: string }>(
      '/auth/change-password/',
      { method: 'POST', body: JSON.stringify(data) }
    );
    // The server revoked every other session and issued this one a new pair.
    setAccessToken(result.access);
    invalidateCache();
    markSessionHint();
    return result;
  },

  verifyEmail: (token: string) =>
    request<{ detail: string; user: AuthUser }>('/auth/verify-email/', {
      method: 'POST',
      body: JSON.stringify({ token }),
      withAuth: false,
      retryOnUnauthorized: false,
    }),

  /** Signed-in callers may omit the email (their own address is used). */
  resendVerification: (email?: string) =>
    request<{
      detail: string;
      verification_email_sent?: boolean;
      email_delivery_enabled?: boolean;
    }>('/auth/resend-verification/', {
      method: 'POST',
      body: JSON.stringify(email ? { email } : {}),
    }),

  requestPasswordReset: (email: string) =>
    request<{ detail: string }>('/auth/password-reset/', {
      method: 'POST',
      body: JSON.stringify({ email }),
      withAuth: false,
      retryOnUnauthorized: false,
    }),

  confirmPasswordReset: (data: { token: string; password: string; confirm_password: string }) =>
    request<{ detail: string }>('/auth/password-reset/confirm/', {
      method: 'POST',
      body: JSON.stringify(data),
      withAuth: false,
      retryOnUnauthorized: false,
    }),

  // Aliases kept for the pages that still speak the old profile vocabulary.
  getProfile: () => auth.me(),
  updateProfile: (data: Record<string, unknown>) => auth.updateMe(data),
};

export type ResendOutcome = { sent: true } | { sent: false; reason: string };

/**
 * The single resend path every screen must use: the request, the API's own
 * admission about the mail transport, and the error mapping. Resend is usually
 * anonymous — after a `403 email_not_verified` there is no session — and the
 * endpoint stays vague about the account, so `email_delivery_enabled` (a fact
 * about the deployment, identical for every caller) is what stops the button
 * from promising a link this server is incapable of sending.
 */
export async function sendResend(email?: string): Promise<ResendOutcome> {
  let result: Awaited<ReturnType<typeof auth.resendVerification>>;
  try {
    result = await auth.resendVerification(email);
  } catch (caught) {
    return { sent: false, reason: describeResendError(caught) };
  }
  if (result.email_delivery_enabled === false) {
    return { sent: false, reason: MAIL_DISABLED_MESSAGE };
  }
  if (result.verification_email_sent === false) {
    return { sent: false, reason: MAIL_REFUSED_MESSAGE };
  }
  return { sent: true };
}

/**
 * Re-establish an in-memory access token from the refresh cookie.
 * Returns the signed-in user payload, or null when there is no usable session.
 */
export async function restoreSession(): Promise<MePayload | null> {
  if (!hasSessionHint()) {
    clearAccessToken();
    return null;
  }

  const token = await refreshAccessToken();
  if (!token) return null;

  try {
    return await auth.me();
  } catch {
    clearToken();
    return null;
  }
}

// ─── Course Endpoints ───────────────────────────────────────────────────────

export const courses = {
  list: async (params?: { track?: string; difficulty?: string; language?: string; search?: string; page_size?: number; singlePage?: boolean; fetchAll?: boolean }): Promise<Course[]> => {
    const query = new URLSearchParams();
    if (params?.track) query.set('track', params.track);
    if (params?.difficulty) query.set('difficulty', params.difficulty);
    if (params?.language) query.set('language', params.language);
    if (params?.search) query.set('search', params.search);
    query.set('page_size', String(cappedPageSize(params?.page_size)));
    const qs = query.toString();
    // Single page by default: cap page_size at MAX_PAGE_SIZE so no caller can
    // pull an unbounded catalogue. Opt into full-catalogue pagination with
    // fetchAll: true when a caller genuinely needs every page.
    if (params?.fetchAll) {
      return fetchAllPages<Course>(`/courses/${qs ? `?${qs}` : ''}`, {
        cachePolicy: 'courses',
      });
    }
    const data = await request<Paginated<Course>>(`/courses/${qs ? `?${qs}` : ''}`, {
      cachePolicy: 'courses',
    });
    return unwrapList(data);
  },

  detail: (slug: string) =>
    request<Course>(`/courses/${slug}/`, { cachePolicy: 'courses' }),

  enroll: async (slug: string) => {
    const enrollment = await request<Enrollment>(`/courses/${slug}/enroll/`, { method: 'POST' });
    invalidateCache('courses:', 'tracks:', 'profileStats:', 'progress:');
    return enrollment;
  },

  chapters: async (courseSlug: string): Promise<Chapter[]> => {
    const data = await request<Paginated<Chapter>>(`/courses/${courseSlug}/chapters/`, {
      cachePolicy: 'courses',
    });
    return unwrapList(data);
  },

  lessons: (courseSlug: string) =>
    request<Paginated<LessonDetail>>(`/courses/${courseSlug}/lessons/`, {
      cachePolicy: 'courses',
    }),

  lessonDetail: (courseSlug: string, lessonSlug: string) =>
    request<LessonDetail>(`/courses/${courseSlug}/lessons/${lessonSlug}/`, {
      cachePolicy: 'courses',
    }),

  // Mark a lesson complete. Server-side rule: lessons with exercises only
  // complete when every active exercise is solved; reading lessons are
  // self-reported. Returns the honest status, never a fabricated one.
  completeLesson: async (lessonId: number) => {
    const result = await request<{
      status: string;
      xp_awarded: number;
      exercises_remaining: number;
      message: string;
      awarded_badges?: BadgeUnlock[];
    }>(`/lessons/${lessonId}/complete/`, { method: 'POST' });
    return result;
  },
};

// ─── Practicals Endpoints ──────────────────────────────────────────────────

export const practicals = {
  classes: async (): Promise<PracticalClass[]> => {
    const data = await request<Paginated<PracticalClass>>('/practical-classes/', {
      cachePolicy: 'practicals',
    });
    return unwrapList(data);
  },
  subjects: async (classSlug: string): Promise<PracticalSubject[]> => {
    const data = await request<Paginated<PracticalSubject>>(
      `/practical-subjects/?class=${encodeURIComponent(classSlug)}`,
      { cachePolicy: 'practicals' },
    );
    return unwrapList(data);
  },
  list: async (params: { classSlug: string; subjectSlug: string; search?: string }): Promise<PracticalSummary[]> => {
    const query = new URLSearchParams({
      class: params.classSlug,
      subject: params.subjectSlug,
    });
    if (params.search) query.set('search', params.search);
    const data = await request<Paginated<PracticalSummary>>(`/practicals/?${query.toString()}`, {
      cachePolicy: 'practicals',
    });
    return unwrapList(data);
  },
  detail: (slug: string) => request<PracticalDetail>(`/practicals/${slug}/`, {
    cachePolicy: 'practicals',
  }),
  complete: async (slug: string, completed: boolean) => {
    const result = await request(`/practicals/${slug}/complete/`, {
      method: completed ? 'POST' : 'DELETE',
    });
    invalidateCache('practicals:', 'progress:', 'profileStats:', 'leaderboard:');
    return result;
  },
  bookmark: async (slug: string, bookmarked: boolean) => {
    const result = await request(`/practicals/${slug}/bookmark/`, {
      method: bookmarked ? 'POST' : 'DELETE',
    });
    invalidateCache('practicals:');
    return result;
  },
};

export const practicalAdmin = {
  classes: async (search?: string) => {
    const data = await request<Paginated<PracticalClassAdmin>>(
      `/admin/practical-classes/${search ? `?search=${encodeURIComponent(search)}` : ''}`
    );
    return unwrapList(data);
  },
  saveClass: (data: Partial<PracticalClassAdmin>, id?: number) =>
    request<PracticalClassAdmin>(`/admin/practical-classes/${id ? `${id}/` : ''}`, {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(data),
    }),
  deleteClass: (id: number) =>
    request(`/admin/practical-classes/${id}/`, { method: 'DELETE' }),
  subjects: async (classId?: number) => {
    const query = classId ? `?practical_class=${classId}` : '';
    const data = await request<Paginated<PracticalSubjectAdmin>>(`/admin/practical-subjects/${query}`);
    return unwrapList(data);
  },
  saveSubject: (data: Partial<PracticalSubjectAdmin>, id?: number) =>
    request<PracticalSubjectAdmin>(`/admin/practical-subjects/${id ? `${id}/` : ''}`, {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(data),
    }),
  deleteSubject: (id: number) =>
    request(`/admin/practical-subjects/${id}/`, { method: 'DELETE' }),
  practicals: async (search?: string) => {
    const data = await request<Paginated<PracticalAdmin>>(
      `/admin/practicals/${search ? `?search=${encodeURIComponent(search)}` : ''}`
    );
    return unwrapList(data);
  },
  savePractical: (data: Partial<PracticalAdmin>, id?: number) =>
    request<PracticalAdmin>(`/admin/practicals/${id ? `${id}/` : ''}`, {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(data),
    }),
  deletePractical: (id: number) =>
    request(`/admin/practicals/${id}/`, { method: 'DELETE' }),
};

// ─── Sandbox Snippet Execution (lesson "Run" buttons) ────────────────────

/**
 * Languages the backend sandbox really executes. Keep in sync with
 * SnippetRunSerializer in backend/learning/api_views.py — a snippet in any
 * other language must render without a Run button rather than fake a result.
 */
export type RunnableLanguage = 'python' | 'cpp';

export const sandbox = {
  execute: (code: string, language: RunnableLanguage = 'python') =>
    request<{ status: string; output: string; error: string; execution_time_ms: number }>(
      '/execute/',
      { method: 'POST', body: JSON.stringify({ code, language }) }
    ),
};

// ─── Exercise Endpoints ─────────────────────────────────────────────────────

export const exercises = {
  list: (lessonId: number) =>
    request<Paginated<unknown>>(`/lessons/${lessonId}/exercises/`),

  detail: (exerciseId: number) =>
    request<ExerciseDetail>(`/exercises/${exerciseId}/`),

  run: (exerciseId: number, code: string) =>
    request<{ status: string; output: string; error: string; attempt_id: number }>(
      `/exercises/${exerciseId}/run/`,
      { method: 'POST', body: JSON.stringify({ code }) }
    ),

  submit: (exerciseId: number, data: { code?: string; selected_answer?: string | string[]; time_spent_seconds?: number }) =>
    request<ExerciseResult>(`/exercises/${exerciseId}/submit/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  hint: (exerciseId: number) =>
    request<{ hint: string | null; order: number; reveals_solution: boolean; xp_penalty: number; message?: string }>(
      `/exercises/${exerciseId}/hint/`
    ),
};

// ─── Progress Endpoints ─────────────────────────────────────────────────────

export const progress = {
  lessonProgress: {
    list: () => request('/lesson-progress/', { cachePolicy: 'progress' }),
    update: async (id: number, data: { status?: string; time_spent_seconds?: number }) => {
      const result = await request(`/lesson-progress/${id}/`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      invalidateCache('progress:', 'courses:', 'profileStats:', 'leaderboard:');
      return result;
    },
  },

  attempts: {
    list: () => request('/attempts/'),
  },

  enrollments: {
    list: async (): Promise<Enrollment[]> => {
      const data = await request<Paginated<Enrollment>>('/enrollments/');
      return unwrapList(data);
    },
  },

  xp: {
    list: () => request('/xp/'),
  },

  achievements: {
    list: () => request('/achievements/'),
    myAchievements: () => request('/my-achievements/'),
  },
};

// ─── Tracks ─────────────────────────────────────────────────────────────────

export type TrackCategory = 'school_board' | 'programming' | 'web' | 'ai' | 'other';

export interface TrackSummary {
  id: number;
  slug: string;
  title: string;
  description: string;
  icon: string;
  category: TrackCategory;
  category_display: string;
  cover_url: string | null;
  learning_objectives: string[];
  difficulty: string;
  estimated_hours: number;
  course_count: number;
  total_xp: number;
  enrolled: boolean;
  progress_percentage: number;
}

export interface TrackDetail {
  id: number;
  slug: string;
  title: string;
  description: string;
  icon: string;
  category: TrackCategory;
  category_display: string;
  cover_url: string | null;
  learning_objectives: string[];
  difficulty: string;
  estimated_hours: number;
  courses: Course[];
  course_count: number;
  total_xp: number;
  enrolled_course_count: number;
  completed_course_count: number;
  progress_percentage: number;
  continue_url_slug: string | null;
}

export const tracks = {
  list: async (params?: { category?: TrackCategory | ''; search?: string }): Promise<TrackSummary[]> => {
    const query = new URLSearchParams();
    if (params?.category) query.set('category', params.category);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    const data = await request<Paginated<TrackSummary>>(`/tracks/${qs ? `?${qs}` : ''}`, {
      cachePolicy: 'tracks',
    });
    return unwrapList(data);
  },
  detail: (slug: string) => request<TrackDetail>(`/tracks/${slug}/`, {
    cachePolicy: 'tracks',
  }),
  enroll: async (slug: string) => {
    const result = await request<Enrollment[]>(`/tracks/${slug}/enroll/`, { method: 'POST' });
    invalidateCache('tracks:', 'courses:', 'profileStats:', 'progress:');
    return result;
  },
};

// ─── Leaderboard ────────────────────────────────────────────────────────────

export const leaderboard = {
  list: (params?: { limit?: number; offset?: number }) => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.offset) query.set('offset', String(params.offset));
    const qs = query.toString();
    return request<{ total: number; limit: number; offset: number; entries: LeaderboardEntry[] }>(
      `/leaderboard/${qs ? `?${qs}` : ''}`,
      { cachePolicy: 'leaderboard' },
    );
  },
};

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  username: string;
  xp_points: number;
  level: number;
  streak_days: number;
  courses_completed: number;
  challenges_solved: number;
  full_name: string;
  avatar: string;
  followers_count: number;
}

// ─── Projects & Challenges ──────────────────────────────────────────────────

export const projects = {
  list: async (params?: { track?: string; difficulty?: string; page_size?: number }): Promise<Project[]> => {
    const query = new URLSearchParams();
    if (params?.track) query.set('track', params.track);
    if (params?.difficulty) query.set('difficulty', params.difficulty);
    query.set('page_size', String(cappedPageSize(params?.page_size)));
    const qs = query.toString();
    const data = await request<Paginated<Project>>(`/projects/${qs ? `?${qs}` : ''}`, {
      cachePolicy: 'projects',
    });
    return unwrapList(data);
  },
  detail: (slug: string) => request<Project>(`/projects/${slug}/`, {
    cachePolicy: 'projects',
  }),
};

export const challenges = {
  list: async (params?: { topic?: string; difficulty?: string; page_size?: number }): Promise<Challenge[]> => {
    const query = new URLSearchParams();
    if (params?.topic) query.set('topic', params.topic);
    if (params?.difficulty) query.set('difficulty', params.difficulty);
    query.set('page_size', String(cappedPageSize(params?.page_size)));
    const qs = query.toString();
    const data = await request<Paginated<Challenge>>(`/challenges/${qs ? `?${qs}` : ''}`, {
      cachePolicy: 'questions',
    });
    return unwrapList(data);
  },
  detail: (slug: string) => request<ChallengeDetail>(`/challenges/${slug}/`, {
    cachePolicy: 'questions',
  }),
  run: (slug: string, data: { code: string; language: string }) =>
    request<ChallengeRunResult>(`/challenges/${slug}/run/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  submit: async (slug: string, data: { code: string; language: string; submission_id?: string; time_spent_seconds?: number }) => {
    const result = await request<ChallengeSubmitResult>(`/challenges/${slug}/submit/`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateCache('questions:', 'leaderboard:', 'profileStats:', 'progress:');
    return result;
  },
};

export const competitions = {
  list: async (params?: {
    status?: string; category?: string; difficulty?: string; format?: string;
    delivery_mode?: string; search?: string; ordering?: string;
  }): Promise<Competition[]> => {
    const query = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    const qs = query.toString();
    const data = await request<Paginated<Competition>>(`/competitions/${qs ? `?${qs}` : ''}`, {
      withAuth: false,
      cachePolicy: 'competitions',
    });
    return unwrapList(data);
  },
  detail: (slug: string) => request<CompetitionDetail>(`/competitions/${slug}/`, {
    withAuth: false,
    cachePolicy: 'competitions',
  }),
  mine: async () => {
    const data = await request<Paginated<Competition>>('/competitions/mine/');
    return unwrapList(data);
  },
  register: (slug: string, data: {
    rules_accepted: boolean;
    registration_data?: Record<string, unknown>;
    team?: number;
    team_name?: string;
  }) =>
    request<CompetitionRegistration>(`/competitions/${slug}/register/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  registrationForm: (slug: string) =>
    request<RegistrationFormFieldPublic[]>(`/competitions/${slug}/registration-form/`, { withAuth: false }),
  submission: (slug: string) => request<CompetitionSubmission>(`/competitions/${slug}/submission/`),
  saveSubmission: (slug: string, data: Partial<CompetitionSubmission> & { submit?: boolean }) =>
    request<CompetitionSubmission>(`/competitions/${slug}/submission/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  leaderboard: (slug: string) => request<CompetitionResult[]>(`/competitions/${slug}/leaderboard/`, { withAuth: false }),
};

// ─── Public announcements, updates & registration form types ─────────────

export interface PublicAnnouncement {
  id: number;
  slug: string | null;
  title: string;
  short_description: string;
  body: string;
  category: string;
  category_label: string;
  priority: 'normal' | 'important' | 'urgent';
  priority_label: string;
  target_audience: string;
  cover_image: string | null;
  scheduled_at: string | null;
  published_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface PublicPlatformUpdate {
  id: number;
  slug: string | null;
  title: string;
  version: string;
  category: string;
  category_label: string;
  summary: string;
  content: string;
  change_list: string[];
  cover_image: string | null;
  target_audience: string;
  published_at: string | null;
  created_at: string;
}

export type RegistrationFieldType =
  | 'short_text' | 'long_text' | 'email' | 'phone' | 'number'
  | 'dropdown' | 'multiple_choice' | 'checkboxes' | 'url' | 'date';

export interface RegistrationFormFieldPublic {
  id: number;
  label: string;
  field_key: string;
  field_type: RegistrationFieldType;
  description: string;
  placeholder: string;
  required: boolean;
  options: Array<string | number>;
  validation: Record<string, number>;
  order: number;
}

export const announcements = {
  /** `page_size` lets a summary surface (the dashboard strip) avoid pulling
   * every announcement body just to show its first four titles. */
  list: async (params?: { category?: string; page_size?: number }): Promise<PublicAnnouncement[]> => {
    const query = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value) query.set(key, String(value));
    });
    const qs = query.toString();
    const data = await request<Paginated<PublicAnnouncement>>(`/announcements/${qs ? `?${qs}` : ''}`, { withAuth: false });
    return unwrapList(data);
  },
  detail: (slug: string) => request<PublicAnnouncement>(`/announcements/${slug}/`, { withAuth: false }),
};

export const platformUpdates = {
  list: async (params?: { category?: string }): Promise<PublicPlatformUpdate[]> => {
    const query = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    const qs = query.toString();
    const data = await request<Paginated<PublicPlatformUpdate>>(`/platform-updates/${qs ? `?${qs}` : ''}`, { withAuth: false });
    return unwrapList(data);
  },
  detail: (slug: string) => request<PublicPlatformUpdate>(`/platform-updates/${slug}/`, { withAuth: false }),
};

// ─── Profile Stats ────────────────────────────────────────────────────────

export const profileStats = {
  get: () => request<ProfileStatsData>('/profile/stats/', { cachePolicy: 'analytics' }),
};

export interface ProgressDashboardData {
  overview: {
    overall_percentage: number;
    total_courses: number;
    completed_courses: number;
    in_progress_courses: number;
    lessons_completed: number;
    lessons_total: number;
    practicals_completed: number;
    practicals_total: number;
    quizzes_attempted: number;
    average_quiz_score: number;
    highest_quiz_score: number;
    learning_time_seconds: number;
    current_streak: number;
    longest_streak: number;
  };
  courses: Array<{
    id: number;
    slug: string;
    title: string;
    status: string;
    total_lessons: number;
    completed_lessons: number;
    remaining_lessons: number;
    total_practicals: number | null;
    completed_practicals: number | null;
    progress_percentage: number;
    last_accessed_at: string | null;
  }>;
  subjects: Array<{
    id: number;
    title: string;
    class_title: string;
    total: number;
    completed: number;
    percentage: number;
  }>;
  classes: Array<{
    id: number;
    title: string;
    total: number;
    completed: number;
    percentage: number;
  }>;
  weekly_activity: Array<{ date: string; count: number }>;
  quiz_performance: Array<{ date: string; score: number }>;
  active_dates: string[];
  contribution_data: Array<{
    date: string;
    lessons_completed: number;
    practicals_completed: number;
    quizzes_completed: number;
    total_activities: number;
    intensity: 0 | 1 | 2 | 3 | 4;
  }>;
  total_learning_activities: number;
  active_learning_days: number;
  activities: Array<{
    id: number;
    type: string;
    title: string;
    status: string;
    associated_title: string | null;
    date: string;
    activity_date: string;
  }>;
  insights: string[];
}

export const progressDashboard = {
  get: (params?: { type?: string; from?: string; to?: string }) => {
    const query = new URLSearchParams();
    if (params?.type) query.set('type', params.type);
    if (params?.from) query.set('from', params.from);
    if (params?.to) query.set('to', params.to);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return request<ProgressDashboardData>(`/progress/${suffix}`, { cachePolicy: 'analytics' });
  },
};

export interface ProfileStatsData {
  user: {
    id: number;
    username: string;
    email: string;
    first_name: string;
    last_name: string;
    date_joined: string;
  };
  profile: {
    avatar: string;
    bio: string;
    location: string;
    role: string;
    website_url: string;
    xp_points: number;
    streak_days: number;
    longest_streak: number;
    level: number;
    is_profile_public: boolean;
    show_badges: boolean;
    show_activity: boolean;
    show_courses: boolean;
    notification_preferences: NotificationPreferences;
    last_active_at: string | null;
  };
  stats: {
    total_enrollments: number;
    active_enrollments: number;
    completed_courses: number;
    total_attempts: number;
    correct_attempts: number;
    unique_exercises_solved: number;
    lessons_completed: number;
    lessons_in_progress: number;
    achievements_earned: number;
    total_achievements: number;
  };
  xp_breakdown: Record<string, number>;
  xp_history: Array<{
    id: number;
    amount: number;
    action: string;
    description: string;
    created_at: string;
  }>;
  achievements: Array<{
    id: number;
    slug: string;
    title: string;
    description: string;
    icon: string;
    category: string;
    category_label: string;
    difficulty: string;
    difficulty_label: string;
    how_to_earn: string;
    level_label: string;
    xp_bonus: number;
    earned: boolean;
    earned_at: string | null;
    public_id: string | null;
    credential_id: string | null;
    recipient_name: string | null;
    verification_url: string | null;
    status: string | null;
    progress: { current: number; target: number; complete: boolean };
  }>;
  next_badge: {
    slug: string;
    title: string;
    description: string;
    how_to_earn: string;
    difficulty: string;
    difficulty_label: string;
    progress: { current: number; target: number };
  } | null;
  skills: Array<{
    id: number;
    name: string;
    category: string;
    proficiency: number;
    icon: string;
  }>;
  certifications: Array<{
    id: number;
    title: string;
    track_title: string;
    credential_id: string;
    earned_at: string;
  }>;
  active_enrollments: Array<{
    id: number;
    course_slug: string;
    course_title: string;
    track_title: string;
    progress_percentage: number;
    enrolled_at: string;
  }>;
  tracks: Array<{
    slug: string;
    title: string;
    course_count: number;
    enrolled_course_count: number;
    completed_course_count: number;
    progress_percentage: number;
  }>;
  /** Top of the leaderboard plus this learner's standing, computed with the
   * stats request so the dashboard does not fire a second section request. */
  leaderboard_snapshot: {
    rank: number;
    entries: Array<{
      rank: number;
      user_id: number;
      username: string;
      xp_points: number;
    }>;
  };
}

// ─── Certificates ───────────────────────────────────────────────────────────

export interface CertificateSummary {
  id: number;
  public_id: string;
  credential_id: string;
  student_name: string;
  course_title: string;
  course: number;
  course_slug: string;
  track?: number | null;
  track_slug?: string | null;
  track_title?: string | null;
  issued_at: string;
  completion_verified_at: string | null;
  final_score: number | null;
  status: 'active' | 'revoked' | 'superseded';
  is_valid: boolean;
  verification_url: string;
  pdf_url: string;
  png_url: string;
  /** Base64 PNG of the QR code that encodes `verification_url`. */
  qr_data_url: string;
  issuer: string;
}

// ─── In-app notifications ─────────────────────────────────────────────────

export type NotificationType =
  | 'badge_unlock'
  | 'streak_record'
  | 'track_complete'
  | 'xp_milestone';

export interface AppNotification {
  id: number;
  type: NotificationType;
  title: string;
  body: string;
  link: string;
  unread: boolean;
  created_at: string;
}

/** The five account-level notification toggles the API persists. */
export interface NotificationPreferences {
  achievements: boolean;
  learning_reminders: boolean;
  streak_reminders: boolean;
  community: boolean;
  announcements: boolean;
}

/**
 * A badge the server just awarded, echoed on a completion response so the
 * client can raise a toast without waiting on the notification list.
 */
export interface BadgeUnlock {
  slug: string;
  title: string;
  description: string;
  icon: string;
  category: string;
  difficulty: string;
  xp_bonus: number;
  public_id: string;
  credential_id: string;
}

export interface CertificateRequirement {
  key: string;
  label: string;
  met: boolean;
  detail: string;
}

export interface CertificateEligibility {
  eligible: boolean;
  final_score: number | null;
  requirements: CertificateRequirement[];
  lessons_required: boolean;
  lessons_completed: number;
  lessons_total: number;
  assessment_required: boolean;
  assessment_items: number;
  assessment_passed: number;
}

export interface PublicVerification {
  valid: boolean;
  found: boolean;
  public_id?: string;
  credential_id?: string;
  student_name?: string;
  course_title?: string;
  issued_at?: string;
  completion_verified_at?: string | null;
  status?: string;
  revoked?: boolean;
  superseded?: boolean;
  detail?: string;
  issuer?: string;
  verification_url?: string;
  qr_data_url?: string;
  final_score?: number | null;
}

// ─── Badges (earned achievements) ──────────────────────────────────────────

export interface AchievementDefinition {
  id: number;
  slug: string;
  title: string;
  description: string;
  icon: string;
  category: string;
  category_label: string;
  difficulty: string;
  difficulty_label: string;
  how_to_earn: string;
  xp_bonus: number;
  earned: boolean;
  earned_at: string | null;
  level_label: string;
  /** Server-derived progress; null for anonymous visitors. */
  progress: { current: number; target: number; complete: boolean } | null;
}

/** One badge actually earned by the signed-in learner. */
export interface EarnedBadge {
  id: number;
  achievement: AchievementDefinition;
  earned_at: string;
  public_id: string;
  credential_id: string;
  recipient_name: string;
  status: 'active' | 'revoked';
  is_valid: boolean;
  verification_url: string;
}

/** Public, privacy-safe badge verification payload. */
export interface BadgeVerification {
  valid: boolean;
  found: boolean;
  kind: 'badge';
  public_id?: string;
  credential_id?: string;
  recipient_name?: string;
  title?: string;
  description?: string;
  category?: string;
  category_label?: string;
  level_label?: string;
  skill_name?: string;
  issued_at?: string | null;
  issuer?: string;
  status?: string;
  revoked?: boolean;
  verification_url?: string;
  detail?: string;
}

export const certificates = {
  myCertificates: async (): Promise<CertificateSummary[]> => {
    const data = await request<Paginated<CertificateSummary>>('/me/certificates/');
    return unwrapList(data);
  },

  eligibility: (courseSlug: string) =>
    request<CertificateEligibility>(`/courses/${courseSlug}/certificate/eligibility/`),

  issue: (courseSlug: string) =>
    request<CertificateSummary>(`/courses/${courseSlug}/certificate/issue/`, { method: 'POST' }),
  trackEligibility: (trackSlug: string) =>
    request<CertificateEligibility>(`/tracks/${trackSlug}/certificate/eligibility/`),
  issueTrack: (trackSlug: string) =>
    request<CertificateSummary>(`/tracks/${trackSlug}/certificate/issue/`, { method: 'POST' }),

  // Public, unauthenticated verification endpoint.
  verify: (publicId: string) =>
    request<PublicVerification>(`/certificates/verify/${encodeURIComponent(publicId)}/`),

  // Download is owner-restricted and bearer-authenticated, so stream the file
  // through fetch with the Authorization header and hand the blob to the
  // browser rather than navigating to the URL directly.
  download: async (publicId: string, format: 'pdf' | 'png' = 'pdf'): Promise<void> => {
    const res = await authorizedFetch(
      `/certificates/${encodeURIComponent(publicId)}/download/?format=${format}`
    );
    if (!res.ok) {
      throw await readDownloadError(res, format.toUpperCase());
    }
    const blob = await res.blob();
    triggerBlobDownload(blob, `code-yaar-${publicId}.${format}`);
  },
};

/** Hand a fetched blob to the browser as a real file download. */
function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ─── Badges ────────────────────────────────────────────────────────────────

/** Unauthenticated badge verification against the real earned-achievement row. */
export const badges = {
  myAchievements: async (): Promise<EarnedBadge[]> => {
    const data = await request<Paginated<EarnedBadge>>('/my-achievements/');
    return unwrapList(data);
  },

  verify: (identifier: string) =>
    request<BadgeVerification>(`/badges/verify/${encodeURIComponent(identifier)}/`),

  // Owner-restricted download of the official vector/raster badge artwork.
  download: async (
    identifier: string,
    format: 'png' | 'svg' = 'png'
  ): Promise<void> => {
    const res = await authorizedFetch(
      `/badges/${encodeURIComponent(identifier)}/download/?format=${format}`
    );
    if (!res.ok) throw await readDownloadError(res, format.toUpperCase());
    triggerBlobDownload(await res.blob(), `code-yaar-${identifier}.${format}`);
  },

  /**
   * Public badge artwork URL (used for previews and Open Graph images).
   * Served by Django from the real record — never a placeholder.
   */
  publicImageUrl: (identifier: string): string =>
    `${API_BASE}/badges/verify/${encodeURIComponent(identifier)}/image.png`,

  /**
   * Public LinkedIn-ready achievement graphic (badge + branding + verify URL).
   * `square` = 1200×1200 (default), `wide` = 1200×627 link-preview card.
   */
  shareImageUrl: (identifier: string, preset: 'square' | 'wide' = 'square'): string =>
    `${API_BASE}/badges/verify/${encodeURIComponent(
      identifier
    )}/share.png?preset=${preset}`,

  /** Download the LinkedIn share graphic as a standalone PNG file. */
  downloadShareImage: async (
    identifier: string,
    preset: 'square' | 'wide' = 'square'
  ): Promise<void> => {
    const res = await fetch(badges.shareImageUrl(identifier, preset));
    if (!res.ok) throw await readError(res);
    triggerBlobDownload(await res.blob(), `code-yaar-${identifier}-share-${preset}.png`);
  },
};

// ─── Achievement catalogue (earned + locked, with progress) ────────────────

export const achievements = {
  /** Full badge grid from `GET /api/achievements/`: difficulty, progress, etc. */
  list: async (): Promise<AchievementDefinition[]> => {
    const data = await request<Paginated<AchievementDefinition>>('/achievements/');
    return unwrapList(data);
  },
};

// ─── In-app notifications ──────────────────────────────────────────────────

export interface NotificationListResult {
  results: AppNotification[];
  unread_count: number;
  next: boolean;
  previous: boolean;
}

export const notifications = {
  list: (params?: { page?: number; page_size?: number }) => {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.page_size) query.set('page_size', String(params.page_size));
    const qs = query.toString();
    return request<NotificationListResult>(`/notifications/${qs ? `?${qs}` : ''}`);
  },

  markRead: (id: number) =>
    request<{ id: number; unread: boolean }>(`/notifications/${id}/read/`, { method: 'POST' }),

  markAllRead: () =>
    request<{ marked_read: number }>('/notifications/read-all/', { method: 'POST' }),
};

// ─── Avatar upload / removal (multipart) ───────────────────────────────────

/**
 * Multipart POST/DELETE that keeps the token-refresh-on-401 behaviour of
 * `authorizedFetch` but lets the browser set the `multipart/form-data`
 * boundary (the JSON content type in `send` would break the encoding).
 */
async function multipartRequest<T>(endpoint: string, init: RequestInit): Promise<T> {
  const build = (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetchOrThrow(`${API_BASE}${endpoint}`, { ...init, headers, credentials: 'include' });
  };
  let res = await build();
  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await build();
  }
  if (!res.ok) throw await readError(res);
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export const avatar = {
  /** Upload a cropped avatar; returns the authoritative stored URL. */
  upload: (blob: Blob) => {
    const form = new FormData();
    form.append('file', blob, 'avatar.jpg');
    return multipartRequest<{ avatar: string }>('/profile/avatar/', {
      method: 'POST',
      body: form,
    });
  },

  /** Remove the picture, restoring the default initials avatar. */
  remove: () =>
    multipartRequest<{ avatar: string; detail: string }>('/profile/avatar/', {
      method: 'DELETE',
    }),
};

// ─── Account-level notification preferences ────────────────────────────────

export const preferences = {
  patch: (data: Partial<NotificationPreferences>) =>
    request<{ notification_preferences: NotificationPreferences }>('/profile/preferences/', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
};

// ─── Public (shareable) profile ────────────────────────────────────────────

export interface PublicProfileData {
  username: string;
  display_name: string;
  avatar: string;
  bio: string;
  location: string;
  joined_at: string;
  github_url: string;
  linkedin_url: string;
  website_url: string;
  stats: {
    level: number;
    xp_points: number;
    streak_days: number;
    longest_streak: number;
    courses_completed: number;
    badges_earned: number;
  };
  show_badges: boolean;
  show_courses: boolean;
  show_activity: boolean;
  badges: Array<{
    slug: string;
    title: string;
    description: string;
    icon: string;
    category: string;
    difficulty: string;
    earned_at: string;
    verification_url: string;
  }>;
  tracks_completed: Array<{ slug: string; title: string }>;
  recent_activity: Array<{
    amount: number;
    action: string;
    description: string;
    created_at: string;
  }>;
}

export const users = {
  /** Unauthenticated public profile; 404 when private or unknown. */
  publicProfile: (username: string) =>
    request<PublicProfileData>(`/users/${encodeURIComponent(username)}/`),
};

// ─── Account deletion request (recorded, never executed inline) ────────────

export const account = {
  requestDeletion: () =>
    request<{ detail: string; requested_at: string }>('/account/deletion-request/', {
      method: 'POST',
    }),
};

// ─── Developer Portfolio ──────────────────────────────────────────────────

export type ProjectCategory =
  | 'web_development' | 'ai' | 'machine_learning' | 'backend' | 'frontend'
  | 'mobile' | 'developer_tools' | 'automation' | 'data_science' | 'other';

export type ProjectStatus = 'in_progress' | 'completed' | 'archived';
export type ProjectVisibility = 'public' | 'private';

export const PROJECT_CATEGORY_LABELS: Record<ProjectCategory, string> = {
  web_development: 'Web Development',
  ai: 'Artificial Intelligence',
  machine_learning: 'Machine Learning',
  backend: 'Backend Development',
  frontend: 'Frontend Development',
  mobile: 'Mobile Applications',
  developer_tools: 'Developer Tools',
  automation: 'Automation',
  data_science: 'Data Science',
  other: 'Other',
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  in_progress: 'In progress',
  completed: 'Completed',
  archived: 'Archived',
};

export interface ProjectImage {
  id: number;
  image_url: string;
  alt_text: string;
  display_order: number;
}

/** Owner-facing project (includes visibility + ordering fields). */
export interface StudentProject {
  id: number;
  title: string;
  slug: string;
  short_description: string;
  overview: string;
  category: ProjectCategory;
  category_label: string;
  status: ProjectStatus;
  status_label: string;
  cover_image: string | null;
  cover_image_url: string;
  github_url: string;
  live_demo_url: string;
  docs_url: string;
  problem_statement: string;
  solution: string;
  technical_details: string;
  challenges: string;
  lessons_learned: string;
  contributions: string;
  technologies: string[];
  start_date: string | null;
  completion_date: string | null;
  featured: boolean;
  display_order: number;
  visibility: ProjectVisibility;
  images: ProjectImage[];
  created_at: string;
  updated_at: string;
}

/** Public projection omits owner-only fields. */
export type PublicProject = Omit<StudentProject, 'visibility' | 'display_order' | 'created_at' | 'updated_at'>;

export interface StudentProjectInput {
  title: string;
  short_description: string;
  overview?: string;
  category: ProjectCategory;
  status?: ProjectStatus;
  github_url?: string;
  live_demo_url?: string;
  docs_url?: string;
  problem_statement?: string;
  solution?: string;
  technical_details?: string;
  challenges?: string;
  lessons_learned?: string;
  contributions?: string;
  technologies?: string[];
  start_date?: string | null;
  completion_date?: string | null;
  featured?: boolean;
  visibility?: ProjectVisibility;
}

export interface PortfolioData {
  id: number;
  headline: string;
  about: string;
  interests: string[];
  currently_learning: string;
  enjoys_building: string;
  is_published: boolean;
  show_skills: boolean;
  show_achievements: boolean;
  show_learning_progress: boolean;
  show_social_links: boolean;
  show_location: boolean;
  show_contact: boolean;
  created_at: string;
  updated_at: string;
  full_name: string;
  username: string;
  avatar_url: string;
  location: string;
  github_url: string;
  linkedin_url: string;
  website_url: string;
  is_profile_public: boolean;
}

export type PortfolioPatch = Partial<
  Pick<
    PortfolioData,
    | 'headline' | 'about' | 'interests' | 'currently_learning' | 'enjoys_building'
    | 'show_skills' | 'show_achievements' | 'show_learning_progress'
    | 'show_social_links' | 'show_location' | 'show_contact'
  >
>;

export interface PublicSkillItem {
  name: string;
  proficiency: number;
  proficiency_label: string;
  demonstrated: boolean;
}

export interface PublicPortfolioData {
  username: string;
  display_name: string;
  avatar: string;
  headline: string;
  location: string;
  social_links: Partial<Record<'github_url' | 'linkedin_url' | 'website_url', string>>;
  contact_enabled: boolean;
  about: { text: string; interests: string[]; currently_learning: string; enjoys_building: string };
  projects: PublicProject[];
  skills: { visible: boolean; groups: Array<{ category: string; items: PublicSkillItem[] }> };
  achievements: {
    visible: boolean;
    items: Array<{
      slug: string; title: string; description: string; icon: string;
      category: string; difficulty: string; earned_at: string; verification_url: string;
    }>;
  };
  learning_journey: {
    visible: boolean;
    tracks_completed: Array<{ slug: string; title: string }>;
    courses_completed: Array<{ title: string; track: string; completed_at: string | null }>;
  };
  followers_count: number;
  following_count: number;
  is_following: boolean;
}

export interface FollowSummary {
  username: string;
  display_name: string;
  avatar: string;
  headline: string;
}

export interface FollowList {
  count: number;
  results: FollowSummary[];
}

export const social = {
  follow: (username: string) =>
    request<{ following: boolean; followers_count: number; following_count: number }>(
      `/users/${encodeURIComponent(username)}/follow/`,
      { method: 'POST' },
    ),
  unfollow: (username: string) =>
    request<{ following: boolean; followers_count: number; following_count: number }>(
      `/users/${encodeURIComponent(username)}/follow/`,
      { method: 'DELETE' },
    ),
  followers: (username: string) =>
    request<FollowList>(`/users/${encodeURIComponent(username)}/followers/`, { withAuth: false }),
  following: (username: string) =>
    request<FollowList>(`/users/${encodeURIComponent(username)}/following/`, { withAuth: false }),
};

/**
 * Encode a project payload as multipart form data. `technologies` (a JSON
 * list) and dates are serialized the way DRF's FormParser expects; the cover
 * image, when present, is appended as a file.
 */
function projectToFormData(payload: StudentProjectInput, cover?: File | null): FormData {
  const form = new FormData();
  const add = (key: keyof StudentProjectInput) => {
    const value = payload[key];
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) form.append(key, JSON.stringify(value));
    else if (typeof value === 'boolean') form.append(key, value ? 'true' : 'false');
    else form.append(key, String(value));
  };
  (Object.keys(payload) as Array<keyof StudentProjectInput>).forEach(add);
  if (cover) form.append('cover_image', cover, cover.name || 'cover.jpg');
  return form;
}

export const portfolio = {
  getMy: () => request<PortfolioData>('/portfolio/me/'),
  patchMy: (data: PortfolioPatch) =>
    request<PortfolioData>('/portfolio/me/', { method: 'PATCH', body: JSON.stringify(data) }),
  publish: () => request<PortfolioData>('/portfolio/publish/', { method: 'POST' }),
  unpublish: () => request<PortfolioData>('/portfolio/unpublish/', { method: 'POST' }),
  getPublic: (username: string) =>
    request<PublicPortfolioData>(`/portfolio/${encodeURIComponent(username)}/`, { withAuth: false }),
};

export const studentProjects = {
  list: async (params?: { category?: string; visibility?: string; featured?: boolean }): Promise<StudentProject[]> => {
    const query = new URLSearchParams();
    if (params?.category) query.set('category', params.category);
    if (params?.visibility) query.set('visibility', params.visibility);
    if (params?.featured !== undefined) query.set('featured', String(params.featured));
    const qs = query.toString();
    const data = await request<Paginated<StudentProject>>(`/portfolio/projects/${qs ? `?${qs}` : ''}`);
    return unwrapList(data);
  },
  get: (id: number) => request<StudentProject>(`/portfolio/projects/${id}/`),
  create: (payload: StudentProjectInput, cover?: File | null) =>
    multipartRequest<StudentProject>('/portfolio/projects/', {
      method: 'POST',
      body: projectToFormData(payload, cover),
    }),
  update: (id: number, payload: StudentProjectInput, cover?: File | null) =>
    multipartRequest<StudentProject>(`/portfolio/projects/${id}/`, {
      method: 'PATCH',
      body: projectToFormData(payload, cover),
    }),
  remove: (id: number) => request(`/portfolio/projects/${id}/`, { method: 'DELETE' }),
  reorder: (items: Array<{ id: number; display_order: number }>) =>
    request<StudentProject[]>('/portfolio/projects/reorder/', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  addImage: (id: number, file: File, altText = '') => {
    const form = new FormData();
    form.append('image', file, file.name || 'image.jpg');
    form.append('alt_text', altText);
    return multipartRequest<ProjectImage>(`/portfolio/projects/${id}/images/`, {
      method: 'POST',
      body: form,
    });
  },
  removeImage: (id: number, imageId: number) =>
    request(`/portfolio/projects/${id}/images/${imageId}/`, { method: 'DELETE' }),
  getPublicProject: (username: string, slug: string) =>
    request<PublicProject>(
      `/portfolio/${encodeURIComponent(username)}/projects/${encodeURIComponent(slug)}/`,
      { withAuth: false },
    ),
};

