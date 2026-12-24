import { defineConfig } from 'vitest/config';

/**
 * Coverage target: shared pure logic (security helpers, contracts, HTTP client).
 * Route handlers and React screens are covered by integration/e2e tests separately.
 */
export default defineConfig({
  test: {
    include: [
      'packages/contracts/src/**/*.test.ts',
      'packages/api-client/src/**/*.test.ts',
      'packages/ui/src/**/*.test.ts',
      'apps/api/src/lib/**/*.test.ts',
      'apps/worker/src/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      include: [
        'packages/contracts/src/{constants,csv,permissions,pages,operations-summary}.ts',
        'packages/api-client/src/{url,index}.ts',
        'packages/ui/src/shell-gate.ts',
        'apps/api/src/lib/{export-scope,export-async-policy,inbound-list-view,billing-list-filters,errors,time}.ts',
        'apps/worker/src/config.ts',
        'apps/worker/src/jobs/export-warehouse-scope.ts',
      ],
      exclude: ['**/*.test.ts'],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 85,
        branches: 85,
      },
    },
  },
});