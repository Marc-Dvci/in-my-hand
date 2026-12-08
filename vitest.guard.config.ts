import { defineConfig } from 'vitest/config';

// The guard suite runs against a real Amplify backend (the local stack or a preview branch),
// through its Data API, as real signed-in users. It needs AMPLIFY_BACKEND_URL and
// AMPLIFY_BACKEND_PUBLISHABLE_KEY.
export default defineConfig({
  test: {
    include: ['tests/guard/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
