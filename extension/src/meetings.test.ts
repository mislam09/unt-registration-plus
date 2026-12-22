import { describe, expect, it } from 'vitest'
import { meetings } from './meetings'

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
