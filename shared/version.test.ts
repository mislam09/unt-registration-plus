import { expect, it } from 'vitest'
import packageJson from '../package.json'
import { olderThan, version, versionPattern } from './version'

it('takes the release from package.json in a form Chrome accepts', () => {
  expect(version).toBe(packageJson.version)
  expect(version).toMatch(versionPattern)
})

it('compares versions by number, part by part', () => {
  for (const [a, b] of [
    ['1.0.0', '1.0.1'],
    ['1.9.0', '1.10.0'],
    ['1.2.3', '2.0.0'],
    ['1', '1.0.0.1'],
  ]) {
    expect(olderThan(a, b), a + ' and ' + b).toBe(true)
    expect(olderThan(b, a), b + ' and ' + a).toBe(false)
  }
  expect(olderThan('1.0', '1.0.0')).toBe(false)
  expect(olderThan('1.0.0', '1.0.0')).toBe(false)
})
