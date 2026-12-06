/**
 * Redaction for error-monitoring events (Phase 8, F-18). Used by the Worker and the Vue app in
 * Sentry's `beforeSend` / `beforeBreadcrumb`. It is deliberately conservative: request bodies and
 * cookies are dropped entirely, and any field whose NAME suggests a secret or personal financial
 * data is replaced — whatever its value — before the event leaves the process.
 *
 * Never sent: passwords, authentication tokens, session cookies, PINs. Avoided: bank account
 * details, employee identifiers, salary, tax identifiers, private transaction amounts and parties.
 */

export const REDACTED = '[Filtered]';

/** Field names (normalised: lower-case, no separators) that are always redacted. */
const SENSITIVE_NAME = new RegExp(
  [
    'pass(word|wd|phrase)?', 'secret', 'token', 'apikey', 'auth', 'authorization', 'cookie', 'session', 'csrf', 'otp', 'pin', 'credential', 'signature', 'privatekey',
    'bank', 'iban', 'swift', 'accountnumber', 'accountno', 'cardnumber', 'card', 'cvv',
    'salary', 'wage', 'gross', 'netpay', 'payslip', 'compensation', 'bonus', 'allowance', 'deduction',
    'employeecode', 'employeeid', 'employeeno', 'nationalid', 'idcard', 'passport', 'nssf',
    'taxid', 'tin', 'vattin', 'vatnumber', 'taxnumber',
    'amount', 'total', 'balance', 'price', 'cost', 'debit', 'credit', 'payment', 'tender',
    'email', 'phone', 'address', 'dob', 'birth',
  ].join('|'),
);

const normalise = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
export const isSensitiveKey = (key: string) => SENSITIVE_NAME.test(normalise(key));

/** Values that look like credentials even under an innocent key. */
const SECRET_VALUE = /^(bearer\s+\S+|basic\s+\S+|eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.|sk_[a-z]+_\S{8,}|re_[A-Za-z0-9]{16,})/i;

/** Deep copy with sensitive fields replaced. Depth- and size-limited. */
export function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof value === 'string') return SECRET_VALUE.test(value.trim()) ? REDACTED : scrubUrl(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrubValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isSensitiveKey(k) ? REDACTED : scrubValue(v, depth + 1);
    return out;
  }
  return value;
}

/** Redact sensitive query parameters in anything that looks like a URL or query string. */
export function scrubUrl(text: string): string {
  if (!text.includes('=')) return text;
  return text.replace(/([?&;])([^=&#\s]+)=([^&#\s]*)/g, (m, sep: string, key: string) => (isSensitiveKey(decodeSafe(key)) ? `${sep}${key}=${REDACTED}` : m));
}
const decodeSafe = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Headers that are useful and never sensitive; everything else is dropped. */
const SAFE_HEADERS = new Set(['content-type', 'content-length', 'accept', 'user-agent', 'x-request-id', 'cf-ray', 'referer', 'origin', 'sentry-trace', 'baggage']);

interface MonitoringEventLike {
  request?: { url?: string; query_string?: unknown; headers?: Record<string, string>; cookies?: unknown; data?: unknown; [k: string]: unknown };
  user?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: { data?: Record<string, unknown>; message?: string; [k: string]: unknown }[];
  exception?: { values?: { value?: string; [k: string]: unknown }[] };
  message?: string;
  [k: string]: unknown;
}

/**
 * Scrub a complete monitoring event in place-safe fashion (returns a new object):
 * request body and cookies removed, headers reduced to an allow-list, query strings redacted,
 * user reduced to an opaque id, extra/contexts/breadcrumb data deep-scrubbed, and secret-looking
 * substrings removed from exception messages.
 */
export function scrubMonitoringEvent<T extends MonitoringEventLike>(event: T): T {
  const e: MonitoringEventLike = { ...event };
  if (e.request) {
    const headers = Object.fromEntries(Object.entries(e.request.headers ?? {}).filter(([k]) => SAFE_HEADERS.has(k.toLowerCase())).map(([k, v]) => [k, scrubUrl(String(v))]));
    e.request = {
      ...e.request,
      url: e.request.url ? scrubUrl(e.request.url) : e.request.url,
      query_string: typeof e.request.query_string === 'string' ? scrubUrl(`?${e.request.query_string}`).slice(1) : e.request.query_string ? scrubValue(e.request.query_string) : undefined,
      headers,
      cookies: undefined,
      data: e.request.data === undefined ? undefined : REDACTED,
    };
  }
  if (e.user) e.user = e.user.id ? { id: String(e.user.id) } : undefined;
  if (e.extra) e.extra = scrubValue(e.extra) as Record<string, unknown>;
  if (e.contexts) e.contexts = scrubValue(e.contexts) as Record<string, unknown>;
  if (e.tags) e.tags = Object.fromEntries(Object.entries(e.tags).map(([k, v]) => [k, isSensitiveKey(k) ? REDACTED : v]));
  if (e.breadcrumbs) e.breadcrumbs = e.breadcrumbs.map(scrubBreadcrumb);
  if (e.exception?.values) e.exception = { ...e.exception, values: e.exception.values.map((v) => ({ ...v, value: v.value ? scrubText(v.value) : v.value })) };
  if (e.message) e.message = scrubText(e.message);
  return e as T;
}

export function scrubBreadcrumb<B extends { data?: Record<string, unknown>; message?: string }>(b: B): B {
  return { ...b, data: b.data ? (scrubValue(b.data) as Record<string, unknown>) : b.data, message: b.message ? scrubText(b.message) : b.message };
}

/** Remove credential-looking tokens and sensitive key=value pairs from free text. */
export function scrubText(text: string): string {
  return scrubUrl(text)
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`)
    .replace(/eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]*/g, REDACTED)
    .replace(/("?(password|token|secret|pin|cookie)"?\s*[:=]\s*)("[^"]*"|\S+)/gi, `$1${REDACTED}`);
}
