import { afterEach, expect, it, vi } from 'vitest'
import {
  calendarFile,
  classList,
  listedDates,
  longDate,
  registrationNote,
  savedTimes,
  updatedDate,
} from './export'
import type { Choice } from './calendar'
import type { Course, Section, Term } from '../../shared/model'
import { storageKey } from '../../shared/public'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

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

it('says what the class numbers are for and when a catalog was last updated', () => {
  // The catalog's day is shown as it is in every time zone.
  vi.stubEnv('TZ', 'America/Chicago')
  const catalog = { ...term, collected: '2026-12-01' } as Term
  expect(updatedDate(catalog)).toBe('December 1, 2026')
  expect(registrationNote(catalog)).toBe(
    'Register in myUNT with these class numbers. Class details last updated December 1, 2026.',
  )
  expect(registrationNote({ ...catalog, kind: 'synthetic' })).toBe(
    'This sample schedule uses fictional classes and class numbers.',
  )
})

it('dates each saved course by the day the student saved it', async () => {
  vi.stubEnv('TZ', 'America/Chicago')
  const listing = (code: string, classNumbers: string[], collected: string, term = '2027 Spring') => {
    const sections = classNumbers.map((classNumber, i) => ({
      classNumber,
      number: '00' + (i + 1),
      component: i ? 'Lab' : 'Lecture',
      mode: 'Online',
      status: 'Open',
      seats: null,
      capacity: null,
      timing: 'async',
      instructors: [],
      meetings: [],
    })) as Section[]
    const course: Course = {
      code,
      title: 'Test course',
      credits: 3,
      description: '',
      prerequisites: '',
      corequisites: '',
      sections,
      options: [classNumbers],
      matches: [],
    }
    return { term, course, collected }
  }
  // Saved weeks apart, the newer one in the evening, when it is already the next day in UTC.
  const old = listing('ZZ 1010', ['90001', '90002'], '2026-10-01T15:00:00.000Z')
  const evening = listing('ZZ 1020', ['90101'], '2026-12-22T01:30:00.000Z')
  const other = listing('ZZ 1010', ['80001'], '2026-12-22T02:00:00.000Z', '2027 Fall')
  const all = Object.fromEntries([old, evening, other].map((l) => [storageKey(l), l]))
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  vi.stubGlobal('chrome', { storage: { local: { get: async () => all } } })

  const spring = {
    id: 'public-2027-Spring',
    kind: 'public',
    label: 'Spring 2027 · myUNT',
    source: 'Saved myUNT listings',
    collected: '2026-12-22',
  } as Term
  const saved = await savedTimes(spring)
  // The newest comes first, for the about dialog.
  expect(Object.entries(saved)).toEqual([
    ['ZZ 1020', evening.collected],
    ['ZZ 1010', old.collected],
  ])
  expect(longDate(evening.collected)).toBe('December 21, 2026')

  const items = [old, evening].flatMap(({ course }) =>
    course.sections.map((section) => ({ course, section }) as Choice),
  )
  expect(listedDates(items, saved)).toEqual(['Saved October 1, 2026', '', 'Saved December 21, 2026'])
  expect(classList(items, spring, saved).split('\n')).toEqual([
    'Spring 2027 · myUNT · Saved myUNT listings',
    'Register in myUNT with these class numbers.',
    'ZZ 1010 · 3 credits · Lecture · 001 · #90001 · Asynchronous · Saved October 1, 2026',
    'ZZ 1010 · Lab · 002 · #90002 · Asynchronous',
    'ZZ 1020 · 3 credits · Lecture · 001 · #90101 · Asynchronous · Saved December 21, 2026',
  ])
})

it('gives a catalog term no saved dates', async () => {
  vi.stubGlobal('location', { protocol: 'https:' })
  expect(await savedTimes({ ...term, kind: 'official' })).toEqual({})
  expect(listedDates([{ course: { code: 'ZZ 1010' } } as Choice])).toEqual([''])
})
