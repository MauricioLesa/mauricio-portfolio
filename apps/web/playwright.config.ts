import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL_OVERRIDE, SEEDED_PORT } from './tests/e2e/helpers/servers';

// When PLAYWRIGHT_BASE_URL is set (BASE_URL_OVERRIDE), run against that site and start no server.

// public/cv.pdf is a build output (T127). Without it "Download CV" answers 404, so say so up front
// instead of failing deep in the CV tests.
if (!BASE_URL_OVERRIDE && !existsSync(path.join(__dirname, 'public', 'cv.pdf'))) {
  throw new Error('public/cv.pdf is missing: run `npm run cv:pdf` before the e2e tests (they build the app).');
}

// Next.js's default port; src/server/site-url.ts (LOCAL_SITE_URL) assumes it for absolute URLs in fake mode.
const port = 3000;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: BASE_URL_OVERRIDE ?? `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
    { name: 'mobile-pixel-7', use: { ...devices['Pixel 7'] } },
  ],
  webServer: BASE_URL_OVERRIDE
    ? undefined
    : [
        {
          command: 'npm run build && npm start',
          url: `http://localhost:${port}`,
          // Fake mode end to end: in-memory stores and the scripted model, so e2e never calls AWS or a paid model.
          env: { AWS_MODE: 'fake', CHAT_PROVIDER: 'fake' },
          reuseExistingServer: !process.env.CI,
          timeout: 240_000,
        },
        // The sample eval runs for evals.smoke.spec.ts (tests/e2e/helpers/servers.ts). Playwright
        // starts web servers in order, so this one starts after the build above exists.
        {
          command: `npm start -- -p ${SEEDED_PORT}`,
          url: `http://localhost:${SEEDED_PORT}`,
          env: { AWS_MODE: 'fake', CHAT_PROVIDER: 'fake', SEED_EVALS: '1' },
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      ],
});
