import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/**/*.test.ts',
      'packages/**/src/**/*.test.ts',
      'apps/coordinator/src/**/*.test.ts',
      'apps/venue-site/src/**/*.test.ts',
      'apps/api/src/**/*.test.ts',
    ],
  },
});

