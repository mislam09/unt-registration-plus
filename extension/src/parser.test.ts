// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { readCourse, readOptions, searchRows, meetings } from './parser'
import { unverifiedCampus } from '../../shared/public'
import grid from '../fixtures/class-options.html?raw'
import states from '../fixtures/class-states.html?raw'
import results from '../fixtures/search.html?raw'

beforeAll(() => {
  // jsdom has no innerText. Chromium returns line breaks for <br> and collapses other whitespace.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      const copy = this.cloneNode(true) as HTMLElement
      for (const br of copy.querySelectorAll('br')) br.replaceWith('\u0001')
      return copy
        .textContent!.replace(/\s+/g, ' ')
        .replace(/ ?\u0001 ?/g, '\n')
        .trim()
    },
  })
})

describe('public PeopleSoft pages', () => {
  it('identifies search titles and ignores malformed or hidden results', () => {
    document.body.innerHTML = results
    expect(searchRows(document).map((r) => r.code)).toEqual(['CSCE 1030'])
    document.querySelector('li')!.hidden = true
    expect(searchRows(document)).toEqual([])
    document.body.innerHTML = results.replace('CSCE 1030', 'Student Homepage')
    expect(searchRows(document)).toEqual([])
  })
  it('preserves linked options and deduplicates shared components', () => {
    document.body.innerHTML = grid
    const data = readCourse(document)!
    expect(data.term).toBe('2027 Spring')
    expect(data.course.options).toEqual([
      ['90001', '90002'],
      ['90001', '90003'],
      ['90004', '90005'],
    ])
    expect(data.course.sections).toHaveLength(5)
    expect(data.course.sections[0]).toMatchObject({
      classNumber: '90001',
      mode: 'Online',
      timing: 'async',
      meetings: [],
      status: 'Open',
      seats: 4,
      capacity: 20,
    })
    expect(data.course.sections[1].meetings[0]).toMatchObject({
      day: 1,
      start: 640,
      end: 810,
      campus: 'Discovery Park',
    })
    expect(data.course.sections[1].instructors).toEqual([{ id: '90002-0', name: 'Instructor Sample' }])
    expect(data.course.sections[3].meetings.map((m) => m.day)).toEqual([2, 4])
  })
  it('treats "None" as asynchronous only in the UNT Internet Course room', () => {
    document.body.innerHTML = grid.replaceAll('>UNT Internet Course<', '>NTDP F218<')
    expect(readCourse(document)!.course.sections[0]).toMatchObject({ timing: 'unknown', meetings: [] })
    document.body.innerHTML = grid.replaceAll('>UNT Internet Course<', '>UNT Internet Course<br />TBA<')
    expect(readCourse(document)!.course.sections[0].timing).toBe('unknown')
    // A shared component read differently in two rows makes the listing inconsistent.
    document.body.innerHTML = grid.replace('>UNT Internet Course<', '>NTDP F218<')
    expect(readCourse(document)).toBeNull()
  })
  it('ignores changed row counters and never saves a partially parsed bundle', () => {
    document.body.innerHTML = grid
      .replaceAll('win4div', 'win57div')
      .replaceAll('$294$$', '$902$$')
      .replace('Section 301', 'Bad 301')
    expect(readCourse(document)?.course.options).toEqual([
      ['90001', '90003'],
      ['90004', '90005'],
    ])
    expect(readOptions(document).unread).toBe(1)
    document.getElementById('TERM_VAL_TBL_DESCR')!.remove()
    expect(readCourse(document)).toBeNull()
  })
  it('reads seat states, unconfirmed times and multi-line fields', () => {
    document.body.innerHTML = states
    const { capture, unread } = readOptions(document)
    expect(unread).toBe(0)
    const sections = Object.fromEntries(capture!.course.sections.map((s) => [s.classNumber, s]))
    expect(sections['91001']).toMatchObject({
      status: 'Open',
      seats: 12,
      capacity: 40,
      timing: 'scheduled',
    })
    expect(sections['91001'].instructors.map((i) => i.name)).toEqual([
      'Instructor Sample',
      'Teacher Example',
    ])
    expect(sections['91001'].meetings).toEqual([
      { day: 2, start: 570, end: 650, room: 'NTDP B185', campus: 'Discovery Park' },
      { day: 4, start: 570, end: 650, room: 'NTDP B185', campus: 'Discovery Park' },
      { day: 5, start: 540, end: 650, room: 'GAB 105', campus: 'Denton' },
    ])
    expect(sections['91002']).toMatchObject({ status: 'Closed', seats: 0, capacity: 40 })
    expect(sections['91003']).toMatchObject({ status: 'Waitlist', seats: null, capacity: null })
    expect(sections['91004']).toMatchObject({ status: 'Closed', seats: null, capacity: null })
    expect(sections['91005']).toMatchObject({
      status: 'Open',
      timing: 'unknown',
      meetings: [],
      instructors: [],
    })
  })
  it('joins repeated field spans instead of reading only the first', () => {
    document.body.innerHTML = grid
    const span = document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_SCHED_L_1$134$$3')!
    const extra = span.cloneNode() as HTMLElement
    extra.id = 'SSR_CLSRCH_F_WK_SSR_MTG_SCHED_L_1$999$$3'
    extra.textContent = 'Friday 8:00AM to 9:00AM'
    span.after(extra)
    const section = readCourse(document)!.course.sections.find((s) => s.classNumber === '90004')!
    expect(section.meetings.map((m) => m.day)).toEqual([2, 4, 5])
    extra.textContent = 'Monday 8:00AM to 9:00AM'
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_LOC_LONG_1$3')!.innerHTML =
      'NTDP E264<br />NTDP F218'
    expect(
      readCourse(document)!.course.sections.find((s) => s.classNumber === '90004')!.meetings,
    ).toEqual([
      { day: 2, start: 640, end: 720, room: 'NTDP E264', campus: 'Discovery Park' },
      { day: 4, start: 640, end: 720, room: 'NTDP E264', campus: 'Discovery Park' },
      { day: 1, start: 480, end: 540, room: 'NTDP F218', campus: 'Discovery Park' },
    ])
  })
  it('handles noon, midnight and multiple patterns without guessing', () => {
    expect(
      meetings('Sunday 12:00AM to 12:30AM Tuesday Thursday 12:30PM to 1:50PM', 'FRLD 100').map(
        (m) => m.start,
      ),
    ).toEqual([0, 750, 750])
    expect(meetings('Monday10:00AM to 10:50AM', '')).toHaveLength(1)
    expect(meetings('Monday 10:00AM to 12:50PM and by appointment', '')).toEqual([])
    expect(meetings('Friday 15:00AM to 3:00PM', '')).toEqual([])
  })
  it('merges a repeated pattern on one campus, keeping each room, and rejects true overlaps', () => {
    const repeated = 'Monday 10:00AM to 10:50AM\nMonday 10:00AM to 10:50AM'
    expect(meetings(repeated, 'GAB 105\nGAB 110')).toEqual([
      { day: 1, start: 600, end: 650, room: 'GAB 105 / GAB 110', campus: 'Denton' },
    ])
    expect(meetings(repeated, 'GAB 105\nGAB 105')).toEqual([
      { day: 1, start: 600, end: 650, room: 'GAB 105', campus: 'Denton' },
    ])
    expect(
      meetings(repeated.replaceAll('Monday', 'Monday Wednesday'), 'XYZ 110\nABC 220').map((m) => [
        m.day,
        m.room,
        m.campus,
      ]),
    ).toEqual([
      [1, 'XYZ 110 / ABC 220', unverifiedCampus],
      [3, 'XYZ 110 / ABC 220', unverifiedCampus],
    ])
    const long = 'GAB ' + 'x'.repeat(60)
    expect(meetings(repeated, long + '\n' + long.replace('GAB', 'GAB 2'))).toEqual([])
    expect(meetings(repeated, 'GAB 105\nNTDP F218')).toEqual([])
    expect(meetings('Monday 10:00AM to 10:50AM\nMonday 10:30AM to 11:20AM', 'GAB 105')).toEqual([])
  })
  it('marks rooms outside the verified building list as an unverified campus', () => {
    const campus = (room: string) => meetings('Monday 10:00AM to 10:50AM', room)[0].campus
    expect(campus('XYZ 110')).toBe(unverifiedCampus)
    expect(campus('GAB 105')).toBe('Denton')
    expect(campus('UNT Internet Course')).toBeNull()
    expect(campus('TBA')).toBeNull()
    expect(campus('')).toBeNull()
  })
})
