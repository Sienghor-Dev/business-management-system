import type { Database } from '@bms/database';
import type { AuthInstance } from '../modules/identity/infrastructure/auth';
import type { TenantContext } from '../shared/context';
import type { FileStorage } from '../shared/storage';
import type { EmailSender } from '../shared/email';
import type { TelegramApi } from '../shared/telegram';
import type { RequestTiming } from '../shared/server-timing';

/** Cloudflare bindings and secrets (see wrangler.jsonc and .dev.vars). */
export interface Env {
  ENVIRONMENT: 'development' | 'staging' | 'production' | 'test';
  /** Public origin of the app, e.g. https://app.example.com */
  APP_URL: string;
  BETTER_AUTH_SECRET: string;
  /** Hyperdrive binding in deployed environments. */
  HYPERDRIVE?: { connectionString: string };
  /** Direct connection string (local development / tests without Hyperdrive). */
  DATABASE_URL?: string;
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
  /** Cloudflare Workers rate limiting binding. */
  AUTH_RATE_LIMITER?: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
  API_RATE_LIMITER?: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
  FILES?: R2Bucket;
  /** Transactional email (optional). Without it, staff onboarding uses temporary passwords. */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  /** "Continue with Google" (optional): an OAuth client from Google Cloud. Without both, the button is hidden. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Sentry DSN (secret). Absent locally → monitoring disabled; required in staging/production (Phase 8). */
  SENTRY_DSN?: string;
  /** Release identifier (git SHA), set at deploy time with `--var SENTRY_RELEASE:<sha>`. */
  SENTRY_RELEASE?: string;
  SENTRY_TRACES_SAMPLE_RATE?: string;
  /** Cloudflare version metadata binding (fallback release id). */
  CF_VERSION_METADATA?: { id: string; tag?: string };
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export interface AppVariables {
  requestId: string;
  db: Database;
  auth: AuthInstance;
  user: SessionUser | null;
  sessionId: string | null;
  tenant: TenantContext;
  platformRole: 'super_admin' | 'support' | null;
  storage: FileStorage | null;
  email: EmailSender;
  telegram: TelegramApi;
  /** Per-request Server-Timing collector (absent when serverTiming() did not run, e.g. middleware unit tests). */
  timing: RequestTiming | undefined;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
