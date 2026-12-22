// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { api } from '../../shared/api'
import { useCourseTotals } from './records'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const release = { source: 'Test grades', url: 'https://example.com', convention: 'Test codes' }
const summary = (code: string, counts: Record<string, number>) => ({
  ...release,
  code,
  latest: '2025 Fall',
  semesters: 2,
  instructorCount: 0,
  instructors: [],
  counts,
  sample: Object.values(counts).reduce((sum, n) => sum + n, 0),
})

test('asks once for the grades of all new courses of a list, and again after a failure', async () => {
  const known = [summary('CSCE 1030', { A: 6, B: 4 }), summary('MATH 1710', { C: 5 })]
  const asked = vi
    .spyOn(api, 'summaries')
    .mockRejectedValueOnce(new Error('No grades today.'))
    .mockImplementation(async (codes) => known.filter((course) => codes.includes(course.code)))
  let totals!: ReturnType<typeof useCourseTotals>
  function Probe({ codes }: { codes: string[] }) {
    totals = useCourseTotals(codes)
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
  expect(totals.error).toBe('No grades today.')
  expect(totals.of('CSCE 1030')).toBeUndefined()
  await settled(() => totals.retry())
  expect(totals.error).toBeFalsy()
  expect(totals.of('CSCE 1030')).toMatchObject({ gpa: 3.6, students: 10 })
  // A course without any is known to have none, so nothing asks for it again.
  expect(totals.of('ART 1300')).toBeNull()
  await show('ART 1300', 'MATH 1710', 'CSCE 1030')
  expect(totals.of('MATH 1710')).toMatchObject({ gpa: 2, students: 5 })
  await show()
  await show('CSCE 1030')
  expect(asked.mock.calls.map(([codes]) => codes)).toEqual([
    ['CSCE 1030', 'ART 1300'],
    ['CSCE 1030', 'ART 1300'],
    ['MATH 1710'],
  ])
  await act(async () => root.unmount())
})
