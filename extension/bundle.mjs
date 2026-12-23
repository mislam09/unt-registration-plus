import { build } from 'esbuild'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import packageJson from '../package.json' with { type: 'json' }

/**
 * Puts the extension together in `out`, from its own scripts and the planner page that Vite built in
 * `web` for the same API address.
 */
export async function bundle(url, web, out) {
  // The manifest asks for no host, because the API admits extension origins through CORS. The install
  // prompt then names only myUNT, and a new API address does not disable installed copies until each
  // student accepts it.
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'))
  manifest.version = packageJson.version
  // Chrome keeps running the old worker of an unpacked copy whose files were replaced while it was
  // closed, unless the new one has another name.
  const worker = 'background-' + packageJson.version
  manifest.background.service_worker = worker + '.js'
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  // These are the files the extension's pages use. Anything added for the website alone stays out.
  for (const name of ['index.html', 'assets', 'mark.svg', 'THIRD-PARTY-NOTICES.txt'])
    await cp(web + '/' + name, out + '/' + name, { recursive: true })
  // The address, the preview and the icon for a phone are of the website's page alone.
  const planner = await readFile(web + '/index.html', 'utf8')
  const ofWebsite = /\s*<(?:link|meta)\b[^>]*(?:\{\{site\}\}|"og:|"twitter:|apple-touch-icon)[^>]*>/g
  await writeFile(out + '/index.html', planner.replace(ofWebsite, ''))
  // Each page beside the manifest has a script of its name in src. The pattern and the manifest's own
  // list of icons leave out what Finder and editors put there, which Git may not show.
  const pages = (await readdir('extension')).filter((name) => /^[\w-]+\.(html|css)$/.test(name))
  const scripts = pages
    .filter((name) => name.endsWith('.html'))
    .map((name) => name.slice(0, -5) + '.tsx')
  const icons = [manifest.icons, manifest.action.default_icon].flatMap(Object.values)
  for (const name of new Set([...icons, ...pages])) await cp('extension/' + name, out + '/' + name)
  await cp('shared/colors.css', out + '/colors.css')
  // The pages use the planner's own font file, whose name Vite ends with a hash of its contents.
  const font = (await readdir(out + '/assets')).find((name) => name.endsWith('.woff2'))
  const styles = await readFile('extension/pages.css', 'utf8')
  await writeFile(out + '/pages.css', styles.replace('assets/inter.woff2', 'assets/' + font))
  await writeFile(out + '/manifest.json', JSON.stringify(manifest, null, 2))
  await build({
    entryPoints: [
      { in: 'extension/src/background.ts', out: worker },
      ...['content.tsx', ...scripts].map((name) => ({
        in: 'extension/src/' + name,
        out: name.replace(/\.\w+$/, ''),
      })),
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
}
