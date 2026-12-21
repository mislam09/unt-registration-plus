import { expect, it } from 'vitest'
import { codeMeaning, listedCodes } from './grades'

it('explains codes outside the grading list only where UNT defines them', () => {
  expect(codeMeaning('WA')).toBe('administrative withdrawal')
  expect(codeMeaning('AU')).toBe('audit')
  for (const code of ['WB', '***']) expect(codeMeaning(code)).toBe('not defined in the release')
  expect(['WA', 'WB', 'AU', '***'].filter((code) => listedCodes.has(code))).toEqual([])
  expect(['A', 'W', 'WF', 'I', 'Z'].every((code) => listedCodes.has(code))).toBe(true)
})
