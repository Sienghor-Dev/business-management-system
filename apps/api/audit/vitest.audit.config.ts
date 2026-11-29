// Independent audit reproductions. NOT part of `pnpm test` (the default config only includes src/** and test/**).
// Run: pnpm --filter @bms/api exec vitest run -c audit/vitest.audit.config.ts
// Each test asserts the EXPECTED (correct) behaviour, so a failing test = a confirmed defect.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['audit/**/*.audit.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    pool: 'forks',
  },
});
