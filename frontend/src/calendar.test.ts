import { describe, expect, it } from 'vitest'
import {
  classDays,
  clock,
  layout,
  numericDates,
  outsideTerm,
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
    expect(text).toContain('SUMMARY:CSCE 1030 · Lab 001')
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
  it('shortens the dates of a weekend and of a single day', () => {
    const weekend = { starts: '2027-01-30', ends: '2027-01-31' }
    expect(partialDates(weekend, term)).toBe('Jan 30 – 31')
    expect(numericDates(weekend, term)).toBe('1/30–1/31')
    const day = { starts: '2027-02-26', ends: '2027-02-26' }
    expect(partialDates(day, term)).toBe('Feb 26')
    expect(numericDates(day, term)).toBe('2/26')
  })
  it('shows the dates of a class without set times', () => {
    const winter = { starts: '2026-12-14', ends: '2027-01-08' }
    const held = (timing: Section['timing'], dates: object = winter): Choice => ({
      ...choice('ZZ 1060', '410', []),
      section: { ...choice('ZZ 1060', '410', []).section, timing, ...dates },
    })
    expect(times(held('async').section, term)).toBe('No set times · Dec 14 – Jan 8')
    expect(times(held('arranged').section, term)).toBe('No set times · Dec 14 – Jan 8')
    expect(times(held('unknown').section, term)).toBe('Time to be announced · Dec 14 – Jan 8')
    expect(sectionDates(held('async').section, term)).toBe('Dec 14 – Jan 8')
    // One that runs all term, or whose dates nobody gave, needs none.
    const { starts, ends } = term
    expect(times(held('async', { starts, ends }).section, term)).toBe('No set times')
    expect(times(held('arranged', {}).section, term)).toBe('No set times')
    expect(classList([held('async')], term).split('\n')[2]).toBe(
      'ZZ 1060 · Lecture 410 · #410 · No set times · Dec 14 – Jan 8',
    )
  })
  it('names a campus away from the main one in the list of classes', () => {
    const frisco = choice('ZZ 1070', '501', [meeting(2, 600, 710, { ...whole, campus: 'Frisco' })])
    expect(classList([frisco], term).split('\n')[2]).toBe(
      'ZZ 1070 · Lecture 501 · #501 · Tue · 10:00–11:50 AM · Frisco',
    )
  })
  it('tells a class before or after the term from one that is held in it', () => {
    const winter = { starts: '2026-12-14', ends: '2027-01-08' }
    expect(outsideTerm(winter, term)).toBe(true)
    expect(outsideTerm({ starts: '2027-05-10', ends: '2027-05-28' }, term)).toBe(true)
    for (const dates of [first, second, whole, {}, { starts: '2026-12-14', ends: term.starts }])
      expect(outsideTerm(dates, term), JSON.stringify(dates)).toBe(false)
    // Saved courses are planned as saved, whatever their dates are.
    expect(outsideTerm(winter, { ...term, kind: 'public' })).toBe(false)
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
      'Copy these class numbers and add them to your cart in myUNT. Seats as of December 19, 2026.',
      'ZZ 1010 · Lecture 081 · #081 · Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5',
      'ZZ 1030 · Lecture 001 · #001 · Fri · 9:00–9:50 AM',
    ])
  })
  describe('of a class that meets on dates of its own', () => {
    const own = (detailDates: 'read' | 'unread', meetings: Meeting[]): Choice => {
      const one = choice('ZZ 6010', '501', meetings)
      return { ...one, section: { ...one.section, detailDates } }
    }
    const dates = [
      { starts: '2027-01-30', ends: '2027-01-31' },
      { starts: '2027-02-27', ends: '2027-02-28' },
      { starts: '2027-04-24', ends: '2027-04-25' },
    ]
    const read = own(
      'read',
      [6, 7].flatMap((day) => dates.map((held) => meeting(day, 480, 680, held))),
    )
    const unread = own(
      'unread',
      [6, 7].map((day) => meeting(day, 480, 680, { starts: term.starts, ends: term.ends })),
    )

    it('list each of them once', () => {
      expect(times(read.section, term)).toBe(
        'Sat / Sun · 8:00–11:20 AM · Jan 30 – 31, Feb 27 – 28, Apr 24 – 25',
      )
      expect(times(unread.section, term)).toBe('Sat / Sun · 8:00–11:20 AM · Dates in class details')
      expect(sectionDates(unread.section, term)).toBe('Dates in class details')
    })
    it('are in order of date when each day of the week has a row for each date', () => {
      const held = (day: number, ...on: string[]) =>
        on.map((date) => meeting(day, 480, 680, { starts: '2027-' + date, ends: '2027-' + date }))
      const { section } = own('read', [
        ...held(5, '01-29', '02-26', '03-19'),
        ...held(6, '01-30', '02-27', '03-20'),
      ])
      expect(sectionDates(section, term)).toBe('Jan 29, Jan 30, Feb 26, Feb 27, Mar 19, Mar 20')
    })
    it('share one event for each day of the week', () => {
      const [saturday, sunday] = layout([read], []).columns.slice(5)
      expect(saturday.events).toHaveLength(1)
      expect(saturday.events[0].meetings!.map((m) => partialDates(m, term))).toEqual([
        'Jan 30',
        'Feb 27',
        'Apr 24',
      ])
      expect(sunday.events[0].meetings!.map((m) => m.starts)).toEqual([
        '2027-01-31',
        '2027-02-28',
        '2027-04-25',
      ])
      // Meetings of other lengths or in other rooms keep an event each.
      const longer = own('read', [
        meeting(5, 1005, 1050, { starts: '2027-01-15', ends: '2027-02-19' }),
        meeting(5, 1005, 1065, { starts: '2027-02-26', ends: '2027-03-05' }),
      ])
      expect(layout([longer], []).columns[4].events.map((e) => [e.end, e.meetings!.length])).toEqual([
        [1065, 1],
        [1050, 1],
      ])
    })
    it('are the only ones in the calendar file, each with an id of its own', () => {
      const lines = calendarFile([read], term).split('\r\n')
      const starting = (start: string) => lines.filter((line) => line.startsWith(start))
      expect(starting('DTSTART;TZID').map((line) => line.split(':')[1])).toEqual([
        '20270130T080000',
        '20270227T080000',
        '20270424T080000',
        '20270131T080000',
        '20270228T080000',
        '20270425T080000',
      ])
      expect(starting('RRULE:FREQ=WEEKLY').every((line) => line.includes('COUNT=1;'))).toBe(true)
      const ids = starting('UID:')
      expect(new Set(ids).size).toBe(6)
      expect(ids[0]).toBe('UID:test-501-6-480-2027-01-30@untplanner.local')
    })
    it('stay out of the calendar file until they are known', () => {
      const text = calendarFile([unread, eight], term)
      expect(text).not.toContain('ZZ 6010')
      expect(text).toContain('ZZ 1010')
      expect(calendarReady([unread, eight], term)).toBe(true)
      expect(calendarReady([unread], term)).toBe(false)
      expect(calendarReady([read], term)).toBe(true)
    })
  })
  it('names the catalog and the day of its seats in the course list, whatever the kind of term', () => {
    for (const kind of ['official', 'synthetic'] as const)
      expect(classList([full], { ...term, kind }).split('\n')).toEqual([
        'Spring 2027 · Test catalog',
        'Copy these class numbers and add them to your cart in myUNT. Seats as of December 19, 2026.',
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
