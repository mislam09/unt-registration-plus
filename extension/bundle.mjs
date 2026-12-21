import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import packageJson from '../package.json' with { type: 'json' }

/**
 * Puts the extension together in `out`, from its own scripts and the planner page that Vite built in
 * `web` for the same API address.
 */
export async function bundle(url, web, out) {
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'))
  manifest.version = packageJson.version
  // The API admits extension origins through CORS. Without a host permission the install prompt names
  // only myUNT, and a new API address does not disable installed copies until each student accepts it.
  delete manifest.host_permissions
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  // The website is built from the same folder, so the extension takes only what its pages use.
  for (const name of ['index.html', 'assets', 'mark.svg', 'THIRD-PARTY-NOTICES.txt'])
    await cp(web + '/' + name, out + '/' + name, { recursive: true })
  await cp('extension/icons', out + '/icons', { recursive: true })
  await cp('extension/popup.html', out + '/popup.html')
  await cp('shared/colors.css', out + '/colors.css')
  await writeFile(out + '/manifest.json', JSON.stringify(manifest, null, 2))
  await build({
    entryPoints: ['extension/src/background.ts', 'extension/src/content.tsx', 'extension/src/popup.tsx'],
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
}
