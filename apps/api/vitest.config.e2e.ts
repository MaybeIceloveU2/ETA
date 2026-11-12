import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // Tests in a file share one app instance and one vehicle; run them in order
    sequence: { concurrent: false },
  },
});
