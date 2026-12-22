import { describe, expect, it } from 'vitest'
import type { Meeting, Section } from '../shared/model'
import { instructorId, snapshot, unsettledModes } from './collect-catalog-snapshot.mjs'
import type { CatalogTerm, CourseRead } from './collect-catalog-snapshot.mjs'

const term: CatalogTerm = {
  myunt: '2027 Spring',
  label: 'Spring 2027',
  starts: '2027-01-11',
  ends: '2027-05-07',
  scope: 'Two courses',
}
const whole = { starts: term.starts, ends: term.ends }
const half = { starts: '2027-03-15', ends: '2027-05-07' }
const online = '100-Percent Online Course'
const inPerson = 'Face to Face'

const meeting = (day: number, dates = whole): Meeting => ({
  day,
  start: 600,
  end: 680,
  room: 'GAB 105',
  campus: 'Denton',
  ...dates,
})

const section = (classNumber: string, number: string, more: Partial<Section> = {}): Section => ({
  classNumber,
  number,
  component: 'Section',
  mode: 'Unconfirmed',
  status: 'Open',
  seats: 4,
  capacity: 30,
  timing: 'scheduled',
  ...whole,
  meetings: [meeting(2), meeting(4)],
  instructors: [{ id: classNumber + '-0', name: 'Avery Example' }],
  ...more,
})

type Offered = Extract<CourseRead, { offered: true }>

/** A course as the collector reads it. */
const course = (code: string, sections: Section[], options: string[][], more = {}): Offered => ({
  code,
  title: 'A Course',
  collected: '2026-12-22T18:00:00.000Z',
  offered: true,
  modes: [inPerson],
  sessions: options.map((classes) => ({ classes, session: 'Regular Academic Session' })),
  unread: 0,
  rest: null,
  capture: {
    term: term.myunt,
    course: { code, credits: 3, creditsMax: null, sections, options },
  },
  ...more,
})

const only = (sections: Section[], more = {}) =>
  course(
    'HIST 2620',
    sections,
    sections.map((s) => [s.classNumber]),
    more,
  )

const converted = (...courses: Offered[]) => JSON.parse(snapshot('spring-2027', term, courses).text)

describe('the snapshot of a term', () => {
  it('has the classes in the form of the importer', () => {
    const web = section('300', '700', {
      ...half,
      mode: 'Online',
      timing: 'async',
      meetings: [],
      instructors: [],
    })
    const late = section('400', '801', { ...half, meetings: [meeting(1, half)] })
    const snapshot = converted(only([web, section('200', '001'), late]))
    expect(snapshot).toEqual({
      source: 'unt-class-search',
      label: 'UNT class search',
      kind: 'official',
      url: expect.stringMatching(/^https:\/\/my\.unt\.edu\//),
      collected: '2026-12-22',
      term: 'spring-2027',
      term_label: 'Spring 2027',
      ...whole,
      scope: 'Two courses',
      courses: [expect.objectContaining({ code: 'HIST 2620', title: 'A Course', credits: 3 })],
    })
    const place = { start: 600, end: 680, campus: 'Denton', room: 'GAB 105' }
    const shared = { component: 'Section', status: 'Open', seats: 4, capacity: 30 }
    const taught = { instructors: [{ id: instructorId('Avery Example'), name: 'Avery Example' }] }
    const first = { class_number: '200', number: '001', mode: 'In person', timing: 'scheduled' }
    const second = { class_number: '300', number: '700', mode: 'Online', timing: 'async' }
    const third = { class_number: '400', number: '801', mode: 'In person', timing: 'scheduled' }
    const meetings = [
      { day: 2, ...place },
      { day: 4, ...place },
    ]
    expect(snapshot.courses[0].sections).toEqual([
      { ...shared, ...taught, ...first, meetings },
      { ...shared, ...second, ...half, meetings: [], instructors: [] },
      { ...shared, ...taught, ...third, ...half, meetings: [{ day: 1, ...place, ...half }] },
    ])
    expect(snapshot.courses[0].options).toEqual([['200'], ['300'], ['400']])
  })

  it('keeps each date of a class that meets on a few Saturdays', () => {
    const saturdays = ['2027-01-23', '2027-02-20'].map((day) => ({ starts: day, ends: day }))
    const meetings = saturdays.map((day) => meeting(6, day))
    const read = only([section('200', '501', { detailDates: 'read', meetings })])
    expect(converted(read).courses[0].sections[0].meetings).toMatchObject(saturdays)
  })

  it('is the same text whatever the order of the site, with a line for each section', () => {
    const lab = section('50', '301')
    const [first, second] = [section('900', '001'), section('80', '002')]
    const math = course('MATH 1710', [section('7', '001')], [['7']])
    const text = (sections: Section[], options: string[][], reversed: boolean) => {
      const courses = [course('CHEM 1410', sections, options), math]
      return snapshot('spring-2027', term, reversed ? courses.reverse() : courses).text
    }
    const options = [
      ['900', '50'],
      ['80', '50'],
    ]
    const one = text([first, second, lab], options, false)
    expect(text([lab, second, first], options.toReversed(), true)).toBe(one)
    expect(one.split('\n').filter((line) => line.startsWith('{"class_number"'))).toHaveLength(4)
    expect(JSON.parse(one).courses[0].options).toEqual(options)
  })

  it('names the example schedule and variable credits when there are any', () => {
    const example = { courses: ['HIST 2620'], pinned: ['200'] }
    const read = only([section('200', '001')])
    read.capture!.course.creditsMax = 6
    const { text } = snapshot('spring-2027', { ...term, example }, [read])
    expect(JSON.parse(text)).toMatchObject({ example, courses: [{ credits: 3, credits_max: 6 }] })
  })

  it('has no dual credit classes', () => {
    const sections = ['200', '300', '301', '302'].map((number, i) => section(number, `00${i}`))
    const options = [['200'], ['300', '301'], ['300', '302']]
    // The page names the classes of an option in an order of its own.
    const dual = { classes: ['301', '300'], session: 'Special Dual Credit Session' }
    const read = course('BIOL 1132', sections, options)
    read.sessions[1] = dual
    const { text, report } = snapshot('spring-2027', term, [read])
    const [{ sections: kept, options: left }] = JSON.parse(text).courses
    expect(kept.map((s: { class_number: string }) => s.class_number)).toEqual(['200', '300', '302'])
    expect(left).toEqual([['200'], ['300', '302']])
    expect(report).toContain('Options left out: 1 for dual credit, 0 of the winter session')
  })

  it('has no winter classes that have started', () => {
    const winter = (number: string, starts: string) =>
      section(number, number, { starts, ends: '2027-01-08', meetings: [] })
    const read = only([winter('200', '2026-12-22'), winter('300', '2026-12-23'), section('400', '001')])
    const { text, report } = snapshot('spring-2027', term, [read])
    expect(JSON.parse(text).courses[0].options).toEqual([['400'], ['300']])
    expect(report).toContain('Options left out: 0 for dual credit, 1 of the winter session')
    // The classes of the term stay when the pages are read after its first day.
    const later = { ...read, collected: '2027-01-12T18:00:00.000Z' }
    expect(converted(later).courses[0].options).toEqual([['400']])
  })

  it('has titles without what follows them in the search results', () => {
    const title = (title: string) => converted(only([section('200', '001')], { title })).courses[0].title
    expect(title('Criminology. 3600. Criminology')).toBe('Criminology')
    expect(title('Mass Communication and Society.')).toBe('Mass Communication and Society')
    expect(title('World Theatre After 1700.')).toBe('World Theatre After 1700')
    expect(title('United States History to 1865')).toBe('United States History to 1865')
  })

  it('has the first day in Denton on which a page was read', () => {
    const late = { ...only([section('200', '001')]), collected: '2026-12-24T18:00:00.000Z' }
    const early = course('MATH 1710', [section('7', '001')], [['7']], {
      collected: '2026-12-24T03:00:00.000Z',
    })
    expect(converted(late, early).collected).toBe('2026-12-23')
  })

  it('has the instruction mode that the search leaves for a class', () => {
    const roomless = { meetings: [{ ...meeting(2), room: null, campus: null }] }
    const mode = (modes: string[], more: Partial<Section> = {}, filtered = {}) =>
      converted(only([section('200', '001', more)], { modes, filtered })).courses[0].sections[0].mode
    expect(mode([inPerson])).toBe('In person')
    expect(mode([inPerson], roomless)).toBe('In person')
    expect(mode([online, inPerson])).toBe('In person')
    expect(mode([online, inPerson], roomless)).toBe('Unconfirmed')
    expect(mode([online, 'Hybrid'])).toBe('Hybrid')
    expect(mode([])).toBe('Unconfirmed')
    const both = [online, inPerson, 'Hybrid']
    expect(mode(both)).toBe('Unconfirmed')
    expect(mode(both, {}, { Hybrid: [['300']] })).toBe('In person')
    expect(mode(both, {}, { Hybrid: [['200'], ['300']] })).toBe('Hybrid')
    expect(mode(both, {}, { Hybrid: [['200', '300']] })).toBe('Unconfirmed')
  })

  it('keeps a class online unless it also has a room', () => {
    const web = { ...meeting(2), room: 'UNT Internet Course', campus: null }
    const mode = (meetings: Meeting[], modes: string[]) =>
      converted(only([section('200', '001', { mode: 'Online', meetings })], { modes })).courses[0]
        .sections[0].mode
    expect(mode([web], [inPerson])).toBe('Online')
    expect(mode([web, meeting(4)], [online, 'Hybrid'])).toBe('Hybrid')
  })

  it('leaves out and reports what is not offered or was not read completely', () => {
    const good = only([section('200', '001')])
    const bad = (code: string, more: object) => course(code, [section('7', '001')], [['7']], more)
    const undated = section('8', '009', { starts: null, ends: null })
    const winter = section('9', '001', { starts: '2026-12-14', ends: '2027-01-08' })
    const { text, report } = snapshot('spring-2027', term, [
      { code: 'UCAR 1000', collected: good.collected, offered: false },
      bad('ART 1300', { capture: null }),
      bad('BIOL 1710', { unread: 2 }),
      bad('CHEM 1410', { rest: { total: 60, button: 'Display 10 More' } }),
      course('ECON 1100', [undated], [['8']]),
      { ...bad('MATH 1710', {}), code: 'MATH 1720' },
      bad('MATH 2700', { sessions: [{ classes: ['7'] }] }),
      course('MUMH 2040', [winter], [['9']]),
      good,
    ])
    expect(JSON.parse(text).courses.map((c: { code: string }) => c.code)).toEqual(['HIST 2620'])
    expect(report.split('\n')).toEqual([
      'Courses: 1, sections: 1',
      'Options left out: 0 for dual credit, 1 of the winter session',
      'Not offered: UCAR 1000',
      'Left out: ART 1300, because its options could not be read',
      'Left out: BIOL 1710, because 2 of its options could not be read',
      'Left out: CHEM 1410, because the page shows only some of its 60 options',
      'Left out: ECON 1100, because the dates of section 009 could not be read',
      'Left out: MATH 1720, because the page shows something else',
      'Left out: MATH 2700, because the session of an option could not be read',
      'Left out: MUMH 2040, because students cannot add any of its classes',
    ])
  })
})

describe('the modes to ask the search about', () => {
  it('are those that a room does not tell apart', () => {
    expect(unsettledModes([online, inPerson])).toEqual([])
    expect(unsettledModes([online, 'Hybrid'])).toEqual([])
    expect(unsettledModes([online, inPerson, 'Hybrid'])).toEqual(['Hybrid'])
    expect(unsettledModes(['Hybrid', 'Off Campus'])).toEqual(['Off Campus'])
  })
})

describe('the id of an instructor', () => {
  it('comes from the name alone, in any letter case', () => {
    expect(instructorId('Avery J Example Jr')).toMatch(/^avery-j-example-jr-[0-9a-f]{6}$/)
    expect(instructorId('AVERY J EXAMPLE JR')).toBe(instructorId('Avery J Example Jr'))
  })

  it('tells spellings apart and stays within the pattern of the importer', () => {
    const names = ['José Example', 'Jose Example', 'Jose-Example', '李', 'E' + 'x'.repeat(150)]
    const ids = names.map(instructorId)
    expect(new Set(ids).size).toBe(names.length)
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
  })
})
