// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { api } from '../../shared/api'
import { instructorsInShort, useSummaries } from './records'
import type { Course, CourseGrades } from '../../shared/model'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const release = { source: 'Test grades', url: 'https://example.com', convention: 'Test codes' }
const graded = (counts: Record<string, number>) => ({
  latest: '2025 Fall',
  semesters: 2,
  counts,
  sample: Object.values(counts).reduce((sum, n) => sum + n, 0),
})
const summary = (code: string, counts: Record<string, number>, more: Partial<CourseGrades> = {}) => ({
  ...release,
  ...graded(counts),
  code,
  instructorCount: 0,
  instructors: [],
  ...more,
})

test('asks once for the grades of all new courses of a list, and again after a failure', async () => {
  const known = [summary('CSCE 1030', { A: 6, B: 4 }), summary('MATH 1710', { C: 5 })]
  const asked = vi
    .spyOn(api, 'summaries')
    .mockRejectedValueOnce(new Error('No grades today.'))
    .mockImplementation(async (codes) => known.filter((course) => codes.includes(course.code)))
  let summaries!: ReturnType<typeof useSummaries>
  function Probe({ codes }: { codes: string[] }) {
    summaries = useSummaries(codes)
    return null
  }
  const root = createRoot(document.createElement('div'))
  // A request starts a moment after its list is shown.
  const settled = async (change: () => void) => {
    await act(async () => change())
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
  }
  const show = (...codes: string[]) => settled(() => root.render(<Probe codes={codes} />))
  await show('CSCE 1030', 'ART 1300')
  expect(summaries.error).toBe('No grades today.')
  expect(summaries.of('CSCE 1030')).toBeUndefined()
  await settled(() => summaries.retry())
  expect(summaries.error).toBeFalsy()
  expect(summaries.of('CSCE 1030')).toEqual(known[0])
  // A course without any is known to have none, so nothing asks for it again.
  expect(summaries.of('ART 1300')).toBeNull()
  await show('ART 1300', 'MATH 1710', 'CSCE 1030')
  expect(summaries.of('MATH 1710')).toEqual(known[1])
  await show()
  await show('CSCE 1030')
  expect(asked.mock.calls.map(([codes]) => codes)).toEqual([
    ['CSCE 1030', 'ART 1300'],
    ['CSCE 1030', 'ART 1300'],
    ['MATH 1710'],
  ])
  await act(async () => root.unmount())
})

test('names the instructors of a course whom its summary has grades of', () => {
  const taught = (...names: string[]) =>
    ({
      code: 'CSCE 1030',
      sections: names.map((name, i) => ({ instructors: [{ id: String(i), name }] })),
    }) as Pick<Course, 'code' | 'sections'>
  const instructors = [
    { name: 'Avery Reed', ...graded({ B: 10 }) },
    { name: 'Morgan Lane', ...graded({ A: 10 }) },
    { name: 'Kai Lee Nguyen', ...graded({ A: 5, B: 5 }) },
    { name: 'Robin Vale', ...graded({ P: 10 }) },
  ]
  const course = taught('avery  reed', 'Sam Ortiz', 'Kai Nguyen', 'Robin Vale')
  const shown = (instructorCount: number) =>
    instructorsInShort(course, summary('CSCE 1030', { A: 1 }, { instructors, instructorCount })).map(
      ({ name, here }) => [name, here && here.gpa],
    )
  // Names match as everywhere else, and those without an average come after the others.
  const known = [
    ['Kai Nguyen', 3.5],
    ['avery  reed', 3],
    ['Robin Vale', null],
  ]
  // Someone whom the summary leaves out has no grades only when it names everyone who taught it.
  expect(shown(5)).toEqual(known)
  expect(shown(4)).toEqual([...known, ['Sam Ortiz', null]])
  // Nobody has grades in a course without any.
  expect(instructorsInShort(course, null).map((i) => i.name)).toEqual([
    'avery  reed',
    'Kai Nguyen',
    'Robin Vale',
    'Sam Ortiz',
  ])
})
