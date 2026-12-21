import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import packageJson from './package.json' with { type: 'json' }

const apiPort = process.env.API_PORT || '8080'
if (!/^\d{1,5}$/.test(apiPort) || +apiPort < 1 || +apiPort > 65535)
  throw new Error('API_PORT must be a port number from 1 to 65535')

export default defineConfig({
  root: 'frontend',
  base: './',
  plugins: [react()],
  define: { __VERSION__: JSON.stringify(packageJson.version) },
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    // `npm run dev -- --port N` picks another port. A taken port fails instead of moving to the
    // next free one, because Playwright connects to the port it was given.
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:' + apiPort },
  },
  test: { root: '.', include: ['{frontend,extension,shared}/**/*.test.{ts,tsx}'] },
})
