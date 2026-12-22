import { afterEach, expect, it, vi } from 'vitest'
import { keepTitles, keptTitle, readable } from './titles'

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['CALCULUS I', 'Calculus I'],
  ['ACCOUNT PRIN II', 'Account Prin II'],
  ['HUMAN ANAT&PHYS I LAB', 'Human Anat&Phys I Lab'],
  ['INTRO TO COMM', 'Intro to Comm'],
  ['PRIN OF REAL EST', 'Prin of Real Est'],
  ['FND: SYS & TRANS', 'Fnd: Sys & Trans'],
  ['ESSEN. OF ORG. BEHAV.', 'Essen. of Org. Behav.'],
  ['ART APPREC NON-MAJORS', 'Art Apprec Non-Majors'],
  ['MANAGING A CAREER', 'Managing a Career'],
  ['TUTORIAL OPTION A', 'Tutorial Option A'],
  ['THE 1960S: A 21ST CENTURY VIEW', 'The 1960s: A 21st Century View'],
  ["WOMEN'S HEALTH", "Women's Health"],
  // One or two letters stand for something that nothing here can tell.
  ['U S FM 1865', 'U S FM 1865'],
  ['US AND TEXAS GOVT', 'US and Texas Govt'],
  ['U.S.CRIME/JUSTICE', 'U.S.Crime/Justice'],
  ['DISCOVERING CS', 'Discovering CS'],
  ['DEV MATH TUTORIALS C', 'Dev Math Tutorials C'],
  // Everything else is as somebody wrote it.
  ['US Political Behavior and Policy', 'US Political Behavior and Policy'],
  ['Art Appreciation for non-art majors', 'Art Appreciation for non-art majors'],
])('writes %s as %s', (title, expected) => {
  expect(readable(title)).toBe(expected)
  expect(readable(expected)).toBe(expected)
})

it('keeps titles by course, and works on when Chrome refuses them', async () => {
  const data: Record<string, unknown> = {}
  const set = vi.fn(async (values: object) => void Object.assign(data, values))
  const get = async (key: string) => (key in data ? { [key]: data[key] } : {})
  vi.stubGlobal('chrome', { storage: { session: { get, set } } })
  await keepTitles()
  await keepTitles({})
  expect(set).not.toHaveBeenCalled()
  expect(await keptTitle('HIST 2620')).toBeUndefined()
  const title = 'United States History Since 1865'
  await keepTitles({ 'HIST 2620': title, 'MATH 1710': 'Calculus I' })
  set.mockRejectedValueOnce(new Error('Quota exceeded'))
  await keepTitles({ 'HIST 2620': 'Another' })
  expect(await keptTitle('HIST 2620')).toBe(title)
  expect(await keptTitle('MATH 1710')).toBe('Calculus I')
  expect(await keptTitle('MATH 1720')).toBeUndefined()
})
