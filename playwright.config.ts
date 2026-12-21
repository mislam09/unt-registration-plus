import { defineConfig } from '@playwright/test'

const port = process.env.PLANNER_TEST_PORT
const baseURL = 'http://127.0.0.1:' + (port || '5173')

export default defineConfig({
  testDir: './e2e',
  // It checks a deployed server and runs only with playwright.production.config.ts.
  testIgnore: 'production.spec.ts',
  timeout: 25000,
  workers: 2,
  use: {
    baseURL,
    viewport: { width: 1366, height: 844 },
    // Without the fades, the accessibility checks cannot measure a color halfway through one.
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
  webServer: port ? undefined : { command: 'npm run dev', url: baseURL, reuseExistingServer: true },
})
