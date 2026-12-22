import { expect, it } from 'vitest'
import { bestOf, unmet } from './ranking'
import { initial } from './state'
import type { Course, Plan, Section, Term } from '../../shared/model'

const plans = (count: number, ...classes: string[]) =>
  Array.from({ length: count }, () => ({ classes: { 'MATH 1': classes } }) as unknown as Plan)

it('says of how many schedules a full list has the best', () => {
  const answer = { plans: plans(5), truncated: false }
  // The search skips schedules that cannot be among the best, so more can fit than it counts.
  expect(bestOf({ ...answer, completed: 16 })).toBe('best of at least 16')
  expect(bestOf({ ...answer, completed: 12345 })).toBe('best of at least 12,345')
  expect(bestOf({ ...answer, completed: 5 })).toBe('best that fit')
  expect(bestOf(answer)).toBe('best that fit')
  // Fewer than asked for are all that fit, and a search that stopped early says so itself.
  expect(bestOf({ ...answer, plans: plans(4), completed: 4 })).toBe('')
  expect(bestOf({ ...answer, completed: 900, truncated: true })).toBe('')
})

const section = (number: string, name: string, more: Partial<Section> = {}) =>
  ({
    classNumber: '9' + number,
    number,
    status: 'Open',
    timing: 'scheduled',
    instructors: [{ id: `9${number}-0`, name }],
    ...more,
  }) as Section
const { prefs } = initial({ kind: 'public', id: 'a' } as Term)
/** What to say of schedules with section 001, for a student who prefers these instructors. */
const asked = (sections: Section[], chosen: string[], count = 5, more: Partial<typeof prefs> = {}) => {
  const course = { code: 'MATH 1', sections } as Course
  const found = unmet({
    plans: plans(count, '9001'),
    courses: [course],
    prefs: { ...prefs, preferredInstructors: chosen, ...more },
    truncated: false,
  })
  return { ...found, teachers: found.teachers.map((t) => t.name) }
}

it('names a preferred instructor whom no schedule has, with the sections to pin', () => {
  const sections = [
    section('001', 'Ada Finch'),
    section('002', 'Ravi Moss'),
    section('003', 'Ravi Moss'),
  ]
  expect(asked(sections, [])).toMatchObject({ teachers: [] })
  expect(asked(sections, ['9001-0'])).toMatchObject({ teachers: [] })
  expect(asked(sections, ['9001-0', '9002-0', '9003-0'])).toEqual({
    teachers: ['Ravi Moss'],
    pins: ['002', '003'],
    blocked: false,
  })
  // With every schedule that fits listed, a pin tells what is in the way.
  expect(asked(sections, ['9002-0'], 3)).toMatchObject({ teachers: ['Ravi Moss'], blocked: true })
  // Only an optional course can miss its pinned section, which its own line tells.
  expect(asked(sections, ['9002-0'], 5, { pinned: ['9003'] })).toMatchObject({ teachers: [] })
})

it('is content with one course of a person whom a catalog knows by one id', () => {
  const taught = (code: string, ...ids: string[]) =>
    ({
      code,
      sections: ids.map((id, i) =>
        section(code + i, id, { classNumber: code + i, instructors: [{ id, name: id }] }),
      ),
    }) as Course
  const answer = {
    plans: [{ classes: { 'MATH 1': ['MATH 10'], 'HIST 2': ['HIST 20'] } } as unknown as Plan],
    courses: [taught('MATH 1', 'reed', 'moss'), taught('HIST 2', 'finch', 'reed', 'moss')],
    truncated: false,
  }
  const absent = (...preferredInstructors: string[]) =>
    unmet({ ...answer, prefs: { ...prefs, preferredInstructors } }).teachers.map((t) => t.code + t.name)
  expect(absent('reed', 'finch')).toEqual([])
  expect(absent('reed', 'moss')).toEqual(['MATH 1moss', 'HIST 2moss'])
})

it('offers the sections that a schedule can use', () => {
  const closed = section('003', 'Ravi Moss', { status: 'Closed' })
  const untimed = section('004', 'Ravi Moss', { timing: 'unknown' })
  const first = section('001', 'Ada Finch')
  const chosen = ['9002-0', '9003-0', '9004-0']
  expect(asked([first, section('002', 'Ravi Moss'), closed, untimed], chosen)).toMatchObject({
    pins: ['002'],
    blocked: false,
  })
  expect(asked([first, closed, untimed], chosen)).toMatchObject({ pins: ['003'], blocked: true })
  expect(asked([first, closed, untimed], chosen, 5, { openOnly: false })).toMatchObject({
    pins: ['003'],
    blocked: false,
  })
  expect(asked([first, untimed], chosen)).toMatchObject({ pins: [], blocked: true })
})
