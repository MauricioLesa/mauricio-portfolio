import { defineConfig } from 'vitest/config';

// The CDK assertion tests; the site's unit tests run from apps/web (`npm test` runs both).
export default defineConfig({
  test: {
    environment: 'node',
    // As in apps/web: values loaded in the shell (deploy.local.ps1) never leak into the tests.
    env: { CHAT_PROVIDER: 'fake', AWS_MODE: 'fake' },
    include: ['infra/test/**/*.test.ts'],
  },
});
