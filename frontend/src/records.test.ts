import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../shared/api'
import type { InstructorRecord, Totals } from '../../shared/instructors'
import type { Grades, History, InstructorGrades } from '../../shared/model'
import type { Choice } from './calendar'
import {
  gradeStore,
  instructorAverage,
  instructorsOf,
  recordOf,
  shortAverage,
  summaryText,
  taughtBy,
  teachersOf,
} from './records'

const release = { source: 'Test grades', url: 'https://example.com', convention: 'Test codes' }
const record = (instructor: string, counts: Record<string, number>): History => ({
  ...release,
  period: '2025 Fall',
  instructor,
  counts,
  sample: Object.values(counts).reduce((sum, n) => sum + n, 0),
})
const gradesOf = (...records: History[]): Grades => ({ records, coverage: [] })
const section = (...names: string[]) =>
  ({ instructors: names.map((name, i) => ({ id: String(i), name })) }) as Choice['section']
const settle = () => new Promise((resolve) => setTimeout(resolve))

/** Answers for these courses. A course that is not here fails. */
function serve(grades: Record<string, Grades>, others: InstructorGrades[] = []) {
  return {
    grades: vi.spyOn(api, 'grades').mockImplementation(async (code) => {
      if (!grades[code]) throw new Error('No grades today.')
      return grades[code]
    }),
    instructors: vi
      .spyOn(api, 'instructors')
      .mockImplementation(async (names) =>
        names.map((name) => others.find((o) => o.name === name) ?? { name, courses: [] }),
      ),
  }
}
afterEach(() => vi.restoreAllMocks())

describe('the grades kept while the planner is open', () => {
  const programming = { code: 'CSCE 1030', names: ['Avery Reed', 'Kai Nguyen'] }
  const calculus = { code: 'MATH 1710', names: ['Kai Nguyen', 'Mina Chen'] }
  const known: InstructorGrades = {
    name: 'Kai Nguyen',
    courses: [
      {
        ...release,
        code: 'CSCE 2100',
        title: null,
        latest: '2025 Fall',
        semesters: 1,
        counts: { A: 5 },
        sample: 5,
      },
    ],
  }

  it('asks once for each course, then once about everybody without grades there', async () => {
    const asked = serve(
      {
        'CSCE 1030': gradesOf(record('Avery Reed', { A: 10 })),
        'MATH 1710': gradesOf(record('Mina Chen', { B: 10 })),
      },
      [known],
    )
    const store = gradeStore()
    const listener = vi.fn()
    store.subscribe(listener)
    store.ask([programming, calculus])
    // Another view shows one of the courses before the answers arrive, and again after them.
    store.ask([programming])
    expect(store.records(programming)).toBeUndefined()
    await settle()
    store.ask([programming, calculus])
    await settle()
    expect(asked.grades.mock.calls.map(([code]) => code)).toEqual(['CSCE 1030', 'MATH 1710'])
    expect(asked.instructors.mock.calls).toEqual([[['Kai Nguyen']]])
    expect(listener).toHaveBeenCalled()
    const records = store.records(programming)
    expect(recordOf(records, 'avery  REED')?.here?.gpa).toBe(4)
    expect(recordOf(records, 'Kai Nguyen')?.elsewhere?.courses).toMatchObject([{ code: 'CSCE 2100' }])
  })

  it('asks about an instructor whose option was saved since', async () => {
    const asked = serve({ 'CSCE 1030': gradesOf(record('Avery Reed', { A: 10 })) }, [known])
    const store = gradeStore()
    store.ask([{ code: 'CSCE 1030', names: ['Avery Reed'] }])
    await settle()
    expect(asked.instructors).not.toHaveBeenCalled()
    store.ask([programming])
    await settle()
    expect(asked.grades).toHaveBeenCalledTimes(1)
    expect(asked.instructors.mock.calls).toEqual([[['Kai Nguyen']]])
  })

  it('keeps a failure until the student tries again', async () => {
    const answers: Record<string, Grades> = {}
    const asked = serve(answers)
    const store = gradeStore()
    store.ask([programming])
    await settle()
    store.ask([programming])
    expect(asked.grades).toHaveBeenCalledTimes(1)
    expect(store.answer('CSCE 1030')).toEqual({ error: 'No grades today.' })
    expect(asked.instructors).not.toHaveBeenCalled()
    answers['CSCE 1030'] = gradesOf(record('Avery Reed', { A: 10 }))
    store.retry()
    expect(store.answer('CSCE 1030')).toEqual({})
    await settle()
    expect(recordOf(store.records(programming), 'Avery Reed')?.here?.students).toBe(10)
  })

  it('leaves other courses out when only that request fails, and asks again later', async () => {
    const asked = serve({ 'CSCE 1030': gradesOf(record('Avery Reed', { A: 10 })) }, [known])
    asked.instructors.mockRejectedValueOnce(new Error('Busy'))
    const store = gradeStore()
    store.ask([programming])
    await settle()
    expect(store.answer('CSCE 1030').error).toBeUndefined()
    expect(recordOf(store.records(programming), 'Kai Nguyen')).toMatchObject({ elsewhere: null })
    store.ask([programming])
    await settle()
    expect(recordOf(store.records(programming), 'Kai Nguyen')?.elsewhere?.gpa).toBe(4)
  })
})

describe('what the planner says about instructors', () => {
  const totals: Totals = { gpa: 2.5, students: 997, shares: [] }
  const summary = { ...totals, latest: '2025 Fall', semesters: [] }
  const person = (changes: Partial<InstructorRecord>): InstructorRecord => ({
    name: 'Avery Reed',
    here: null,
    earlier: null,
    elsewhere: null,
    ...changes,
  })

  it('writes one line, and the average alone beside a name', () => {
    expect(summaryText(summary)).toBe('2.50 GPA · 997 students · last taught Fall 2025')
    expect(shortAverage(person({ here: summary }))).toBe('2.50 GPA')
    expect(shortAverage(person({ here: { ...summary, gpa: null } }))).toBe('')
    const elsewhere = { ...totals, gpa: 3.86, latest: '2025 Fall', courses: [] }
    expect(shortAverage(person({ elsewhere }))).toBe('3.86 GPA in other courses')
    expect(shortAverage(person({ earlier: '2018 Fall' }))).toBe('')
  })

  const averages: Record<string, number | null> = {
    'CSCE 1030 Avery Reed': 3,
    'CSCE 1030 Kai Nguyen': null,
    'MATH 1710 Avery Reed': 2,
  }
  const average = (code: string, name: string) => averages[code + ' ' + name]

  it('names the instructors of a schedule’s sections, each once', () => {
    const sections = [section('Avery Reed'), section('Avery  Reed', 'Kai Nguyen')]
    expect(instructorsOf({ sections })).toEqual(['Avery Reed', 'Kai Nguyen'])
    expect(taughtBy('CSCE 1030', sections, average)).toBe('Avery Reed 3.00 GPA, Kai Nguyen')
    expect(taughtBy('CSCE 1030', sections)).toBe('Avery Reed, Kai Nguyen')
    expect(taughtBy('CSCE 1030', [section()], average)).toBe('Instructor to be announced')
  })

  it('takes the mean of the averages, counting an instructor once in each course', () => {
    const item = (code: string, ...names: string[]) =>
      ({ course: { code }, section: section(...names) }) as Choice
    const lecture = item('CSCE 1030', 'Avery Reed')
    const lab = item('CSCE 1030', 'Avery Reed', 'Kai Nguyen')
    expect(instructorAverage([lecture, lab, item('MATH 1710', 'Avery Reed')], average)).toEqual({
      mean: 2.5,
      known: 2,
      named: 3,
      loading: false,
    })
    expect(instructorAverage([item('CSCE 1030', 'Kai Nguyen')], average).mean).toBeNull()
    expect(instructorAverage([item('HIST 2610', 'Mina Chen')], average)).toMatchObject({
      mean: null,
      loading: true,
    })
    expect(instructorAverage([item('CSCE 1030')], average)).toMatchObject({ mean: null, named: 0 })
  })
})

it('lists each person who teaches a course once, with the ids of all their sections', () => {
  const taught = (number: string, ...people: [id: string, name: string][]) =>
    ({ number, instructors: people.map(([id, name]) => ({ id, name })) }) as Choice['section']
  const saved = [
    taught('001', ['1-0', 'Ada Finch'], ['1-1', 'Ravi Moss']),
    taught('002', ['2-0', 'Ravi  moss']),
    taught('003'),
  ]
  const summary = (sections: Choice['section'][]) =>
    teachersOf({ code: 'ZZ 1', sections }).map((t) => [t.name, t.ids, t.sections.map((s) => s.number)])
  expect(summary(saved)).toEqual([
    ['Ada Finch', ['1-0'], ['001']],
    ['Ravi Moss', ['1-1', '2-0'], ['001', '002']],
  ])
  // A catalog gives one id to all sections of a person.
  expect(summary([taught('001', ['ar', 'A. Reed']), taught('002', ['ar', 'A. Reed'])])).toEqual([
    ['A. Reed', ['ar'], ['001', '002']],
  ])
})
