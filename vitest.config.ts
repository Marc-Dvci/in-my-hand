import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/server/**/*.test.ts'],
    environment: 'node',
    testTimeout: 10_000,
    sequence: { shuffle: true },
    coverage: {
      provider: 'v8',
      include: ['src/core/**/*.ts', 'server/app.ts', 'server/reading.ts', 'scripts/build-sample-hands.ts'],
      exclude: ['src/core/index.ts', 'src/core/types.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 80 },
    },
  },
});
