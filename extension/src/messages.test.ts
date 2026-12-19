// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { accepts, gradeDetails, gradeSummary, supported, validMessage } from './messages'
import { readCourse } from './parser'
import grid from '../fixtures/class-options.html?raw'
import type { History } from '../../shared/model'

it('limits adapters to known PeopleSoft search pages', () => {
  const url = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  expect(supported(url)).toBe(true)
  expect(supported(url.replace('ps_4', 'ps'))).toBe(true)
  expect(supported(url.replace('my.unt.edu', 'my.unt.edu.example.com'))).toBe(false)
  expect(supported(url.replace('MD_SP', 'ENROLL'))).toBe(false)
})
it('rejects unexpected commands and invalid identifiers', () => {
  expect(validMessage({ type: 'history', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'history', code: 'https://example.org' })).toBe(false)
  expect(validMessage({ type: 'save', capture: {} })).toBe(false)
  expect(validMessage({ type: 'unknown' })).toBe(false)
  expect(validMessage(null)).toBe(false)
  expect(validMessage({ type: 'open' })).toBe(true)
  expect(validMessage({ type: 'open', term: '2027 Spring', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'open', term: ['2027 Spring'] })).toBe(false)
  expect(validMessage({ type: 'saved', term: '2027 Spring', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'saved', code: 'CSCE 1030' })).toBe(false)
  expect(validMessage({ type: 'saved', term: '2027 Spring', code: 'listing:x' })).toBe(false)
})

describe('saved listings', () => {
  document.body.innerHTML = grid
  const capture = readCourse(document)!
  const course = capture.course
  const section = course.sections[1]
  const variants: [string, unknown][] = [
    ['missing collection time', { ...capture, collected: undefined }],
    ['unparseable collection time', { ...capture, collected: '2027-13-45T99:00:00Z' }],
    ['long title', { ...capture, course: { ...course, title: 'x'.repeat(161) } }],
    ['non-string option', { ...capture, course: { ...course, options: [[5]] } }],
    ['option with unknown section', { ...capture, course: { ...course, options: [['99999']] } }],
    ['repeated section', { ...capture, course: { ...course, sections: [section, section] } }],
    [
      'invalid day',
      { ...capture, course: { ...course, sections: [{ ...section, meetings: [{ day: 'x' }] }] } },
    ],
    [
      'reversed meeting',
      {
        ...capture,
        course: {
          ...course,
          sections: [{ ...section, meetings: [{ ...section.meetings[0], end: 0 }] }],
        },
      },
    ],
    [
      'scheduled without meetings',
      { ...capture, course: { ...course, sections: [{ ...section, meetings: [] }] } },
    ],
    [
      'unknown status',
      { ...capture, course: { ...course, sections: [{ ...section, status: 'Full' }] } },
    ],
    [
      'missing instructors',
      { ...capture, course: { ...course, sections: [{ ...section, instructors: null }] } },
    ],
  ]
  it('accepts a parsed listing', () => {
    expect(validMessage({ type: 'save', capture })).toBe(true)
  })
  it.each(variants)('rejects a %s', (_, value) => {
    expect(validMessage({ type: 'save', capture: value })).toBe(false)
  })
})

it('accepts commands only from the popup and top frames of supported pages', () => {
  const id = 'extension-id'
  const popup = 'chrome-extension://extension-id/popup.html'
  const page = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'
  expect(accepts({ id, url: popup }, id, popup)).toBe(true)
  expect(accepts({ id, url: page, frameId: 0 }, id, popup)).toBe(true)
  expect(accepts({ id: 'other', url: page, frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page, frameId: 3 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page.replace('CLSRCH_ES', 'ENROLL'), frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: 'chrome-extension://extension-id/index.html' }, id, popup)).toBe(false)
  expect(accepts({ id }, id, popup)).toBe(false)
})

it('summarizes the newest period and grading convention only', () => {
  const row = (period: string, convention: string, counts: Record<string, number>): History => ({
    period,
    instructor: 'Sample',
    source: 'Public grade records',
    url: '',
    convention,
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  const grades = gradeDetails([
    row('2018 Fall', 'Letter grades', { A: 30, B: 10 }),
    row('2018 Fall', 'Letter grades', { A: 10, F: 50 }),
    row('2018 Fall', 'Pass/fail', { A: 100 }),
    row('2017 Fall', 'Letter grades', { A: 100 }),
  ])
  expect(grades).toEqual({
    period: '2018 Fall',
    first: '2017 Fall',
    sample: 100,
    source: 'Public grade records',
    shares: [
      ['A', 40],
      ['B', 10],
      ['F', 50],
    ],
  })
  expect(gradeSummary(grades)).toBe('2018 Fall · A grades 40.0% of 100 outcomes · Public grade records')
  expect(gradeDetails([])).toBeNull()
  expect(gradeDetails([row('2018 Fall', 'Letter grades', {})])).toBeNull()
  expect(gradeSummary(null)).toBe('No verified grade history.')
})
