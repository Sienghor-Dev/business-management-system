/** Structured JSON logging (Workers Logs / Logpush friendly). Never log secrets or credentials. */
type Level = 'debug' | 'info' | 'warn' | 'error';
const REDACT = /pass(word)?|secret|token|authorization|cookie/i;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, REDACT.test(k) ? '[redacted]' : scrub(v, depth + 1)]));
}

function log(level: Level, event: string, data: Record<string, unknown> = {}) {
  if (globalThis.process?.env?.VITEST && level !== 'error') return;
  const line = JSON.stringify({ level, event, time: new Date().toISOString(), ...(scrub(data) as object) });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (e: string, d?: Record<string, unknown>) => log('debug', e, d),
  info: (e: string, d?: Record<string, unknown>) => log('info', e, d),
  warn: (e: string, d?: Record<string, unknown>) => log('warn', e, d),
  error: (e: string, d?: Record<string, unknown>) => log('error', e, d),
};
