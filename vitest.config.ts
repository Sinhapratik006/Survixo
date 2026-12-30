import { defineConfig } from 'vitest/config';

/**
 * web: pure frontend helpers. server: unit tests, no database.
 * integration: runs against a throwaway PostgreSQL (see server/tests/integration/global-setup.ts).
 */
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'web', include: ['tests/unit/**/*.test.{ts,tsx}'], environment: 'node' } },
      { test: { name: 'server', include: ['server/tests/unit/**/*.test.ts'], environment: 'node', setupFiles: ['server/tests/setup-env.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['server/tests/integration/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['server/tests/setup-env.ts'],
          globalSetup: ['server/tests/integration/global-setup.ts'],
          // The files share one database.
          // One worker: the files share a database. (fileParallelism is ignored inside a project.)
          pool: 'forks',
          poolOptions: { forks: { singleFork: true } },
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
