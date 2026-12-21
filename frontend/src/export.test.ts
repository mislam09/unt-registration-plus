import { expect, it } from 'vitest'
import { calendarFile, detailsDate, registrationNote } from './export'
import type { Choice } from './calendar'
import type { Term } from '../../shared/model'

const term = { id: 'test', kind: 'official', starts: '2027-01-11', ends: '2027-01-15' } as Term
const event = (code: string, component: string, room: string, classNumber = '1', id = term.id) =>
  calendarFile(
    [
      {
        course: { code },
        section: {
          component,
          number: '001',
          classNumber,
          meetings: [{ day: 1, start: 540, end: 590, room, campus: 'Denton' }],
        },
      } as Choice,
    ],
    { ...term, id },
  )
// Unfolds continuation lines so that each property can be read whole.
const property = (text: string, name: string) =>
  text
    .replaceAll('\r\n ', '')
    .split('\r\n')
    .find((line) => line.startsWith(name + ':'))

it('escapes every line break and drops control characters in text fields', () => {
  const text = event('ZZ\r1010', 'Lab\u0007\u0000', 'Room\r\nB\nC\rD E\tF; G, H\\I\u001b\u007f\u0085')
  expect(property(text, 'SUMMARY')).toBe('SUMMARY:ZZ\\n1010 · Lab 001')
  expect(property(text, 'LOCATION')).toBe('LOCATION:Room\\nB\\nC\\nD\\nE F\\; G\\, H\\\\I\\, Denton')
  // Every physical line ends in CRLF, so no bare carriage return or line feed remains.
  expect(text.replaceAll('\r\n', '')).not.toMatch(/[\0-\x1f\x7f-\x9f]/)
  expect(text.split('\r\n').filter((line) => line.startsWith('BEGIN:VEVENT'))).toHaveLength(1)
})

it('names the app as the producer of the calendar', () => {
  expect(property(event('ZZ 1010', 'Lecture', 'GAB 105'), 'PRODID')).toBe(
    'PRODID:-//UNT Registration Plus//Schedule//EN',
  )
})

it('keeps unique identifiers on one line without control characters', () => {
  const uid = property(event('ZZ 1010', 'Lecture', 'GAB 105', '9\r9', 'te\nst'), 'UID')
  expect(uid).toBe('UID:te\\nst-9\\n9-1-540@untplanner.local')
})

it('says what the class numbers are for and when the class details were last updated', () => {
  const real = { ...term, kind: 'public', collected: '2026-12-01' } as Term
  // The stored day is shown as it is in every time zone.
  expect(detailsDate(real)).toBe('December 1, 2026')
  expect(registrationNote(real)).toBe(
    'Register in myUNT with these class numbers. Class details last updated December 1, 2026.',
  )
  expect(registrationNote({ ...real, kind: 'synthetic' })).toBe(
    'This sample schedule uses fictional classes and class numbers.',
  )
})
