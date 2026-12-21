import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import packageJson from '../package.json' with { type: 'json' }
import { apiBase } from './api-base.mjs'

const out = 'dist/extension'
const url = apiBase(process.env.VITE_API_BASE || undefined)
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'))
manifest.version = packageJson.version
manifest.host_permissions = [url.origin + '/*']
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await cp('extension/icons', out + '/icons', { recursive: true })
await cp('dist/web', out, { recursive: true })
await cp('extension/popup.html', out + '/popup.html')
await cp('extension/welcome.html', out + '/welcome.html')
await cp('extension/pages.css', out + '/pages.css')
await cp('shared/colors.css', out + '/colors.css')
await writeFile(out + '/manifest.json', JSON.stringify(manifest, null, 2))
await build({
  entryPoints: [
    'extension/src/background.ts',
    'extension/src/content.tsx',
    'extension/src/popup.tsx',
    'extension/src/welcome.tsx',
  ],
  outdir: out,
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome120',
  jsx: 'automatic',
  // The panel on myUNT puts its stylesheet in a shadow root, so the bundle holds it as text.
  loader: { '.css': 'text' },
  define: {
    __VERSION__: JSON.stringify(packageJson.version),
    'import.meta.env.VITE_API_BASE': JSON.stringify(url.href),
    'process.env.NODE_ENV': '"production"',
  },
})
