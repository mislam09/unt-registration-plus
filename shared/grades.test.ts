import { expect, it } from 'vitest'
import { codeMeaning, coverageNote, listedCodes, newestFirst } from './grades'
import type { Coverage, Exclusion } from './model'

// Synthetic coverage of one course in one release.
const entry = (period: string, shown: number, excluded: Exclusion[]): Coverage => ({
  period,
  source: 'Synthetic release',
  url: 'https://example.org/',
  convention: 'Synthetic codes',
  shown,
  excluded,
})

it('explains codes outside the grading list only where UNT defines them', () => {
  expect(codeMeaning('WA')).toBe('administrative withdrawal')
  expect(codeMeaning('AU')).toBe('audit')
  for (const code of ['WB', '***']) expect(codeMeaning(code)).toBe('not defined in the release')
  expect(['WA', 'WB', 'AU', '***'].filter((code) => listedCodes.has(code))).toEqual([])
  expect(['A', 'W', 'WF', 'I', 'Z'].every((code) => listedCodes.has(code))).toBe(true)
})

it('states how many graded sections and students one reason leaves out', () => {
  expect(
    coverageNote([
      entry('2025 Fall', 12, [{ reason: 'enrollment_mismatch', sections: 2, students: 1310 }]),
    ]),
  ).toEqual({
    text: '2 of 14 sections (1,310 students) not shown: grade totals that do not match enrollment.',
    items: [],
    ungraded: '',
    left: 2,
    graded: 14,
  })
})

it('lists several reasons and gives enrollment only where every entry reports it', () => {
  // The API withholds enrollment for every reason in a semester with a section under five.
  const note = coverageNote([
    entry('2018 Fall', 10, [
      { reason: 'no_grades', sections: 3, students: null },
      { reason: 'small_group', sections: 1, students: null },
      { reason: 'enrollment_mismatch', sections: 1, students: null },
    ]),
    entry('2018 Spring', 8, [
      { reason: 'enrollment_mismatch', sections: 2, students: 65 },
      { reason: 'missing_instructor', sections: 1, students: 22 },
    ]),
    entry('2017 Fall', 4, [{ reason: 'missing_instructor', sections: 2, students: 30 }]),
  ])
  expect(note).toEqual({
    text: '7 of 29 sections not shown:',
    items: [
      '1 section: fewer than five students, hidden for privacy',
      '3 sections (52 students): no instructor named',
      '3 sections: grade totals that do not match enrollment',
    ],
    ungraded: '3 more sections list no grades.',
    left: 7,
    graded: 29,
  })
})

it('says when every section with grades is shown, or when none lists grades', () => {
  expect(coverageNote([entry('2025 Fall', 14, [])])?.text).toBe('All 14 sections with grades are shown.')
  expect(coverageNote([entry('2025 Fall', 1, [])])?.text).toBe('The one section with grades is shown.')
  expect(
    coverageNote([entry('2025 Fall', 1, [{ reason: 'no_grades', sections: 1, students: null }])])
      ?.ungraded,
  ).toBe('1 more section lists no grades.')
  expect(
    coverageNote([entry('2025 Fall', 0, [{ reason: 'no_grades', sections: 4, students: null }])]),
  ).toEqual({ text: '', items: [], ungraded: '4 sections list no grades.', left: 0, graded: 0 })
  expect(
    coverageNote([entry('2025 Fall', 0, [{ reason: 'small_group', sections: 1, students: null }])])
      ?.text,
  ).toBe('1 of 1 section not shown: fewer than five students, hidden for privacy.')
  expect(coverageNote([])).toBeNull()
})

it('orders grade periods newest first', () => {
  const periods = ['2024 Fall', '2025 Spring', '2025 Fall', '2017 Fall', '2025 Summer']
  expect(periods.sort(newestFirst)).toEqual([
    '2025 Fall',
    '2025 Summer',
    '2025 Spring',
    '2024 Fall',
    '2017 Fall',
  ])
})
