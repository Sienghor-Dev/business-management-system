import { createApp } from './app';
import type { Env } from './config/env';
import { createDb } from '@bms/database';
import { runScheduledJobs } from './modules/scheduled';

const app = createApp();

export default {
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
} satisfies ExportedHandler<Env>;
