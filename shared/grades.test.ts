import { expect, it } from 'vitest'
import {
  byGrade,
  codeMeaning,
  coverageNote,
  isLately,
  listedCodes,
  newestFirst,
  sharesOf,
  tally,
  totalOf,
} from './grades'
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

it('sorts A to F first, then the other listed codes and then the rest', () => {
  const codes = ['Other', 'WB', 'W', 'F', 'AU', 'I', 'NP', 'D', 'A', 'C', 'B']
  const order = ['A', 'B', 'C', 'D', 'F', 'I', 'NP', 'W', 'AU', 'Other', 'WB']
  expect(codes.sort(byGrade)).toEqual(order)
})

it('explains codes outside the grading list only where UNT defines them', () => {
  expect(codeMeaning('WA')).toBe('administrative withdrawal')
  expect(codeMeaning('AU')).toBe('audit')
  for (const code of ['WB', '***']) expect(codeMeaning(code)).toBe("not defined in UNT's catalog")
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

it('lists several reasons and sums their enrollment across semesters', () => {
  const note = coverageNote([
    entry('2018 Fall', 10, [
      { reason: 'no_grades', sections: 3, students: null },
      { reason: 'enrollment_mismatch', sections: 1, students: 40 },
    ]),
    entry('2018 Spring', 8, [
      { reason: 'enrollment_mismatch', sections: 2, students: 65 },
      { reason: 'missing_instructor', sections: 1, students: 22 },
    ]),
    entry('2017 Fall', 4, [{ reason: 'missing_instructor', sections: 2, students: 30 }]),
  ])
  expect(note).toEqual({
    text: '6 of 28 sections not shown:',
    items: [
      '3 sections (52 students): no instructor named',
      '3 sections (105 students): grade totals that do not match enrollment',
    ],
    ungraded: '3 more sections list no grades.',
    left: 6,
    graded: 28,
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
    coverageNote([entry('2025 Fall', 0, [{ reason: 'blank_grade', sections: 1, students: 9 }])])?.text,
  ).toBe('1 of 1 section (9 students) not shown: some grades left blank.')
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

it('adds up counts and gives each grade its share of all of them', () => {
  const total = tally([{ counts: { A: 4, W: 1, WB: 1 } }, { counts: { F: 2, A: 1, AU: 1, C: 0 } }])
  expect(total).toEqual({ A: 5, W: 1, Other: 2, F: 2, C: 0 })
  expect(totalOf(total)).toBe(10)
  expect(sharesOf(total)).toEqual([
    ['A', 50],
    ['F', 20],
    ['W', 10],
    ['Other', 20],
  ])
  expect(sharesOf({})).toEqual([])
})

it('calls a semester recent for two years after its end', () => {
  const now = new Date(2026, 11, 21)
  expect(isLately('2025 Fall', now)).toBe(true)
  expect(isLately('2024 Fall', now)).toBe(true)
  expect(isLately('2024 Summer', now)).toBe(false)
  expect(isLately('2018 Fall', now)).toBe(false)
  expect(isLately('2025 Fall', new Date(2027, 11, 31))).toBe(true)
  expect(isLately('2025 Fall', new Date(2028, 0, 1))).toBe(false)
})
