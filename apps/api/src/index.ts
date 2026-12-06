import * as Sentry from '@sentry/cloudflare';
import { createApp } from './app';
import { sentryOptions } from './shared/monitoring';
import type { Env } from './config/env';
import { createDb } from '@bms/database';
import { runScheduledJobs } from './modules/scheduled';

const app = createApp();

/** Sentry wraps fetch and scheduled handlers (unhandled exceptions, traces). No DSN → disabled (local dev). */
export default Sentry.withSentry((env: Env) => sentryOptions(env), {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && env.ASSETS) return env.ASSETS.fetch(request);
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const url = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
    if (!url) return;
    const handle = createDb(url, { max: 2 });
    ctx.waitUntil(runScheduledJobs(handle.db).finally(() => handle.close()));
  },
} satisfies ExportedHandler<Env>);
