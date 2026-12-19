import { describe, expect, it } from 'vitest'
import { clock, layout, place, range } from './calendar'
import { calendarFile } from './export'
import type { Choice } from './calendar'
import type { Term } from '../../shared/model'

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
