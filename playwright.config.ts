import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end journeys through the real UI → Vite → Worker (wrangler) → PostgreSQL.
 * Start the stack first (`pnpm db:start && pnpm dev`) or let Playwright start it.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5180', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: { command: 'pnpm dev', url: 'http://localhost:5180/api/v1/health', reuseExistingServer: true, timeout: 120_000 },
});
