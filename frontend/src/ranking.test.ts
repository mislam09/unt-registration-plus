import { expect, it } from 'vitest'
import { bestOf, byAverage, unmet } from './ranking'
import { initial } from './state'
import type { Course, Plan, Section, Term } from '../../shared/model'

const plans = (count: number, ...classes: string[]) =>
  Array.from({ length: count }, () => ({ classes: { 'MATH 1': classes } }) as unknown as Plan)

it('says of how many schedules a full list has the best', () => {
  const answer = { plans: plans(5), truncated: false }
  // The search skips schedules that cannot be among the best, so more can fit than it counts.
  expect(bestOf({ ...answer, completed: 16 })).toBe('best of 16 or more')
  expect(bestOf({ ...answer, completed: 12345 })).toBe('best of 12,345 or more')
  expect(bestOf({ ...answer, completed: 5 })).toBe('best that fit')
  expect(bestOf(answer)).toBe('best that fit')
  // Fewer than asked for are all that fit, and a search that stopped early says so itself.
  expect(bestOf({ ...answer, plans: plans(4), completed: 4 })).toBe('')
  expect(bestOf({ ...answer, completed: 900, truncated: true })).toBe('')
})

it('orders schedules that rank alike by instructor average', () => {
  const gpas: Record<string, number | null> = { Finch: 2.4, Moss: 3.6, Reed: null, Vale: 3.9 }
  const course = {
    code: 'MATH 1',
    sections: Object.keys(gpas).map((name) => section(name, name)),
  } as Course
  const plan = (name: string, penalty = 0, omitted: string[] = []) => ({
    ...plans(1, '9' + name)[0],
    penalty,
    omitted,
  })
  const ordered = (...given: Plan[]) =>
    byAverage({ plans: given, courses: [course] }, (_, name) => gpas[name]).map(
      (p) => p.classes['MATH 1'][0],
    )
  // An unknown average comes last, and a lower penalty counts for more than any average.
  expect(ordered(plan('Reed'), plan('Finch'), plan('Moss'), plan('Vale', 1))).toEqual([
    '9Moss',
    '9Finch',
    '9Reed',
    '9Vale',
  ])
  // So does every optional course that a schedule has room for.
  expect(ordered(plan('Finch', 5), plan('Vale', 0, ['HIST 2']))).toEqual(['9Finch', '9Vale'])
  // Equal ones stay as the service ranked them, and the list given is left as it is.
  const equal = [plan('Moss'), plan('Moss', 0, []), plan('Finch')]
  const before = [...equal]
  expect(byAverage({ plans: equal, courses: [course] }, () => 3)).toEqual(before)
  expect(equal).toEqual(before)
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
const spring = { kind: 'official', starts: '2027-01-11', ends: '2027-05-07' } as Term
/** What to say of schedules with section 001, for a student who prefers these instructors, in groups. */
const asked = (sections: Section[], chosen: string[], count = 5, more: Partial<typeof prefs> = {}) => {
  const course = { code: 'MATH 1', sections } as Course
  const answer = {
    plans: plans(count, '9001'),
    courses: [course],
    prefs: { ...prefs, preferredInstructors: chosen, ...more },
    truncated: false,
  }
  const groups = unmet(answer, spring)
  return groups.map((group) => ({ ...group, teachers: group.teachers.map((t) => t.name) }))
}

it('names a preferred instructor whom no schedule has, with the sections to pin', () => {
  const sections = [
    section('001', 'Ada Finch'),
    section('002', 'Ravi Moss'),
    section('003', 'Ravi Moss'),
  ]
  const pins = ['002', '003']
  expect(asked(sections, [])).toEqual([])
  expect(asked(sections, ['9001-0'])).toEqual([])
  expect(asked(sections, ['9001-0', '9002-0', '9003-0'])).toEqual([
    { teachers: ['Ravi Moss'], pins, blocked: false },
  ])
  // With every schedule that fits listed, a pin tells what is in the way.
  expect(asked(sections, ['9002-0'], 3)).toEqual([{ teachers: ['Ravi Moss'], pins, blocked: true }])
  // Only an optional course can miss its pinned section, which its own line tells.
  expect(asked(sections, ['9002-0'], 5, { pinned: ['9003'] })).toEqual([])
})

it('tells an instructor whom a schedule can have from those whom none can', () => {
  const sections = [
    section('001', 'Ada Finch'),
    section('060', 'Vera Ramos', { status: 'Waitlist' }),
    section('070', 'Omar Reyes', { timing: 'unknown' }),
    section('160', 'Ravi Moss'),
    section('161', 'Lena Ortiz'),
  ]
  const chosen = ['9060-0', '9070-0', '9160-0', '9161-0']
  expect(asked(sections, chosen)).toEqual([
    { teachers: ['Ravi Moss', 'Lena Ortiz'], pins: ['160', '161'], blocked: false },
    { teachers: ['Vera Ramos'], pins: ['060'], blocked: true },
    { teachers: ['Omar Reyes'], pins: [], blocked: true },
  ])
  // With every schedule that fits listed, none can have those of the first group either.
  expect(asked(sections, chosen, 3)).toEqual([
    { teachers: ['Vera Ramos', 'Ravi Moss', 'Lena Ortiz'], pins: ['060', '160', '161'], blocked: true },
    { teachers: ['Omar Reyes'], pins: [], blocked: true },
  ])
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
    unmet({ ...answer, prefs: { ...prefs, preferredInstructors } }, spring)
      .flatMap((group) => group.teachers)
      .map((t) => t.code + t.name)
  expect(absent('reed', 'finch')).toEqual([])
  expect(absent('reed', 'moss')).toEqual(['MATH 1moss', 'HIST 2moss'])
})

it('offers the sections that a schedule can use', () => {
  const closed = section('003', 'Ravi Moss', { status: 'Closed' })
  const untimed = section('004', 'Ravi Moss', { timing: 'unknown' })
  const first = section('001', 'Ada Finch')
  const chosen = ['9002-0', '9003-0', '9004-0']
  const teachers = ['Ravi Moss']
  expect(asked([first, section('002', 'Ravi Moss'), closed, untimed], chosen)).toEqual([
    { teachers, pins: ['002'], blocked: false },
  ])
  expect(asked([first, closed, untimed], chosen)).toEqual([{ teachers, pins: ['003'], blocked: true }])
  expect(asked([first, closed, untimed], chosen, 5, { openOnly: false })).toEqual([
    { teachers, pins: ['003'], blocked: false },
  ])
  expect(asked([first, untimed], chosen)).toEqual([{ teachers, pins: [], blocked: true }])
})

it('leads to the pin of a class outside the term, which no schedule has without one', () => {
  const winter = section('801', 'Ravi Moss', {
    timing: 'async',
    starts: '2026-12-14',
    ends: '2027-01-08',
  })
  const first = section('001', 'Ada Finch')
  const teachers = ['Ravi Moss']
  // Fewer schedules than asked for are all that fit, but none of them was made with this class.
  const pinned = [{ teachers, pins: ['801'], blocked: false }]
  expect(asked([first, winter], ['9801-0'], 3)).toEqual(pinned)
  // One of the same instructor in the term does not fit, or it would be in a schedule.
  expect(asked([first, section('002', 'Ravi Moss'), winter], ['9002-0'], 3)).toEqual(pinned)
  expect(asked([first, { ...winter, status: 'Closed' }], ['9801-0'], 3)).toEqual([
    { teachers, pins: ['801'], blocked: true },
  ])
})
