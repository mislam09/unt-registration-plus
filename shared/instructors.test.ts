import { describe, expect, it } from 'vitest'
import { sharesOf } from './grades'
import {
  averageGpa,
  averageText,
  barShares,
  courseRecords,
  distinctNames,
  gpaText,
  instructorText,
  labelsFor,
  mainShare,
  namesWithoutGrades,
  passed,
  recordedAs,
  reviewsUrl,
  sharesText,
  shortNames,
} from './instructors'
import type { History, TaughtCourse } from './model'

// Synthetic labels in the shape of the grade import: display names, team-taught ones joined by "; ".
const records = ['Avery Reed', 'Jordan Silva; Kai Nguyen', 'Mina Chen, Jr.', 'Avery Reed'].map(
  (instructor) => ({ instructor }) as History,
)

it('matches an instructor only to labels spelled the same after compatibility normalization, case and spacing', () => {
  expect(labelsFor('Avery Reed', records)).toEqual(['Avery Reed'])
  expect(labelsFor('  AVERY   reed ', records)).toEqual(['Avery Reed'])
  // Full-width letters are compatibility forms of the plain ones.
  expect(labelsFor('Ａｖｅｒｙ Ｒｅｅｄ', records)).toEqual(['Avery Reed'])
  expect(labelsFor('Mina Chen, Jr.', records)).toEqual(['Mina Chen, Jr.'])
  for (const name of ['Avery R. Reed', 'Reed, Avery', 'A. Reed', 'Avery Reedy', 'Mina Chen', ''])
    expect(labelsFor(name, records)).toEqual([])
  // One instructor of a team-taught section is not the whole team.
  expect(labelsFor('Jordan Silva', records)).toEqual([])
  expect(labelsFor('Kai Nguyen', records)).toEqual([])
})

it('returns every spelling of a name that grade files record differently', () => {
  // Synthetic periods: each grade file unifies case only within itself.
  const spelled = [
    { period: '2018 Fall', instructor: 'Mina McDonald' },
    { period: '2018 Spring', instructor: 'Mina Mcdonald' },
    { period: '2017 Fall', instructor: 'Mina Mcdonald' },
    { period: '2017 Fall', instructor: 'Mina McDonaldson' },
  ] as History[]
  expect(labelsFor('Mina McDonald', spelled)).toEqual(['Mina McDonald', 'Mina Mcdonald'])
})

it('finds the only label that differs from a name by a middle name', () => {
  const release = { source: 'Synthetic release', url: 'https://example.org/1', convention: 'One' }
  const labels = (...instructors: string[]): History[] =>
    instructors.map((instructor) => {
      return { ...release, period: '2025 Fall', instructor, counts: { A: 9 }, sample: 9 }
    })
  // myUNT writes a middle name or a second last name that the records do not have, or leaves one out.
  expect(recordedAs('Marco Iven Tessaro', labels('Marco Tessaro', 'Kai Nguyen'))).toEqual([
    'Marco Tessaro',
  ])
  expect(recordedAs('Marco Tessaro', labels('Marco I. Tessaro'))).toEqual(['Marco I. Tessaro'])
  expect(recordedAs('Ada Quillon Marsh', labels('ada marsh', 'Ada Marsh'))).toEqual([
    'ada marsh',
    'Ada Marsh',
  ])
  // The same spelling always comes first.
  expect(recordedAs('Marco Tessaro', labels('Marco Tessaro', 'Marco Iven Tessaro'))).toEqual([
    'Marco Tessaro',
  ])
  const nobody: [string, string[], string[]?][] = [
    // Another first name, last name or middle name, or a son of the same name.
    ['Yunli Hanover', ['Yun Hanover', 'Yunli Quinn Hanovers']],
    ['Marco Iven Tessaro', ['Marco Alan Tessaro', 'M Tessaro', 'Marco Iven']],
    ['Marco Iven Tessaro', ['Marco Tessaro Jr']],
    // Two people whom only their middle names tell apart.
    ['Marco Tessaro', ['Marco Iven Tessaro', 'Marco Alan Tessaro']],
    ['Marco Iven Tessaro', ['Marco Tessaro'], ['Marco Alan Tessaro']],
    ['Marco Iven Tessaro', ['Marco Tessaro'], ['Marco Tessaro']],
    ['Tessaro', ['Marco Tessaro']],
    ['', ['Marco Tessaro']],
  ]
  for (const [name, among, others] of nobody)
    expect(recordedAs(name, labels(...among), others && [name, ...others]), name).toEqual([])
})

it('keeps one of the names spelled alike', () => {
  expect(distinctNames(['Avery Reed', 'Kai Nguyen', 'AVERY  Reed', ' ', 'Kai Nguyen'])).toEqual([
    'Avery Reed',
    'Kai Nguyen',
  ])
})

it('shortens names to last names, and tells instructors who share one apart', () => {
  expect(shortNames(['Avery Quinn Reed', 'Mina Chen, Jr.', 'Kai de la Vega', 'Noa Park III'])).toEqual([
    'Reed',
    'Chen',
    'de la Vega',
    'Park',
  ])
  expect(shortNames(['Avery Reed', 'Zoë REED', 'Kai Nguyen'])).toEqual(['A. Reed', 'Z. REED', 'Nguyen'])
  expect(shortNames(['Reed', 'Avery Reed'])).toEqual(['Reed', 'A. Reed'])
  // myUNT writes the second part of some last names in lower case.
  expect(shortNames(['Lucia Marenholt vesper', 'Omid Tabrani dorrin Jr', 'Ana vesper'])).toEqual([
    'Marenholt vesper',
    'Tabrani dorrin',
    'vesper',
  ])
})

it('searches the reviews of an instructor at this university by first and last name', () => {
  const search = 'https://www.ratemyprofessors.com/search/professors?q='
  expect(reviewsUrl('Zoë R&eed')).toBe(search + 'Zo%C3%AB%20R%26eed%20University%20of%20North%20Texas')
  const searched = (name: string) => decodeURIComponent(reviewsUrl(name).slice(search.length))
  for (const [name, words] of [
    ['Avery Reed', 'Avery Reed'],
    ['Avery Quill Reed', 'Avery Reed'],
    ['Avery Quill Reed II', 'Avery Reed'],
    ['Avery Q Reed Jr.', 'Avery Reed'],
    ['Avery De La Reed', 'Avery De La Reed'],
    ['Reed', 'Reed'],
  ])
    expect(searched(name), name).toBe(words + ' University of North Texas')
})

describe('the average GPA', () => {
  it('weighs the letters and leaves other codes out', () => {
    expect(averageGpa({ A: 2, B: 1, C: 1, D: 1, F: 1 })).toBe(2.33)
    expect(averageGpa({ A: 5, W: 20, P: 3, Other: 2 })).toBe(4)
    expect(averageGpa({ F: 5 })).toBe(0)
  })
  it('needs five letter grades', () => {
    expect(averageGpa({ A: 4, W: 30, WF: 1 })).toBeNull()
    expect(averageGpa({})).toBeNull()
  })
  it('rounds halves up and always has two decimals', () => {
    // 107 points of 40 students are 2.675, which toFixed alone turns into 2.67.
    expect(gpaText(averageGpa({ A: 7, B: 19, C: 9, D: 4, F: 1 })!)).toBe('2.68')
    expect(gpaText(2.5)).toBe('2.50')
  })
})

describe('the records of a course', () => {
  const recent = { source: 'Synthetic release', url: 'https://example.org/2', convention: 'New' }
  const older = { source: 'Synthetic release', url: 'https://example.org/1', convention: 'Old' }
  const record = (
    period: string,
    instructor: string,
    counts: Record<string, number>,
    release = recent,
  ): History => ({
    ...release,
    period,
    instructor,
    counts,
    sample: Object.values(counts).reduce((total, n) => total + n, 0),
  })
  const taught = (
    code: string,
    latest: string,
    counts: Record<string, number>,
    release = recent,
  ): TaughtCourse => {
    const { sample } = record(latest, '', counts, release)
    return { ...release, code, title: 'Course ' + code, latest, semesters: 2, counts, sample }
  }
  // The service sends the newest period first, but the summaries sort for themselves.
  const records = [
    record('2018 Fall', 'Avery Reed', { A: 90 }, older),
    record('2024 Fall', 'Avery Reed', { A: 4, B: 4, F: 1, W: 1 }),
    record('2025 Fall', 'AVERY  REED', { A: 6, C: 2, W: 1, WB: 1 }),
    record('2025 Fall', 'Kai Nguyen', { A: 10 }),
    record('2025 Spring', 'Mina Chen', { P: 12, NP: 1 }),
    record('2025 Summer', 'Jordan Silva; Noa Park', { B: 10 }),
    record('2017 Fall', 'Sam Ortiz', { A: 9 }, older),
  ]
  const names = ['Sam Ortiz', 'Robin Vale', 'Noa Park', 'Mina Chen', 'Avery Reed', 'Kai Nguyen']
  const found = courseRecords('CSCE 1030', names, records)
  const of = (name: string, from = found) => from.instructors.find((i) => i.name === name)!

  it('add up the semesters of the newest release', () => {
    expect(of('Avery Reed')).toEqual({
      name: 'Avery Reed',
      earlier: null,
      elsewhere: null,
      here: {
        gpa: 3.29,
        students: 20,
        shares: [
          ['A', 50],
          ['B', 20],
          ['C', 10],
          ['F', 5],
          ['W', 10],
          ['Other', 5],
        ],
        latest: '2025 Fall',
        semesters: [
          {
            period: '2025 Fall',
            gpa: 3.5,
            students: 10,
            shares: [
              ['A', 60],
              ['C', 20],
              ['W', 10],
              ['Other', 10],
            ],
          },
          {
            period: '2024 Fall',
            gpa: 3.11,
            students: 10,
            shares: [
              ['A', 40],
              ['B', 40],
              ['F', 10],
              ['W', 10],
            ],
          },
        ],
      },
    })
  })
  it('count every instructor and team in the whole course', () => {
    // 20 A, 14 B, 2 C and 1 F are 126 points of 37 letter grades.
    expect(found.course).toMatchObject({ students: 53, latest: '2025 Fall', gpa: 3.41 })
    expect(found.course!.semesters.map((s) => [s.period, s.students])).toEqual([
      ['2025 Fall', 20],
      ['2025 Summer', 10],
      ['2025 Spring', 13],
      ['2024 Fall', 10],
    ])
  })
  it('list the highest average first and instructors without grades last', () => {
    expect(found.instructors.map((i) => [i.name, i.here && i.here.gpa])).toEqual([
      ['Kai Nguyen', 4],
      ['Avery Reed', 3.29],
      ['Mina Chen', null],
      ['Noa Park', null],
      ['Robin Vale', null],
      ['Sam Ortiz', null],
    ])
    expect(of('Mina Chen').here?.students).toBe(13)
    expect(namesWithoutGrades(found)).toEqual(['Noa Park', 'Robin Vale', 'Sam Ortiz'])
  })
  it('have one entry for a name that sections spell differently', () => {
    const twice = courseRecords('CSCE 1030', ['Kai Nguyen', 'KAI NGUYEN', ''], records)
    expect(twice.instructors.map((i) => i.name)).toEqual(['Kai Nguyen'])
  })
  it('say when an older release or a team last named an instructor', () => {
    expect(['Sam Ortiz', 'Noa Park', 'Robin Vale'].map((name) => of(name).earlier)).toEqual([
      '2017 Fall',
      '2025 Summer',
      null,
    ])
  })
  it('use an older release when the course has no newer one', () => {
    const [old] = courseRecords('CSCE 1030', ['Avery Reed'], records.slice(0, 1)).instructors
    expect(old.here).toMatchObject({ gpa: 4, students: 90, latest: '2018 Fall' })
  })
  it('find an instructor whose middle name the records leave out', () => {
    const near = courseRecords(
      'CSCE 1030',
      ['Kai Tran Nguyen', 'Sam Otis Ortiz', 'Noa Lynn Park', 'Mina Rae Chen', 'Mina Jo Chen'],
      records,
    )
    expect(of('Kai Tran Nguyen', near)).toMatchObject({ here: { gpa: 4, students: 10 } })
    // Also in an older release or on a team, and never for two people at once.
    expect(near.instructors.slice(1).map((i) => [i.name, i.here, i.earlier])).toEqual([
      ['Mina Jo Chen', null, null],
      ['Mina Rae Chen', null, null],
      ['Noa Lynn Park', null, '2025 Summer'],
      ['Sam Otis Ortiz', null, '2017 Fall'],
    ])
  })
  it('find an instructor whose middle name only an older release has', () => {
    const taken = [
      record('2018 Fall', 'Corin Lee Tarvell', { A: 90 }, older),
      record('2025 Fall', 'Corin Tarvell', { A: 5, B: 5 }),
    ]
    const only = (name: string, from: History[], ...others: string[]) =>
      of(name, courseRecords('CSCE 1030', [name, ...others], from))
    expect(only('Corin Lee Tarvell', taken)).toMatchObject({
      here: { gpa: 3.5, students: 10, latest: '2025 Fall' },
      earlier: null,
    })
    // The other way around too, and on a team, whose grades are nobody's own.
    expect(
      only('Corin Tarvell', [
        record('2018 Fall', 'Corin Tarvell', { A: 90 }, older),
        record('2025 Fall', 'Corin Lee Tarvell', { B: 5 }),
      ]),
    ).toMatchObject({ here: { gpa: 3, students: 5 } })
    const team = [taken[0], record('2025 Fall', 'Corin Tarvell; Noa Park', { A: 9 })]
    expect(only('Corin Lee Tarvell', team)).toMatchObject({ here: null, earlier: '2025 Fall' })
    // Not where the newest release has the whole name, or where the short one can be someone else.
    const both = [...taken, record('2025 Spring', 'Corin Lee Tarvell; Noa Park', { A: 9 })]
    expect(only('Corin Lee Tarvell', both)).toMatchObject({ here: null, earlier: '2025 Spring' })
    for (const other of ['Corin Tarvell', 'Corin Ray Tarvell'])
      expect(only('Corin Lee Tarvell', taken, other), other).toMatchObject({
        here: null,
        earlier: '2018 Fall',
      })
    const two = [
      record('2018 Fall', 'Corin Tarvell', { A: 90 }, older),
      record('2025 Fall', 'Corin Lee Tarvell', { B: 5 }),
      record('2025 Fall', 'Corin Ray Tarvell', { B: 5 }),
    ]
    expect(only('Corin Tarvell', two)).toMatchObject({ here: null, earlier: '2018 Fall' })
  })
  it('are empty without grades', () => {
    for (const none of [[], [record('2025 Fall', 'Robin Vale', {})]])
      expect(courseRecords('CSCE 1030', ['Kai Nguyen'], none)).toEqual({
        course: null,
        instructors: [{ name: 'Kai Nguyen', here: null, earlier: null, elsewhere: null }],
      })
  })

  const known = [
    { name: 'Sam Ortiz', courses: [] },
    {
      name: 'robin vale',
      courses: [
        taught('MATH 1710', '2024 Fall', { A: 1, B: 3 }),
        taught('CSCE 2100', '2025 Fall', { A: 6, W: 4 }),
        taught('CSCE 1030', '2025 Fall', { F: 50 }),
        taught('ART 1300', '2018 Fall', { F: 50 }, older),
      ],
    },
    { name: 'Kai Nguyen', courses: [taught('MATH 1710', '2025 Fall', { F: 50 })] },
  ]
  const all = courseRecords('CSCE 1030', names, records, known)

  it('look for an instructor in other courses without the middle name too', () => {
    const list = ['Robin Lee Vale', 'Ada Vale']
    const asked = namesWithoutGrades(courseRecords('CSCE 1030', list, records))
    expect(asked).toEqual(['Ada Vale', 'Robin Lee Vale', 'Robin Vale'])
    const elsewhere = (code: string, names = list, answers = known) =>
      of('Robin Lee Vale', courseRecords(code, names, records, answers)).elsewhere?.courses.map(
        (course) => course.code,
      )
    expect(elsewhere('CSCE 1030')).toEqual(['CSCE 2100', 'MATH 1710'])
    // Someone of that name in other subjects can be anybody, and one listed beside is someone else.
    expect(elsewhere('HIST 2610')).toBeUndefined()
    expect(elsewhere('CSCE 1030', [...list, 'Robin Vale'])).toBeUndefined()
    // Grades under the whole name leave no question.
    const own = { name: 'Robin Lee Vale', courses: [taught('ART 1300', '2025 Fall', { A: 9 })] }
    expect(elsewhere('CSCE 1030', list, [...known, own])).toEqual(['ART 1300'])
    // Unless they are all from an older release than those without the middle name.
    const old = { ...own, courses: [taught('CSCE 4220', '2018 Fall', { A: 9 }, older)] }
    expect(elsewhere('CSCE 1030', list, [...known, old])).toEqual(['CSCE 2100', 'MATH 1710'])
    expect(elsewhere('HIST 2610', list, [...known, old])).toEqual(['CSCE 4220'])
    expect(elsewhere('CSCE 1030', [...list, 'Robin Vale'], [...known, old])).toEqual(['CSCE 4220'])
  })
  it('show the other courses of an instructor without grades here, newest first', () => {
    expect(of('Robin Vale', all)).toEqual({
      name: 'Robin Vale',
      here: null,
      earlier: null,
      elsewhere: {
        gpa: 3.7,
        students: 14,
        shares: [
          ['A', 50],
          ['B', (100 * 3) / 14],
          ['W', (100 * 4) / 14],
        ],
        latest: '2025 Fall',
        courses: [
          {
            code: 'CSCE 2100',
            title: 'Course CSCE 2100',
            latest: '2025 Fall',
            semesters: 2,
            gpa: 4,
            students: 10,
            shares: [
              ['A', 60],
              ['W', 40],
            ],
          },
          {
            code: 'MATH 1710',
            title: 'Course MATH 1710',
            latest: '2024 Fall',
            semesters: 2,
            gpa: null,
            students: 4,
            shares: [
              ['A', 25],
              ['B', 75],
            ],
          },
        ],
      },
    })
    expect(of('Sam Ortiz', all).elsewhere).toBeNull()
    // Grades in this course answer the question already.
    expect(of('Kai Nguyen', all)).toEqual(of('Kai Nguyen'))
  })
  it('are one line of text for each instructor', () => {
    const text = (name: string, from = all) => instructorText(of(name, from))
    expect(text('Avery Reed')).toBe('3.29 GPA · 20 students')
    expect(text('Mina Chen')).toBe('92% P · 13 students')
    expect(text('Sam Ortiz')).toBe('Last taught Fall 2017, no recent average')
    expect(text('Robin Vale', found)).toBe('No grades in this course yet')
    expect(text('Robin Vale')).toBe('No grades in this course yet · 3.70 GPA across 2 other courses')
    const one = (counts: Record<string, number>) => [
      { name: 'Noa Park', courses: [taught('ART 1300', '2025 Fall', counts)] },
    ]
    const line = (counts: Record<string, number>) =>
      text('Noa Park', courseRecords('CSCE 1030', names, records, one(counts)))
    expect(line({ A: 5 })).toBe(
      'Last taught Summer 2025, no recent average · 4.00 GPA in 1 other course',
    )
    expect(line({ P: 5 })).toBe('Last taught Summer 2025, no recent average · Grades in 1 other course')
  })
  it('name the average and the students', () => {
    expect(averageText(summaryOf({ A: 1200, F: 35 }))).toBe('3.89 GPA · 1,235 students')
    expect(averageText(summaryOf({ A: 2, B: 1 }))).toBe('3 students')
  })
  it('name the main grade of a course without an average', () => {
    const share = (counts: Record<string, number>) => mainShare(summaryOf(counts))
    expect(share({ P: 434, NP: 4, W: 6 })).toBe('98% P')
    expect(share({ P: 999, W: 1 })).toBe('99% P')
    expect(share({ P: 7 })).toBe('100% P')
    // P alone is written out where there is room for it.
    expect(passed(share({ P: 434, NP: 4, W: 6 }))).toBe('98% passed (P)')
    expect(passed(share({ P: 1, NP: 9 }))).toBe('90% NP')
    expect(passed(share({ A: 5 }))).toBe('')
    // An average says more, and codes taken together say nothing.
    expect(share({ A: 5, P: 95 })).toBe('')
    expect(share({ A: 4, B: 0, P: 3 })).toBe('')
    expect(share({ CR: 7 })).toBe('')
  })
  const summaryOf = (counts: Record<string, number>) =>
    courseRecords('CSCE 1030', [], [record('2025 Fall', 'Kai Nguyen', counts)]).course!
})

it('divides a grade bar into seven parts and puts them into words', () => {
  const parts = barShares([
    ['A', 50],
    ['F', 20],
    ['P', 5],
    ['W', 10],
    ['Other', 15],
  ])
  expect(parts).toEqual([
    ['A', 50],
    ['B', 0],
    ['C', 0],
    ['D', 0],
    ['F', 20],
    ['W', 10],
    ['Other', 20],
  ])
  expect(sharesText(parts)).toBe('A 50.0%, F 20.0%, W 10.0%, Other 20.0%')
  expect(sharesText(sharesOf({ A: 1500, F: 499, I: 1 }))).toBe('A 75.0%, F 24.9%, I 0.1%')
  expect(sharesText(sharesOf({ A: 1500, F: 1499, I: 1 }))).toBe('A 50.0%, F 50.0%')
})
