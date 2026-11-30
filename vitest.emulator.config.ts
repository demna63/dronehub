import { defineConfig } from 'vitest/config';

/**
 * Tests that need the Firestore emulator: security rules and the Cloud
 * Functions handlers that own server-side counters.
 *
 * Run through `npm run test:emulator`, which starts the emulator under the
 * `demo-dronehub` project id — a `demo-` project can never reach production.
 * Kept out of the default `npm test` so day-to-day runs need no Java.
 *
 * Files run one at a time: they share one emulator and clear it between tests.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/emulator/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
