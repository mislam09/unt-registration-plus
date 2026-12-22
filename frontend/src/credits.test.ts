import { expect, it } from 'vitest'
import { creditText, creditTotal, listedCredits } from '../../shared/credits'
import { classList } from './export'
import type { Choice } from './calendar'
import type { Course, Section, Term } from '../../shared/model'

it('shows fixed credits, a variable range or unknown credits', () => {
  expect(creditText({ credits: 3 })).toBe('3 credits')
  expect(creditText({ credits: 3, creditsMax: null })).toBe('3 credits')
  expect(creditText({ credits: 1 })).toBe('1 credit')
  expect(creditText({ credits: 0.5 })).toBe('0.5 credits')
  expect(creditText({ credits: 1, creditsMax: 6 })).toBe('1–6 credits')
  expect(creditText({ credits: 0, creditsMax: 1.5 })).toBe('0–1.5 credits')
  expect(creditText({ credits: null })).toBe('Credits unknown')
})

it('totals credits as a range only when a course is variable', () => {
  expect(creditTotal([{ credits: 0.25 }, { credits: 3 }])).toBe('3.25 credits')
  const sample = [{ credits: 3 }, { credits: 4, creditsMax: null }, { credits: 3 }, { credits: 3 }]
  expect(creditTotal(sample)).toBe('13 credits')
  expect(creditTotal([...sample, { credits: 1, creditsMax: 6 }])).toBe('14–19 credits')
  expect(creditTotal([{ credits: 0.1 }, { credits: 0.2, creditsMax: 0.4 }])).toBe('0.3–0.5 credits')
  expect(creditTotal([{ credits: 1 }])).toBe('1 credit')
  expect(creditTotal([])).toBe('0 credits')
})

it('totals the credits that are known when some courses have none', () => {
  const unknown = { credits: null }
  expect(creditTotal([{ credits: 3 }, unknown])).toBe('at least 3 credits')
  expect(creditTotal([unknown, { credits: 1 }])).toBe('at least 1 credit')
  expect(creditTotal([{ credits: 3 }, { credits: 1, creditsMax: 6 }, unknown])).toBe(
    'at least 4 credits',
  )
  expect(creditTotal([unknown, unknown])).toBeNull()
  expect(creditTotal([{ credits: 0 }, unknown])).toBeNull()
})

const lab = { code: 'ZZ 1', credits: 1, creditsMax: 6 } as Course
const choice = (course: Course, number: string) =>
  ({
    course,
    section: {
      component: 'Lab',
      number,
      classNumber: number,
      timing: 'async',
      meetings: [],
    } as unknown as Section,
    color: 0,
  }) as Choice

it('lists the known credits of each course once, with its first section', () => {
  const unknown = { code: 'ZZ 2', credits: null } as Course
  const fixed = { code: 'ZZ 3', credits: 3 } as Course
  const items = [choice(lab, '301'), choice(unknown, '1'), choice(lab, '302'), choice(fixed, '2')]
  expect(listedCredits(items)).toEqual(['1–6 credits', '', '', '3 credits'])
  const term = { label: 'Spring 2027', source: 'Test catalog', collected: '2026-12-19' } as Term
  expect(classList([choice(lab, '301'), choice(lab, '302')], term).split('\n')).toEqual([
    'Spring 2027 · Test catalog',
    'Copy these class numbers and add them to your cart in myUNT. Seats as of December 19, 2026.',
    'ZZ 1 · 1–6 credits · Lab 301 · #301 · No set times',
    'ZZ 1 · Lab 302 · #302 · No set times',
  ])
})
