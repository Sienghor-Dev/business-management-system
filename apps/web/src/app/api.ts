import { reportNetworkError, reportReachable } from './connectivity';
/** Typed fetch wrapper for the /api/v1 REST API. */
export interface ApiErrorDetails {
  path?: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    public requestId?: string,
  ) {
    super(message);
  }
  /** Field-level validation messages keyed by path. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return firstPerField((this.details as ApiErrorDetails[]).filter((d) => d.path).map((d) => [d.path!, d.message]));
  }
  get isLocked() {
    return this.code === 'FEATURE_LOCKED' || this.code === 'FEATURE_READ_ONLY';
  }
}

let organizationId: string | null = null;
let onUnauthenticated: (() => void) | null = null;
let onPasswordChange: (() => void) | null = null;
export const setApiOrganization = (id: string | null) => (organizationId = id);
export const setApiHandlers = (h: { unauthenticated: () => void; passwordChange: () => void }) => {
  onUnauthenticated = h.unauthenticated;
  onPasswordChange = h.passwordChange;
};

export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

type Query = Record<string, string | number | boolean | null | undefined>;
export function qs(query?: Query): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(method: string, path: string, body?: unknown, init: { headers?: Record<string, string>; raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (organizationId) headers['X-Organization-Id'] = organizationId;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body), credentials: 'include' });
  } catch {
    reportNetworkError();
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  // Any answer (even an error, except a gateway failure) means the server is reachable again.
  if (res.status < 502) reportReachable();
  else if (res.status === 502 || res.status === 503 || res.status === 504) reportNetworkError();
  if (init.raw) {
    if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Download failed');
    return res as unknown as T;
  }
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // Our API nests errors under `error`; the auth endpoints (Better Auth) answer { message, code } at the top level.
    const e = json?.error ?? (json && typeof json === 'object' && 'message' in json ? json : {});
    const message = (typeof e.message === 'string' && e.message.trim()) || res.statusText || fallbackMessage(res.status);
    const err = new ApiError(res.status, e.code ?? 'ERROR', message, e.details, e.requestId);
    // `/me` is the session probe: a 401 there is an answer, not an expired session.
    if (res.status === 401 && !path.startsWith('/auth/') && !path.startsWith('/me')) onUnauthenticated?.();
    if (res.status === 403 && (e.details as { reason?: string })?.reason === 'PASSWORD_CHANGE_REQUIRED') onPasswordChange?.();
    throw err;
  }
  return json as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', `${path}${qs(query)}`),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) => request<T>('POST', path, body ?? {}, { headers }),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Multipart upload (attachments). */
  upload: <T>(path: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<T>('POST', path, form);
  },
  /** Open a protected file (PDF/image) in a new tab via an object URL. */
  async open(path: string) {
    const res = await request<Response>('GET', path, undefined, { raw: true, headers: { Accept: '*/*' } });
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  /** Download a file (CSV or PDF export) using the session and tenant headers. */
  async download(path: string, query: Query, filename: string) {
    const res = await request<Response>('GET', `${path}${qs(query)}`, undefined, { raw: true, headers: { Accept: filename.endsWith('.pdf') ? 'application/pdf' : 'text/csv' } });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

/**
 * True only when the server definitively refused the request (validation, business rule,
 * permission…), so nothing was saved. Network failures, timeouts, 5xx and conflicts leave the
 * outcome unknown: the request may have succeeded (audit F-09).
 */
export function isDefinitiveRejection(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status);
}

/** Field → message, keeping the FIRST message per field (e.g. "Required" before a format rule). */
export function firstPerField(pairs: [string, string][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of pairs) if (!(k in out)) out[k] = v;
  return out;
}

/** Never show an empty error: HTTP/2 responses carry no status text. */
function fallbackMessage(status: number): string {
  if (status === 401) return 'Please sign in again.';
  if (status === 403) return 'You do not have permission to do that.';
  if (status === 404) return 'Not found. It may have been removed.';
  if (status === 409) return 'This was changed by someone else. Refresh and try again.';
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status >= 500) return 'The server had a problem. Try again in a moment.';
  return 'Something went wrong. Please try again.';
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Something went wrong. Please try again.';
}
