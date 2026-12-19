// @vitest-environment jsdom
import { expect, it, vi, afterEach } from 'vitest'
import { collections, filterLocal, preview } from './public'
import { initial } from '../frontend/src/state'
import { readCourse } from '../extension/src/parser'
import grid from '../extension/fixtures/class-options.html?raw'

afterEach(() => vi.unstubAllGlobals())

it('sends only ordinal references, meeting constraints and preferences', async () => {
  document.body.innerHTML = grid
  const capture = readCourse(document)!
  const term = collections([capture]).get('public-2027-Spring')!.term
  const prefs = initial(term).prefs
  prefs.pinned = ['90004']
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      reasons: ['C0 has no eligible section'],
      plans: [{ classes: { C0: ['4', '5'] } }],
      truncated: false,
    }),
  )
  vi.stubGlobal('fetch', fetch)
  const result = await preview([capture.course], prefs, new AbortController().signal)
  const body = fetch.mock.calls[0][1].body
  expect(body).not.toMatch(/CSCE|Instructor Sample|90004|Discovery Park|NTDP|2027|Computer Science/i)
  expect(JSON.parse(body).preferences.pinned).toEqual(['4'])
  expect(result.plans[0].classes).toEqual({ 'CSCE 1030': ['90004', '90005'] })
  expect(result.reasons[0]).toContain('CSCE 1030')
})
it('filters only locally captured sections', () => {
  document.body.innerHTML = grid
  const capture = readCourse(document)!
  expect(filterLocal([capture.course], { day: '1', q: 'CSCE' }, 0).items[0].matches).toEqual([
    '90002',
    '90003',
  ])
})
