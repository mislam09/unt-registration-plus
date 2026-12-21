import { defineConfig } from '@playwright/test'

// Checks a deployed planner over the network. The configuration is separate so that the normal suites
// never send a request to a public server. scripts/check-production.sh runs it and explains the settings.
const address = process.env.PRODUCTION_URL
if (!address) throw new Error('Set PRODUCTION_URL to the address to check, such as https://HOST')
const url = new URL(address)
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  throw new Error('PRODUCTION_URL must use HTTPS or http://127.0.0.1')
if (url.href !== url.origin + '/')
  throw new Error('PRODUCTION_URL must be an origin, without a path or query')

export default defineConfig({
  testDir: './e2e',
  testMatch: 'production.spec.ts',
  outputDir: 'test-results/production',
  timeout: 60000,
  expect: { timeout: 10000 },
  // One request after another stays far below the limits each client address has.
  workers: 1,
  use: {
    baseURL: url.origin,
    // A rehearsal's own certificate authority. The HTTPS test still verifies its certificate.
    ignoreHTTPSErrors: !!process.env.PRODUCTION_CA,
    screenshot: 'only-on-failure',
  },
})
