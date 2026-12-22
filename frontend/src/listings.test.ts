import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Course, Term } from '../../shared/model'
import {
  byTerm,
  choice,
  leftOut,
  newest,
  openingTerm,
  optionCount,
  savedDate,
  savedTerm,
} from './listings'

const course = (code: string) => ({ code, sections: [], options: [] }) as unknown as Course
const capture = (term: string, code: string, collected: string) => ({
  term,
  course: course(code),
  collected,
})

it('groups listings by term, the newest saved first, with the time each was saved', () => {
  const groups = byTerm([
    capture('2027 Summer', 'HIST 2610', '2026-12-20T10:00:00.000Z'),
    capture('2027 Spring', 'CSCE 1030', '2026-12-19T10:00:00.000Z'),
    capture('2027 Summer', 'MATH 1710', '2026-12-01T10:00:00.000Z'),
  ])
  expect(groups.map((g) => [g.term.id, g.courses.map((c) => c.code)])).toEqual([
    ['public-2027-Summer', ['HIST 2610', 'MATH 1710']],
    ['public-2027-Spring', ['CSCE 1030']],
  ])
  expect(groups.map((g) => g.name)).toEqual(['Summer 2027', 'Spring 2027'])
  expect(newest(groups[0])).toEqual({ code: 'HIST 2610', at: '2026-12-20T10:00:00.000Z' })
  expect(groups[0].savedAt).toEqual({
    'HIST 2610': '2026-12-20T10:00:00.000Z',
    'MATH 1710': '2026-12-01T10:00:00.000Z',
  })
  expect(byTerm([])).toEqual([])
})

it('tells apart what a listing holds, whatever its date and seats', () => {
  const contents = (changes: object) => {
    const saved = capture('2027 Spring', 'CSCE 1030', '2026-12-20T10:00:00.000Z')
    const [group] = byTerm([{ ...saved, course: { ...saved.course, ...changes } }])
    return group.contents['CSCE 1030']
  }
  const section = { classNumber: '1', status: 'Open', seats: 5, capacity: 30, meetings: [] }
  const one = { sections: [section], options: [['1']] }
  const two = { sections: [section, { ...section, classNumber: '2' }], options: [['1'], ['2']] }
  expect(contents(two)).not.toBe(contents(one))
  expect(contents(one)).toBe(contents(one))
  expect(contents({ ...one, sections: [{ ...section, seats: 4, capacity: 31 }] })).toBe(contents(one))
  expect(contents({ ...one, sections: [{ ...section, status: 'Closed' }] })).not.toBe(contents(one))
})

it('counts the options, which only a listing from myUNT has the student choose', () => {
  const options = (n: number) => ({ options: Array(n).fill(['1']) }) as Course
  expect(optionCount(options(1), { kind: 'public' } as Term)).toBe('1 saved option')
  expect(optionCount(options(2), { kind: 'public' } as Term)).toBe('2 saved options')
  expect(optionCount(options(2), { kind: 'synthetic' } as Term)).toBe('2 options')
})

it('counts the saved options that have a class which is not open', () => {
  const sections = ['Open', 'Closed', 'Waitlist', 'Unknown'].map((status, i) => ({
    classNumber: String(i + 1),
    status,
  }))
  const course = (...options: string[][]) => ({ sections, options }) as Course
  expect(leftOut(course(['1']))).toBe('')
  expect(leftOut(course(['1'], ['1', '2']))).toBe(
    '1 saved option is not open, so schedules leave it out.',
  )
  expect(leftOut(course(['1'], ['2'], ['3', '2'], ['4']))).toBe(
    '3 saved options are not open, so schedules leave them out.',
  )
})

it('names the courses of each term whose listings cannot be read', () => {
  const saved = [
    capture('2027 Summer', 'HIST 2610', '2026-12-20T10:00:00.000Z'),
    capture('2027 Spring', 'CSCE 1030', '2026-12-19T10:00:00.000Z'),
  ]
  const unread = ['public-2027-Spring:MATH 1710', 'public-2027-Spring:', 'public-2026-Fall:ART 1300']
  const groups = byTerm(
    saved,
    unread.map((key) => ({ key: 'listing:' + key, label: '' })),
  )
  expect(groups.map((g) => g.unread)).toEqual([[], ['MATH 1710', '']])
})

it('tells terms of saved listings from those of the service', () => {
  const [group] = byTerm([capture('2027 Spring', 'CSCE 1030', '2026-12-19T10:00:00.000Z')])
  expect(savedTerm(group.term.id)).toBe(true)
  expect(savedTerm('fall-2027')).toBe(false)
})

it('opens the term asked for, then the last choice, unless a course was saved since', () => {
  const saved = byTerm([
    capture('2027 Fall', 'HIST 2610', '2027-04-02T10:00:00.000Z'),
    capture('2027 Spring', 'CSCE 1030', '2026-12-19T10:00:00.000Z'),
  ])
  const chosen = (at: string) => choice('public-2027-Spring', new Date(at))
  expect(openingTerm(saved, null, undefined)).toBe('public-2027-Fall')
  expect(openingTerm(saved, null, chosen('2027-04-03T10:00:00Z'))).toBe('public-2027-Spring')
  expect(openingTerm(saved, null, chosen('2027-04-01T10:00:00Z'))).toBe('public-2027-Fall')
  expect(openingTerm(saved, 'public-2027-Spring', undefined)).toBe('public-2027-Spring')
  // A term of the service's catalog can be chosen before anything is saved.
  expect(openingTerm([], null, chosen('2027-04-01T10:00:00Z'))).toBe('public-2027-Spring')
  // Earlier versions kept the id alone, which may name the demo.
  expect(openingTerm(saved, null, 'demo-2027')).toBe('public-2027-Fall')
  expect(openingTerm([], null, null)).toBeUndefined()
})

describe('the saved date of a listing', () => {
  afterEach(() => vi.unstubAllEnvs())
  const at = (collected: string, now: string) => savedDate(collected, new Date(now))

  it('is the date in the student’s time zone, not in UTC', () => {
    vi.stubEnv('TZ', 'America/Chicago')
    // 10:30 PM on December 20 in Denton is already December 21 in UTC.
    expect(at('2026-12-21T04:30:00Z', '2026-12-21T05:00:00Z').text).toBe('Saved today')
    expect(at('2026-12-21T04:30:00Z', '2026-12-21T15:00:00Z').text).toBe('Saved yesterday')
    expect(at('2026-12-21T04:30:00Z', '2026-12-22T15:00:00Z').text).toBe('Saved Dec 20')
  })
  it('marks listings that are more than a few days old', () => {
    vi.stubEnv('TZ', 'America/Chicago')
    expect(at('2026-12-18T18:00:00Z', '2026-12-21T18:00:00Z')).toEqual({
      text: 'Saved Dec 18',
      old: false,
    })
    expect(at('2026-12-17T18:00:00Z', '2026-12-21T18:00:00Z')).toEqual({
      text: 'Saved Dec 17 · 4 days ago',
      old: true,
    })
    expect(at('2026-12-28T18:00:00Z', '2027-01-04T18:00:00Z')).toEqual({
      text: 'Saved Dec 28, 2026 · 7 days ago',
      old: true,
    })
    // The clocks go forward on March 14, 2027, so these four days are an hour short.
    expect(at('2027-03-12T18:00:00Z', '2027-03-16T17:00:00Z').text).toBe('Saved Mar 12 · 4 days ago')
  })
  it('never counts a clock set back as an old listing', () => {
    expect(at('2026-12-21T18:00:00Z', '2026-12-19T18:00:00Z')).toEqual({
      text: 'Saved today',
      old: false,
    })
  })
})
