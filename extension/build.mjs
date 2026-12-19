import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'

const out = 'dist/extension'
const url = new URL(process.env.VITE_API_BASE || 'http://127.0.0.1:8080/api/v1')
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
  throw new Error('Use HTTPS or a loopback API')
}
if (url.username || url.password || url.search || url.hash || url.pathname !== '/api/v1')
  throw new Error('Invalid API base')
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'))
manifest.host_permissions = [url.protocol + '//' + url.hostname + '/*']
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await cp('extension/icons', out + '/icons', { recursive: true })
await cp('dist/web', out, { recursive: true })
await cp('extension/popup.html', out + '/popup.html')
await writeFile(out + '/manifest.json', JSON.stringify(manifest, null, 2))
await build({
  entryPoints: ['extension/src/background.ts', 'extension/src/content.tsx', 'extension/src/popup.tsx'],
  outdir: out,
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome120',
  jsx: 'automatic',
  define: {
    'import.meta.env.VITE_API_BASE': JSON.stringify(url.href),
    'process.env.NODE_ENV': '"production"',
  },
})
