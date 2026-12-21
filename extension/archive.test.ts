import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { localAddresses, readFiles, zip } from './archive.mjs'

const directory = mkdtempSync(join(tmpdir(), 'archive-test-'))
afterAll(() => rmSync(directory, { recursive: true }))
const file = (name: string, text: string) => ({ name, data: Buffer.from(text) })

it('reads a directory in one order with forward slashes', async () => {
  const source = join(directory, 'source')
  mkdirSync(join(source, 'icons'), { recursive: true })
  for (const name of ['popup.js', 'icons/16.png', 'manifest.json', 'Z.txt'])
    writeFileSync(join(source, name), name)
  expect(await readFiles(source)).toEqual(
    ['Z.txt', 'icons/16.png', 'manifest.json', 'popup.js'].map((name) => file(name, name)),
  )
})

it('writes a zip that other tools read, with nothing in it but names and contents', () => {
  const files = [file('manifest.json', '{}'), file('icons/16.png', '\0\x89PNG'), file('empty.txt', '')]
  const path = join(directory, 'files.zip')
  const archive = zip(files)
  writeFileSync(path, archive)
  execFileSync('unzip', ['-tq', path])
  expect(execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')).toEqual(
    files.map((f) => f.name),
  )
  for (const { name, data } of files) expect(execFileSync('unzip', ['-p', path, name])).toEqual(data)
  expect(zip(files)).toEqual(archive)
})

it('names each file that still holds an address of the building machine', () => {
  const files = [
    file('a.js', 'fetch("http://127.0.0.1:8080/api/v1")'),
    file('b.js', '"https://LocalHost/"'),
    file('c.js', 'x="http://[::1]:80"'),
    file('d.js', '"http://0.0.0.0"'),
    file('e.js', '"https://planner.example.com/api/v1",10.0,"1.0.0"'),
  ]
  expect(localAddresses(files)).toEqual(['a.js', 'b.js', 'c.js', 'd.js'])
})
