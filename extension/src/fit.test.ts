import { expect, it } from 'vitest'
import type { Meeting, Section } from '../../shared/model'
import type { Capture } from '../../shared/public'
import { fitsOf, fitText } from './fit'

type Times = Partial<Meeting>[] | 'async' | 'unknown'

/** A listing whose every option is one class with these meetings. */
function listing(code: string, ...options: Times[]): Capture {
  const sections = options.map((times, i): Section => {
    const scheduled = typeof times !== 'string'
    return {
      classNumber: String(i + 1),
      number: String(i + 1),
      component: 'Lecture',
      mode: 'In person',
      status: 'Open',
      seats: 1,
      capacity: 2,
      timing: scheduled ? 'scheduled' : times,
      meetings: scheduled
        ? times.map((meeting) => ({
            day: 1,
            start: 600,
            end: 650,
            room: 'GAB 105',
            campus: null,
            starts: null,
            ends: null,
            ...meeting,
          }))
        : [],
      instructors: [],
    }
  })
  const course = {
    code,
    title: 'Sample',
    credits: 3,
    description: '',
    prerequisites: '',
    corequisites: '',
    matches: [],
    sections,
    options: sections.map((s) => [s.classNumber]),
  }
  return { version: 1, term: '2027 Spring', collected: '2026-12-20T00:00:00.000Z', course }
}

/** What the page says about one option beside these saved courses. */
const text = (times: Times, ...others: Capture[]) =>
  fitText(fitsOf(listing('CSCE 1030', times), others)[0]).text

it('says nothing without another saved course', () => {
  expect(text([{}])).toBe('')
  expect(fitText(undefined)).toEqual({ text: '', whole: '', clash: false })
})

it('compares days and times', () => {
  const math = listing('MATH 1710', [{ start: 640, end: 700 }])
  expect(text([{}], math)).toBe('Overlaps MATH 1710')
  expect(text([{ day: 2 }], math)).toBe('Fits your saved courses')
  // A class that starts as the other ends leaves no time between them, and does not overlap.
  expect(text([{ end: 640 }], math)).toBe('Fits your saved courses')
  expect(text('async', math)).toBe('Fits your saved courses')
})

it('tells a course that always overlaps from one that sometimes does', () => {
  const math = listing('MATH 1710', [{}], [{ day: 2 }])
  expect(text([{}], math)).toBe('Overlaps some MATH 1710 options')
  expect(text([{}, { day: 2 }], math)).toBe('Overlaps MATH 1710')
  const answer = fitText(
    fitsOf(listing('CSCE 1030', [{}]), [
      math,
      listing('PHYS 1710', [{}]),
      listing('ENGL 1310', [{}]),
      listing('HIST 2610', [{}]),
    ])[0],
  )
  expect(answer).toEqual({
    text: 'Overlaps PHYS 1710 and 2 more',
    whole: 'Overlaps PHYS 1710, ENGL 1310 and HIST 2610. Overlaps some MATH 1710 options',
    clash: true,
  })
})

it('compares only the dates that two classes share', () => {
  const dates = (starts: string, ends: string) => ({ starts, ends })
  const first = listing('MATH 1710', [dates('2027-01-11', '2027-03-05')])
  expect(text([dates('2027-03-08', '2027-05-07')], first)).toBe('Fits your saved courses')
  expect(text([dates('2027-01-11', '2027-05-07')], first)).toBe('Overlaps MATH 1710')
  expect(text([{}], first)).toBe('Overlaps MATH 1710')
  // The shared days run from Tuesday to Friday, so a Monday class never meets the other one.
  expect(text([dates('2027-03-02', '2027-05-07')], first)).toBe('Fits your saved courses')
})

it('says what it can about classes without set times', () => {
  expect(text('unknown', listing('MATH 1710', [{}]))).toBe('')
  expect(text([{}], listing('MATH 1710', 'unknown'))).toBe('Fits saved classes with set times')
  expect(text([{}], listing('MATH 1710', 'unknown', [{}]))).toBe('Overlaps some MATH 1710 options')
})

it('names all courses where they fit on two lines of a cell, and counts them where they do not', () => {
  const fit = (overlaps: string[], some: string[]) => fitText({ overlaps, some, unsure: false }).text
  expect(fit([], ['MATH 1710', 'ENGL 1310'])).toBe('Overlaps some MATH 1710 and ENGL 1310 options')
  expect(fit(['MATH 1710'], ['ENGL 1310'])).toBe('Overlaps MATH 1710. Overlaps some ENGL 1310 options')
  expect(fit([], ['MATH 1710', 'ENGL 1310', 'HIST 2610', 'PHYS 1710'])).toBe(
    'Overlaps some options of 4 courses',
  )
  expect(fit(['MATH 1710'], ['ENGL 1310', 'HIST 2610', 'PHYS 1710'])).toBe('Overlaps MATH 1710')
})
