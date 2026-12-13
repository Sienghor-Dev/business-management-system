import { createMiddleware } from 'hono/factory';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../config/env';

/**
 * Server-Timing for API responses (visible in the browser's Network tab → Timing).
 *
 *   Server-Timing: io;dur=115;desc="API I/O wait (excl. CPU)", session;dur=30;desc="Session I/O wait (incl. DB)",
 *                  tenant;dur=73;desc="Tenant I/O wait (incl. DB)", db-wait;dur=115;desc="DB wait (incl. pool/connect/network)"
 *
 * What the numbers can mean: Workers advance performance.now() only across I/O (a Spectre mitigation),
 * so the clock stands still during CPU work. Every duration below is therefore I/O wait time, never CPU
 * time and never full execution time. Worker CPU is not measurable in-request; read it from Cloudflare
 * (`wrangler tail` cpuTime/wallTime, Workers Observability), not from this header.
 *
 * - io       — API I/O wait: I/O wait between the first API middleware and the header being set (database,
 *              rate limiter, fetches). Excludes all CPU (session cookie crypto, validation, ORM mapping, JSON),
 *              Worker startup, Hono routing in front of the API, and closing the DB connection (after the
 *              response). On routes without I/O (e.g. /health) it is 0.
 * - session  — Session-stage I/O wait: resolving the sign-in cookie (Better Auth session lookup), incl. its queries.
 * - tenant   — Tenant-stage I/O wait: member, permissions and subscription (business routes, and /me/context and
 *              /me/preferences on the identity router), incl. its queries.
 * - db-wait  — Cumulative outstanding query wait: wall time with at least one query of this request outstanding
 *              (overlapping queries count once, so db-wait ≤ io). Absent when no query ran. It includes, where they
 *              apply: waiting for a pooled client connection, opening a connection, the Hyperdrive and network
 *              round trips (and a Neon wake-up), and PostgreSQL processing while the result is awaited. It does
 *              NOT isolate pure PostgreSQL execution time, and does not include the transaction lease or the
 *              BEGIN/COMMIT/SAVEPOINT statements postgres.js sends itself (see @bms/database query-timing).
 *
 * Stages overlap (session and tenant include their own DB wait); they are not meant to add up.
 *
 * Privacy: only fixed metric names, durations and fixed descriptions. No query count, SQL, parameters, ids
 * or user data. Authentication endpoints get no header at all (withoutServerTiming(), wired in app.ts):
 * there, how much database work a request did can reveal whether an account exists.
 *
 * One collector per request (created in serverTiming(), kept in the Hono context): nothing is shared
 * between requests, so concurrent requests cannot mix their numbers.
 */
const DESCRIPTIONS = {
  io: 'API I/O wait (excl. CPU)',
  session: 'Session I/O wait (incl. DB)',
  tenant: 'Tenant I/O wait (incl. DB)',
  'db-wait': 'DB wait (incl. pool/connect/network)',
} as const;

export type TimingStage = 'session' | 'tenant';

export class RequestTiming {
  private readonly started = now();
  private readonly stages: [TimingStage, number][] = [];
  private queries = 0;
  private inFlight = 0;
  private busySince = 0;
  private dbTotal = 0;
  private suppressed = false;

  /** Database hook (createDb onQuery): called when a query starts; the returned function when it settles. */
  readonly queryStarted = (): (() => void) => {
    this.queries++;
    if (this.inFlight++ === 0) this.busySince = now();
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      if (--this.inFlight === 0) this.dbTotal += now() - this.busySince;
    };
  };

  /** Number of queries this request started. Internal only: never sent in the header. */
  get queryCount() {
    return this.queries;
  }

  stage(name: TimingStage, ms: number) {
    this.stages.push([name, ms]);
  }

  /** Send no Server-Timing header for this request (authentication endpoints). */
  suppress() {
    this.suppressed = true;
  }

  get isSuppressed() {
    return this.suppressed;
  }

  /** The Server-Timing header value for the request so far. */
  header(): string {
    const end = now();
    const parts = [metric('io', end - this.started), ...this.stages.map(([name, d]) => metric(name, d))];
    if (this.queries > 0) parts.push(metric('db-wait', this.dbTotal + (this.inFlight > 0 ? end - this.busySince : 0)));
    return parts.join(', ');
  }
}

const now = () => performance.now();
const ms = (d: number) => (Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : 0).toString();
const metric = (name: keyof typeof DESCRIPTIONS, d: number) => `${name};dur=${ms(d)};desc="${DESCRIPTIONS[name]}"`;

/** First API middleware: one collector per request; the header is added to every response, errors included, unless suppressed. */
export const serverTiming = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const timing = new RequestTiming();
    c.set('timing', timing);
    await next();
    if (!timing.isSuppressed) c.header('Server-Timing', timing.header());
  });

/**
 * No Server-Timing header on this route (authentication endpoints). Register it right after
 * serverTiming() so error responses from later middleware (origin check, rate limit) are covered too.
 * Timing collection itself is unchanged; only the header is withheld.
 */
export const withoutServerTiming = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.get('timing')?.suppress();
    await next();
  });

/**
 * Time an existing middleware as a named stage: from entering it until it hands over to the next
 * handler (or throws). The middleware itself runs unchanged.
 */
export const timed = (name: TimingStage, middleware: MiddlewareHandler<AppEnv>) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const timing = c.get('timing') as RequestTiming | undefined;
    if (!timing) return middleware(c, next);
    const t0 = now();
    let recorded = false;
    const record = () => {
      if (recorded) return;
      recorded = true;
      timing.stage(name, now() - t0);
    };
    try {
      return await middleware(c, async () => {
        record();
        await next();
      });
    } finally {
      record();
    }
  });
