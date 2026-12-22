import type { BrowserContext } from '@playwright/test'
import type { Grades, History, InstructorGrades, Meeting, Section } from '../shared/model'
import type { Capture } from '../shared/public'

/** Courses saved from myUNT with grades of their instructors. Every person and number is made up. */

const release = {
  source: 'Test grades',
  url: 'https://example.com/grades',
  convention: 'Test grade codes',
}
const record = (period: string, instructor: string, counts: Record<string, number>): History => ({
  ...release,
  period,
  instructor,
  counts,
  sample: Object.values(counts).reduce((sum, n) => sum + n, 0),
})

/** One time for every course, which leaves them in the order of their codes. */
const collected = new Date().toISOString()

type Class = [number: string, component: string, instructor: string, days: number[], start: number]

/** One option for each entry of `options`, which lists its sections by number. */
function saved(code: string, title: string, first: number, classes: Class[], options: string[][]) {
  const id = (number: string) => String(first + classes.findIndex(([n]) => n === number))
  const sections = classes.map(([number, component, name, days, start]): Section => {
    const length = component === 'Lecture' ? 80 : 110
    const place = { campus: 'Denton', room: component === 'Lecture' ? 'BLB 180' : 'GAB 105' }
    const dates = { starts: '2027-01-11', ends: '2027-05-07' }
    return {
      classNumber: id(number),
      number,
      component,
      mode: 'In person',
      status: 'Open',
      seats: 5,
      capacity: 30,
      timing: 'scheduled',
      instructors: name ? name.split('; ').map((name, i) => ({ id: id(number) + '-' + i, name })) : [],
      meetings: days.map((day): Meeting => ({ day, start, end: start + length, ...place, ...dates })),
    }
  })
  const capture: Capture = {
    term: '2027 Spring',
    collected,
    course: {
      code,
      title,
      credits: 3,
      description: '',
      prerequisites: '',
      corequisites: '',
      sections,
      options: options.map((option) => option.map(id)),
      matches: [],
    },
  }
  return capture
}

export const programming = saved(
  'CSCE 1030',
  'Computer Science I',
  90001,
  [
    ['001', 'Lecture', 'Morgan Ellery Vance', [1, 3], 600],
    ['002', 'Lecture', 'Tomas Quill', [2, 4], 840],
    ['301', 'Lab', 'Priya Sandoval', [5], 600],
  ],
  [
    ['001', '301'],
    ['002', '301'],
  ],
)
export const calculus = saved(
  'MATH 1710',
  'Calculus I',
  90101,
  [
    ['001', 'Lecture', 'Bernadette Okonkwo-Lindqvist', [1, 3], 720],
    ['002', 'Lecture', 'Ravi Castellan', [1, 3], 840],
  ],
  [['001'], ['002']],
)
export const history = saved(
  'HIST 2610',
  'United States History to 1865',
  90201,
  [['001', 'Lecture', 'Wren Halloway; Ines Marchetti', [2, 4], 570]],
  [['001']],
)

/** The listing with only these of its options, as when the student removes the others in myUNT. */
export function keeping(capture: Capture, ...options: number[]): Capture {
  const { course } = capture
  const kept = options.map((i) => course.options[i])
  const sections = course.sections.filter((s) => kept.flat().includes(s.classNumber))
  return { ...capture, course: { ...course, sections, options: kept } }
}

/** Priya Sandoval and Ines Marchetti have no grades in their courses. */
export const grades: Record<string, Grades> = {
  'CSCE 1030': {
    records: [
      record('2025 Fall', 'Morgan Ellery Vance', { A: 40, B: 30, C: 15, D: 5, F: 10, W: 12 }),
      record('2025 Spring', 'Morgan Ellery Vance', { A: 20, B: 25, C: 20, D: 5, F: 10, W: 8 }),
      record('2025 Spring', 'Tomas Quill', { A: 10, B: 15, C: 20, D: 10, F: 15, W: 20 }),
    ],
    coverage: [],
  },
  'MATH 1710': {
    records: [
      record('2025 Fall', 'Bernadette Okonkwo-Lindqvist', { A: 12, B: 20, C: 24, D: 10, F: 14, W: 30 }),
      record('2024 Fall', 'Ravi Castellan', { A: 30, B: 20, C: 5, D: 0, F: 5, W: 6 }),
    ],
    coverage: [],
  },
  'HIST 2610': { records: [record('2025 Fall', 'Wren Halloway', { A: 50, B: 20 })], coverage: [] },
}

const elsewhere: InstructorGrades[] = [
  {
    name: 'Priya Sandoval',
    courses: [
      {
        ...release,
        code: 'CSCE 2100',
        title: 'Foundations of Computing',
        latest: '2025 Fall',
        semesters: 2,
        counts: { A: 60, B: 30, C: 10, W: 4 },
        sample: 104,
      },
      {
        ...release,
        code: 'CSCE 1035',
        title: null,
        latest: '2024 Fall',
        semesters: 1,
        counts: { A: 40, B: 10 },
        sample: 50,
      },
    ],
  },
]

/** Answers the requests for grades in this browser and lists what each asked for. */
export async function serveGrades(context: BrowserContext) {
  const asked: string[] = []
  await context.route('**/api/v1/grades?*', (route) => {
    const code = new URL(route.request().url()).searchParams.get('code')!
    asked.push(code)
    return route.fulfill({ json: grades[code] ?? { records: [], coverage: [] } })
  })
  await context.route('**/api/v1/instructors?*', (route) => {
    const names = new URL(route.request().url()).searchParams.getAll('name')
    asked.push(...names)
    const known = (name: string) => elsewhere.find((entry) => entry.name === name)
    return route.fulfill({
      json: { instructors: names.map((name) => known(name) ?? { name, courses: [] }) },
    })
  })
  return asked
}

/** The listings as the extension stores them. */
export const stored = (...captures: Capture[]) =>
  Object.fromEntries(captures.map((c) => ['listing:public-2027-Spring:' + c.course.code, c]))
