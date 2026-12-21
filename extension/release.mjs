// Builds the package for the Chrome Web Store, with `VITE_API_BASE=https://HOST/api/v1 npm run release`.
// It writes the zip and the folder it was made from to dist, or to the directory given as an argument.
import { createHash } from 'node:crypto'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import packageJson from '../package.json' with { type: 'json' }
import { publicApiBase } from './api-base.mjs'
import { localAddresses, readFiles, zip } from './archive.mjs'
import { bundle } from './bundle.mjs'

const url = publicApiBase(process.env.VITE_API_BASE)
const out = join(process.argv[2] ?? 'dist', 'unt-registration-plus-' + packageJson.version)
await rm(out + '.zip', { force: true })

// Vite keeps a value already in the environment, and any other one selects React's development build.
process.env.NODE_ENV = 'production'
const web = await mkdtemp(join(tmpdir(), 'planner-page-'))
try {
  await build({ configFile: 'vite.config.ts', logLevel: 'warn', build: { outDir: web } })
  await bundle(url, web, out)
} finally {
  await rm(web, { recursive: true })
}
await cp('LICENSE', out + '/LICENSE.txt')

const files = await readFiles(out)
const local = localAddresses(files)
if (local.length) throw new Error('An address of this machine is left in ' + local.join(', '))
const archive = zip(files)
await writeFile(out + '.zip', archive)
console.log(`${out}.zip calls ${url.href}
${files.length} files, ${archive.length} bytes, SHA-256 ${createHash('sha256').update(archive).digest('hex')}`)
