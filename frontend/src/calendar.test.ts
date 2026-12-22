import { describe, expect, it } from 'vitest'
import {
  classDays,
  clock,
  layout,
  numericDates,
  partialDates,
  partTerm,
  place,
  range,
  sectionDates,
} from './calendar'
import { calendarFile, calendarReady, classList } from './export'
import { times } from './Week'
import type { Choice } from './calendar'
import type { Course, Meeting, Section, Term } from '../../shared/model'

describe('weekly positioning', () => {
  it('assigns overlapping meetings separate lanes, then reuses the available width', () => {
    const events = place(
      [
        [540, 610],
        [560, 600],
        [570, 580],
        [610, 660],
      ].map(([start, end]) => ({ start, end, day: 1 })),
    )
    expect(events.map((e) => [e.lane, e.columns])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [0, 1],
    ])
  })
  it('extends the week in both dimensions', () => {
    const view = layout([], [{ day: 7, start: 370, end: 1280 }])
    expect(view.columns[6].label).toEqual('Sunday')
    expect([view.start, view.end]).toEqual([360, 1320])
  })
  it('formats noon and midnight', () => {
    expect(clock(0)).toBe('12:00 AM')
    expect(clock(1440)).toBe('12:00 AM')
    expect(range({ start: 690, end: 765 })).toBe('11:30 AM–12:45 PM')
  })
  it('exports local wall times through a daylight-saving transition', () => {
    const text = calendarFile(
      [
        {
          course: { code: 'CSCE 1030' },
          section: {
            component: 'Lab',
            number: '001',
            classNumber: '34',
            meetings: [{ day: 2, start: 600, end: 660, room: 'A, B' }],
          },
        } as Choice,
      ],
      { id: 'test', kind: 'synthetic', starts: '2027-03-08', ends: '2027-03-22' } as Term,
    )
    expect(text).toContain('DTSTART;TZID=America/Chicago:20270309T100000')
    expect(text).toContain('COUNT=2;BYDAY=TU')
    expect(text).toContain('[Demo]')
    expect(text).toContain('LOCATION:A\\, B')
  })
})

describe('part-of-term meetings', () => {
  const term = {
    id: 'test',
    kind: 'official',
    label: 'Spring 2027',
    source: 'Test catalog',
    starts: '2027-01-11',
    ends: '2027-05-07',
    collected: '2026-12-19',
  } as Term
  const first = { starts: '2027-01-11', ends: '2027-03-05' },
    second = { starts: '2027-03-08', ends: '2027-05-07' },
    whole = { starts: null, ends: null }
  const meeting = (day: number, start: number, end: number, dates: object) =>
    ({ day, start, end, campus: null, room: null, ...dates }) as Meeting
  const choice = (code: string, number: string, meetings: Meeting[]) =>
    ({
      course: { code } as Course,
      section: { component: 'Lecture', number, classNumber: number, meetings } as Section,
      color: 0,
    }) as Choice
  const eight = choice('ZZ 1010', '081', [meeting(2, 600, 710, first), meeting(4, 600, 710, first)])
  const later = choice('ZZ 1020', '082', [meeting(2, 630, 710, second), meeting(4, 780, 830, second)])
  const full = choice('ZZ 1030', '001', [meeting(5, 540, 590, whole)])

  it('shows dates only for meetings that do not span the term', () => {
    expect(partialDates(whole, term)).toBe('')
    expect(partialDates({} as Meeting, term)).toBe('')
    expect(partialDates({ starts: term.starts, ends: term.ends }, term)).toBe('')
    expect(partialDates(first, term)).toBe('Jan 11 – Mar 5')
    expect(numericDates(first, term)).toBe('1/11–3/5')
    expect(numericDates({ starts: '2027-10-05', ends: '2027-12-17' }, term)).toBe('10/5–12/17')
    expect(numericDates(whole, term)).toBe('')
    expect(numericDates({ starts: term.starts, ends: term.ends }, term)).toBe('')
    expect(partialDates({ starts: '2027-01-11', ends: '2027-05-07' }, { starts: '', ends: '' })).toBe(
      'Jan 11 – May 7',
    )
    expect(times(eight.section, term)).toBe('Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5')
    expect(times(later.section, term)).toBe(
      'Tue · 10:30–11:50 AM · Mar 8 – May 7 • Thu · 1:00–1:50 PM · Mar 8 – May 7',
    )
    expect(times(full.section, term)).toBe('Fri · 9:00–9:50 AM')
    const mixed = { meetings: [...eight.section.meetings, ...later.section.meetings] } as Section
    expect(sectionDates(mixed, term)).toBe('Jan 11 – Mar 5, Mar 8 – May 7')
    expect(sectionDates(full.section, term)).toBe('')
  })
  it('shows the dates of a class without set times', () => {
    const winter = { starts: '2026-12-14', ends: '2027-01-08' }
    const held = (timing: Section['timing'], dates: object = winter): Choice => ({
      ...choice('ZZ 1060', '410', []),
      section: { ...choice('ZZ 1060', '410', []).section, timing, ...dates },
    })
    expect(times(held('async').section, term)).toBe('Asynchronous · Dec 14 – Jan 8')
    expect(times(held('arranged').section, term)).toBe('No set time · Dec 14 – Jan 8')
    expect(times(held('unknown').section, term)).toBe('Time unconfirmed · Dec 14 – Jan 8')
    expect(sectionDates(held('async').section, term)).toBe('Dec 14 – Jan 8')
    // One that runs all term, or whose dates nobody gave, needs none.
    const { starts, ends } = term
    expect(times(held('async', { starts, ends }).section, term)).toBe('Asynchronous')
    expect(times(held('arranged', {}).section, term)).toBe('No set time')
    expect(classList([held('async')], term).split('\n')[2]).toBe(
      'ZZ 1060 · Lecture 410 · #410 · Asynchronous · Dec 14 – Jan 8',
    )
  })
  it('marks plans whose figures the scheduler averages over the term', () => {
    expect(partTerm([full, eight], term)).toBe(true)
    expect(partTerm([later], term)).toBe(true)
    expect(partTerm([full], term)).toBe(false)
    expect(partTerm([], term)).toBe(false)
    const spanning = choice('ZZ 1040', '002', [
      meeting(1, 540, 590, { starts: term.starts, ends: term.ends }),
    ])
    expect(partTerm([full, spanning], term)).toBe(false)
    const async = choice('ZZ 1050', '003', [])
    expect(partTerm([async], term)).toBe(false)
  })
  it('counts the weekdays a plan meets in any part of the term', () => {
    expect(classDays([eight])).toBe(2)
    expect(classDays([eight, later])).toBe(2)
    expect(classDays([eight, later, full])).toBe(3)
    expect(classDays([choice('ZZ 1050', '003', [])])).toBe(0)
  })
  it('places meetings in different parts of the term side by side when their times overlap', () => {
    const tuesday = layout([eight, later], []).columns[1].events
    expect(tuesday.map((e) => [e.choice?.course.code, e.lane, e.columns])).toEqual([
      ['ZZ 1010', 0, 2],
      ['ZZ 1020', 1, 2],
    ])
  })
  it('exports each meeting through its own dates and lists them in the course list', () => {
    const text = calendarFile([eight, later, full], term)
    expect(text).toContain('DTSTART;TZID=America/Chicago:20270112T100000')
    expect(text).toContain('COUNT=8;BYDAY=TU')
    expect(text).toContain('DTSTART;TZID=America/Chicago:20270311T130000')
    expect(text).toContain('COUNT=9;BYDAY=TH')
    expect(text).toContain('DTSTART;TZID=America/Chicago:20270115T090000')
    expect(text).toContain('COUNT=17;BYDAY=FR')
    expect(classList([eight, full], term).split('\n')).toEqual([
      'Spring 2027 · Test catalog',
      'Register in myUNT with these class numbers. Class details last updated December 19, 2026.',
      'ZZ 1010 · Lecture 081 · #081 · Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5',
      'ZZ 1030 · Lecture 001 · #001 · Fri · 9:00–9:50 AM',
    ])
  })
  it('labels the course list of the demo catalog as fictional', () => {
    expect(classList([full], { ...term, kind: 'synthetic' }).split('\n')).toEqual([
      'Spring 2027 · Test catalog',
      'This sample schedule uses fictional classes and class numbers.',
      'ZZ 1030 · Lecture 001 · #001 · Fri · 9:00–9:50 AM',
    ])
  })
  it("offers a calendar file when every chosen meeting has dates, its own or the term's", () => {
    const captured = { ...term, kind: 'public', starts: '', ends: '' } as Term
    expect(calendarReady([eight, later, full], term)).toBe(true)
    // A captured term without dates still exports a schedule whose meetings carry their own.
    expect(calendarReady([eight, later], captured)).toBe(true)
    expect(calendarReady([eight, full], captured)).toBe(false)
    const online = choice('ZZ 1040', '400', [])
    expect(calendarReady([online], term)).toBe(false)
    expect(calendarReady([online, eight], captured)).toBe(true)
  })
})
