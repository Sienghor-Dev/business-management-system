import { createMiddleware } from 'hono/factory';
import { createDb, type Database } from '@bms/database';
import { ForbiddenError, UnauthenticatedError, AppError } from '@bms/shared';
import type { AppEnv } from '../config/env';
import { createAuth } from '../modules/identity/infrastructure/auth';
import type { RequestMeta } from '../shared/context';
import { R2Storage, type FileStorage } from '../shared/storage';
import { UserAccountRepository } from '../modules/identity/infrastructure/user-account-repository';
import { emailSenderFromEnv, type EmailSender } from '../shared/email';
import { telegramHttp, type TelegramApi } from '../shared/telegram';

export interface AppDependencies {
  /** Inject a database (tests). Otherwise one is created per request from Hyperdrive / DATABASE_URL. */
  db?: Database;
  /** Inject file storage (tests). Otherwise the R2 binding FILES is used when present. */
  storage?: FileStorage;
  /** Inject an email sender (tests). Otherwise configured from env. */
  email?: EmailSender;
  /** Inject the Telegram Bot API (tests). Otherwise api.telegram.org. */
  telegram?: TelegramApi;
}

export const requestId = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const id = c.req.header('cf-ray') ?? crypto.randomUUID();
    c.set('requestId', id);
    await next();
    c.header('X-Request-Id', id);
  });

/** Security headers for API responses. */
export const securityHeaders = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Cache-Control', 'no-store');
  });

export const database = (deps: AppDependencies) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set('storage', deps.storage ?? (c.env.FILES ? new R2Storage(c.env.FILES) : null));
    c.set('email', deps.email ?? emailSenderFromEnv(c.env));
    c.set('telegram', deps.telegram ?? telegramHttp);
    if (deps.db) {
      c.set('db', deps.db);
      return next();
    }
    const url = c.env.HYPERDRIVE?.connectionString ?? c.env.DATABASE_URL;
    if (!url) throw new Error('No database configured (HYPERDRIVE binding or DATABASE_URL)');
    // Server-Timing: the request's own collector times this request's queries (observation only).
    const handle = createDb(url, { onQuery: c.get('timing')?.queryStarted });
    c.set('db', handle.db);
    try {
      await next();
    } finally {
      try {
        c.executionCtx.waitUntil(handle.close());
      } catch {
        await handle.close();
      }
    }
  });

/** Resolve the Better Auth session (cookie) for every API request. */
export const session = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const auth = createAuth(c.get('db'), c.env, c.get('email'));
    c.set('auth', auth);
    const result = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set('user', result ? { id: result.user.id, email: result.user.email, name: result.user.name } : null);
    c.set('sessionId', result?.session.id ?? null);
    c.set('platformRole', null);
    await next();
  });

export const requireUser = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!c.get('user')) throw new UnauthenticatedError();
    await next();
  });

/**
 * CSRF protection for cookie-authenticated requests: state-changing requests
 * coming from a browser must originate from the app's own origin.
 */
export const originCheck = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const allowed = new URL(c.env.APP_URL).origin;
      const origin = c.req.header('origin');
      const site = c.req.header('sec-fetch-site');
      if ((origin && origin !== allowed) || site === 'cross-site') {
        throw new ForbiddenError('Cross-origin request rejected');
      }
    }
    await next();
  });

export const rateLimit = (kind: 'auth' | 'api') =>
  createMiddleware<AppEnv>(async (c, next) => {
    const limiter = kind === 'auth' ? c.env.AUTH_RATE_LIMITER : c.env.API_RATE_LIMITER;
    if (limiter) {
      const key = kind === 'auth' ? (c.req.header('cf-connecting-ip') ?? 'unknown') : (c.get('user')?.id ?? c.req.header('cf-connecting-ip') ?? 'anon');
      const { success } = await limiter.limit({ key: `${kind}:${key}` });
      if (!success) throw new AppError('RATE_LIMITED', 'Too many requests. Please slow down and try again shortly.', 429);
    }
    await next();
  });

export const requirePlatformAdmin = (roles: ('super_admin' | 'support')[] = ['super_admin', 'support']) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) throw new UnauthenticatedError();
    const role = await new UserAccountRepository(c.get('db'), user.id).platformRole();
    if (!role || !roles.includes(role)) throw new ForbiddenError('Platform administrator access required');
    c.set('platformRole', role);
    await next();
  });

export function requestMeta(c: { get: (k: 'requestId') => string; req: { header: (n: string) => string | undefined } }): RequestMeta {
  return {
    requestId: c.get('requestId'),
    ipAddress: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent')?.slice(0, 300) ?? null,
  };
}
