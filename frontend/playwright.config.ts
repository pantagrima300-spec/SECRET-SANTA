import { defineConfig } from '@playwright/test';

const API = 'http://localhost:4300';
const WEB = 'http://localhost:3300';

/**
 * End-to-end tests: real production build of the UI, talking over HTTP to the local dev API
 * (in-memory DynamoDB emulator). Uses the installed Microsoft Edge, so no browser download is needed.
 * This is NOT AWS.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: WEB,
    channel: 'msedge',
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run dev:api',
      cwd: '../backend',
      port: 4300,
      reuseExistingServer: false,
      env: { PORT: '4300', ALLOWED_ORIGIN: WEB },
      timeout: 60_000,
    },
    {
      command: 'npx next build && npx next start -p 3300',
      url: WEB,
      reuseExistingServer: false,
      env: { NEXT_PUBLIC_API_URL: API, NEXT_PUBLIC_API_KIND: 'emulator' },
      timeout: 240_000,
    },
  ],
});
