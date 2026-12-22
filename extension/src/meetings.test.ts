import { describe, expect, it } from 'vitest'
import { datedMeetings, meetings, repeats, sameWeek } from './meetings'
import { validDates } from '../../shared/public'

const term = '01/11/2027 - 05/07/2027'
const all = { starts: '2027-01-11', ends: '2027-05-07' }
const times = (schedule: string, location = '', dates = '') =>
  meetings(schedule, location, dates).map((m) => [m.day, m.start, m.end, m.room])

describe('the patterns of a class', () => {
  it('keeps the times of a class when one of its days has none', () => {
    // The first Thursday has no time, so the second room belongs to the one that has.
    const schedule = 'Thursday\nThursday\n5:30PM to 6:50PM'
    expect(meetings(schedule, 'SAGE 331\nSAGE 333', term)).toEqual([
      { day: 4, start: 1050, end: 1130, room: 'SAGE 333', campus: 'Denton', ...all },
    ])
    // The days without a time are none of the other pattern's, also with one room for both.
    expect(times('Monday\nThursday\n5:30PM to 6:50PM', 'SAGE 331')).toEqual([
      [4, 1050, 1130, 'SAGE 331'],
    ])
    expect(times('Thursday\n5:30PM to 6:50PM\nMonday', 'SAGE 333\nSAGE 331')).toEqual([
      [4, 1050, 1130, 'SAGE 333'],
    ])
    for (const none of ['None', 'TBA', 'To be Announced'])
      expect(times(none + '\nThursday\n5:30PM to 6:50PM', 'TBA\nSAGE 333'), none).toEqual([
        [4, 1050, 1130, 'SAGE 333'],
      ])
  })

  it('reads no times from days alone or from text that it does not know', () => {
    for (const schedule of [
      'Thursday',
      'None',
      'TBA',
      '',
      'Someday\n5:30PM to 6:50PM',
      '5:30PM to 6:50PM',
      'Thursday\n5:30PM to 6:50PM\n7:00PM to 8:00PM',
    ])
      expect(meetings(schedule, 'SAGE 331', term), schedule).toEqual([])
  })

  it('joins patterns of one class at one time into a meeting that covers them', () => {
    const schedule = [
      'Friday\n4:45PM to 5:30PM',
      'Friday\n4:45PM to 5:45PM',
      'Friday\n4:45PM to 5:45PM',
    ].join('\n')
    const location = 'No Facility Assigned\nSAGE 331\nSAGE 331'
    expect(meetings(schedule, location, term)).toEqual([
      { day: 5, start: 1005, end: 1065, room: 'SAGE 331', campus: 'Denton', ...all },
    ])
    // The first two meet only through the third.
    expect(
      times('Monday 9:00AM to 9:50AM\nMonday 11:00AM to 11:50AM\nMonday 9:30AM to 11:30AM', 'GAB 105'),
    ).toEqual([[1, 540, 710, 'GAB 105']])
    // Patterns that follow each other stay two meetings.
    expect(times('Monday 9:00AM to 9:50AM\nMonday 9:50AM to 10:40AM', 'GAB 105')).toHaveLength(2)
  })

  it('has neither a room nor a campus while no facility is assigned', () => {
    const [meeting] = meetings('Friday\n3:20PM to 4:40PM', 'No Facility Assigned', term)
    expect(meeting).toMatchObject({ room: null, campus: null, start: 920, end: 1000 })
  })
})

const weekend = 'Saturday Sunday\n8:00AM to 11:20AM'
const weekends = [weekend, weekend, weekend, weekend].join('\n')
const rooms = Array<string>(4).fill('FRLD 458').join('\n')
const row = (
  dates: string,
  days = 'Saturday Sunday',
  time = '8:00AM to 11:20AM',
  room = 'FRLD 458',
) => ({
  dates,
  days,
  time,
  room,
})

describe('a class with dates of its own', () => {
  it('is one that has a pattern more than once in its dates', () => {
    expect(repeats(weekends, rooms, term)).toBe(true)
    expect(repeats(weekend, 'FRLD 458', term)).toBe(false)
    // Another room, or another range of dates, tells two patterns apart.
    expect(repeats(weekend + '\n' + weekend, 'FRLD 458\nFRLD 460', term)).toBe(false)
    const halves = '01/11/2027 - 03/05/2027\n03/15/2027 - 05/07/2027'
    expect(repeats(weekend + '\n' + weekend, 'FRLD 458', halves)).toBe(false)
    expect(repeats('Thursday\nThursday\n5:30PM to 6:50PM', 'SAGE 331\nSAGE 333', term)).toBe(false)
  })

  it('meets on the dates in its class detail', () => {
    const dates = [
      ['2027-01-30', '2027-01-31'],
      ['2027-02-27', '2027-02-28'],
      ['2027-03-20', '2027-03-21'],
      ['2027-04-24', '2027-04-25'],
    ]
    const read = datedMeetings([
      row('01/30/2027 - 01/31/2027'),
      row('02/27/2027 - 02/28/2027'),
      row('03/20/2027 - 03/21/2027'),
      row('04/24/2027 - 04/25/2027'),
    ])!
    expect(read.map((m) => [m.day, m.starts, m.ends])).toEqual(
      [6, 7].flatMap((day) => dates.map(([starts, ends]) => [day, starts, ends])),
    )
    expect(read.every(validDates)).toBe(true)
    expect(sameWeek(read, meetings(weekends, rooms, term))).toBe(true)
    expect(sameWeek(read, meetings(weekends, rooms.replaceAll('458', '460'), term))).toBe(false)
  })

  it('has one meeting on a date that two rows cover', () => {
    const rows = [
      row('01/11/2027 - 03/05/2027', 'Friday', '4:45PM to 5:30PM', 'No Facility Assigned'),
      row('02/26/2027 - 02/26/2027', 'Friday', '4:45PM to 5:45PM', 'SAGE 331'),
      row('03/05/2027 - 03/05/2027', 'Friday', '4:45PM to 5:45PM', 'SAGE 331'),
    ]
    const read = datedMeetings(rows)!
    expect(read.map((m) => [m.end, m.room, m.starts, m.ends])).toEqual([
      [1050, null, '2027-01-15', '2027-02-19'],
      [1065, 'SAGE 331', '2027-02-26', '2027-03-05'],
    ])
    const grid = rows.map((r) => r.days + '\n' + r.time).join('\n')
    const location = rows.map((r) => r.room).join('\n')
    expect(sameWeek(read, meetings(grid, location, '01/11/2027 - 03/05/2027'))).toBe(true)
  })

  it('has the week of its class detail in whatever order the two list its rooms', () => {
    const saturday = (dates: string, room: string) => row(dates, 'Saturday', '8:00AM to 11:20AM', room)
    const [january, february] = ['01/30/2027 - 01/30/2027', '02/27/2027 - 02/27/2027']
    const schedule = Array<string>(3).fill('Saturday\n8:00AM to 11:20AM').join('\n')
    const grid = meetings(schedule, 'FRLD 458\nFRLD 458\nFRLD 460', term)
    expect(grid.map((m) => m.room)).toEqual(['FRLD 458 / FRLD 460'])
    const read = (march: string, ...before: string[]) =>
      datedMeetings([
        saturday(january, before[0]),
        saturday(february, before[1]),
        saturday('03/20/2027 - 03/20/2027', march),
      ])!
    expect(sameWeek(grid, read('FRLD 460', 'FRLD 458', 'FRLD 458'))).toBe(true)
    expect(sameWeek(grid, read('FRLD 458', 'FRLD 460', 'FRLD 458'))).toBe(true)
    expect(sameWeek(grid, read('FRLD 458', 'FRLD 458', 'FRLD 458'))).toBe(false)
    expect(sameWeek(grid, read('FRLD 458', 'FRLD 462', 'FRLD 458'))).toBe(false)
  })

  it('leaves out rows without a time and reads nothing from ones it cannot date', () => {
    const timed = row(term, 'Thursday', '5:30PM to 6:50PM', 'SAGE 333')
    expect(datedMeetings([row(term, 'Thursday', 'None', 'SAGE 331'), timed])).toHaveLength(1)
    expect(datedMeetings([timed, timed])).toHaveLength(1)
    expect(datedMeetings([row(term, 'None', 'None', 'None')])).toBeNull()
    expect(datedMeetings([])).toBeNull()
    for (const dates of ['', 'TBA', '02/30/2027 - 03/01/2027', '01/11/2027 - 01/12/2027'])
      expect(datedMeetings([timed, row(dates)]), dates).toBeNull()
    expect(datedMeetings([timed, row(term, 'Someday')])).toBeNull()
    // Two campuses at one time on one date.
    expect(datedMeetings([timed, row(term, 'Thursday', '6:00PM to 7:00PM', 'NTDP F218')])).toBeNull()
  })
})
