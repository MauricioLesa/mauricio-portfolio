import { defineConfig } from 'vitest/config';

// The CDK assertion tests and the shared Lambda packaging helpers (tools/); the site and the API run
// their own tests from apps/web and apps/api.
export default defineConfig({
  test: {
    environment: 'node',
    // As in apps/web: values loaded in the shell (deploy.local.ps1) never leak into the tests.
    env: { CHAT_PROVIDER: 'fake', AWS_MODE: 'fake' },
    include: ['infra/test/**/*.test.ts', 'tools/**/test/**/*.test.ts'],
  },
});
