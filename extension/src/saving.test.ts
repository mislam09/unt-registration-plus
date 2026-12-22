// @vitest-environment jsdom
import { initial } from '../../frontend/src/state'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import grid from '../fixtures/class-options.html?raw'
import { storageKey } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { optionKey, partOf, validMessage } from './messages'
import { readOptions } from './parser'
import { choose, chosen, combined, creditsOf, drop, othersOf } from './saving'

/** A copy as Chrome's storage gives it back: with the fields of every object sorted by name. */
const filed = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(filed)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([name, field]) => [name, filed(field)]),
        )
      : value

let data: Record<string, unknown> = {}
/** Full titles that the worker keeps from the search results. */
let titles: Record<string, string> = {}
const set = vi.fn(async (values: object) => void Object.assign(data, filed(structuredClone(values))))

/** One queue for each name, as the browser keeps for all pages of the extension. */
function locks() {
  const queues = new Map<string, Promise<unknown>>()
  return {
    request<T>(name: string, work: () => Promise<T>): Promise<T> {
      const result = (queues.get(name) ?? Promise.resolve()).then(work)
      queues.set(
        name,
        result.catch(() => {}),
      )
      return result
    },
  }
}

document.body.innerHTML = grid
const page = readOptions(document).capture!
const { term, course } = page
const { code, options } = course
const key = storageKey(page)
const planKey = 'planner:v1:public-2027-Spring'
const saved = () => data[key] as Capture | undefined
const at = (day: number, capture = page): Capture => ({
  ...capture,
  collected: `2026-12-${day}T00:00:00.000Z`,
})
/** The page with a change to one of its sections. */
const edited = (classNumber: string, patch: object): Capture => ({
  ...page,
  course: {
    ...course,
    sections: course.sections.map((s) => (s.classNumber === classNumber ? { ...s, ...patch } : s)),
  },
})
const sectionOf = (capture: Capture | undefined, classNumber: string) =>
  capture?.course.sections.find((s) => s.classNumber === classNumber)

beforeEach(() => {
  data = {}
  titles = {}
  set.mockClear()
  vi.stubGlobal('navigator', { locks: locks() })
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage() {}
    },
  )
  vi.stubGlobal('chrome', {
    storage: {
      session: { get: async (name: string) => (name in titles ? { [name]: titles[name] } : {}) },
      local: {
        get: async (name: string | string[] | null) =>
          structuredClone(
            name === null
              ? data
              : Object.fromEntries(
                  [name]
                    .flat()
                    .filter((k) => k in data)
                    .map((k) => [k, data[k]]),
                ),
          ),
        set,
        remove: async (names: string | string[]) => {
          for (const name of [names].flat()) delete data[name]
        },
      },
    },
  })
})

describe('saving options one by one', () => {
  it('stores an option and its sections, and adds the next one', async () => {
    const [first, second, third] = options
    expect(await chosen(term, code)).toBeNull()
    expect(await choose(partOf(page, [third]))).toEqual({ options: [third], collected: page.collected })
    expect(
      saved()!
        .course.sections.map((s) => s.classNumber)
        .sort(),
    ).toEqual([...third].sort())
    await choose(partOf(page, [first]))
    // The options follow their section numbers, whichever was saved first.
    expect((await chosen(term, code))!.options).toEqual([third, first])
    expect(saved()!.course.options).not.toContainEqual(second)
    expect(validMessage({ type: 'choose', capture: saved() })).toBe(true)
  })

  it('loses nothing when clicks and tabs come at the same moment', async () => {
    const answers = await Promise.all([
      choose(partOf(page, [options[0]])),
      choose(partOf(page, [options[1]])),
      choose(partOf(page, [options[2]])),
      drop(term, code, [options[1]]),
    ])
    expect(answers.map((answer) => answer!.options.length)).toEqual([1, 2, 3, 2])
    expect(saved()!.course.options).toEqual([options[2], options[0]])
  })

  it('keeps what was saved when the storage is full', async () => {
    await choose(partOf(page, [options[0]]))
    const before = structuredClone(data)
    set.mockRejectedValueOnce(new Error('Quota exceeded'))
    await expect(choose(partOf(page, [options[1]]))).rejects.toThrow('Quota exceeded')
    expect(data).toEqual(before)
    expect((await choose(partOf(page, [options[1]])))!.options).toHaveLength(2)
  })

  it('refuses more options than a listing holds', async () => {
    const [option] = options
    const section = sectionOf(page, option[0])!
    const many = (from: number, count: number): Capture => {
      const sections = Array.from({ length: count }, (_, i) => ({
        ...section,
        classNumber: String(from + i),
        number: String(from + i).slice(-3),
      }))
      return { ...page, course: { ...course, sections, options: sections.map((s) => [s.classNumber]) } }
    }
    await choose(many(93000, 120))
    await expect(choose(many(94000, 1))).rejects.toThrow('A course can have up to 120 saved options.')
    expect(saved()!.course.options).toHaveLength(120)
  })

  it('replaces an entry that cannot be read', async () => {
    data[key] = { version: 1, course: 'Synthetic damage' }
    expect(await chosen(term, code)).toBeNull()
    await choose(partOf(page, [options[0]]))
    expect(saved()!.course.options).toEqual([options[0]])
  })
})

describe('updating the options that the page shows', () => {
  it('takes over their seats and adds none', async () => {
    const [first, second] = options
    await choose(partOf(at(18), [first]))
    const now = { ...edited(first[0], { seats: 1 }), collected: at(20).collected }
    expect(await choose(partOf(now, [first, second]), [...first, ...second])).toEqual({
      options: [first],
      collected: now.collected,
    })
    expect(sectionOf(saved(), first[0])!.seats).toBe(1)
  })

  it('writes nothing when nothing is saved or nothing changed', async () => {
    const [first] = options
    expect(await choose(partOf(page, [first]), first)).toBeNull()
    await choose(partOf(page, [first]))
    set.mockClear()
    await choose(partOf(page, [first]), first)
    expect(set).not.toHaveBeenCalled()
  })

  it('takes only the course and class details from classes that read as before', async () => {
    const [first] = options
    const [lecture, lab] = first
    await choose({ ...partOf(edited(lab, { seats: 0 }), [first]), collected: at(18).collected })
    // The page was read before, and shows a description and a class detail now.
    const later = edited(lab, { seats: 30, mode: 'Hybrid', requirements: 'Majors only' })
    const described = {
      ...later,
      collected: at(20).collected,
      course: { ...later.course, description: 'Synthetic description' },
    }
    expect((await choose(partOf(described, [first]), [lecture]))!.collected).toBe(at(18).collected)
    expect(saved()!.course.description).toBe('Synthetic description')
    expect(sectionOf(saved(), lab)).toMatchObject({
      seats: 0,
      mode: 'Hybrid',
      requirements: 'Majors only',
    })
    // A detail of a class that has moved since is about its old times.
    const [meeting] = sectionOf(page, lab)!.meetings
    const moved = edited(lab, { requirements: 'Another', meetings: [{ ...meeting, start: 1 }] })
    await choose(partOf(moved, [first]), [])
    expect(sectionOf(saved(), lab)!.requirements).toBe('Majors only')
  })
})

describe('the title of a course', () => {
  const [first, second] = options
  const title = () => saved()!.course.title
  const full = 'Computer Science I: An Introduction'
  const shortened = { ...page, course: { ...course, title: 'COMP SCI I' } }

  it('is readable without the search results', async () => {
    await choose(partOf(shortened, [first]))
    expect(title()).toBe('Comp Sci I')
    // One that was saved in capitals changes with the next reading.
    data[key] = at(18, partOf(shortened, [first]))
    await choose(at(20, partOf(shortened, [first])), first)
    expect(title()).toBe('Comp Sci I')
  })

  it('is the full one after them, and stays when Chrome has forgotten it', async () => {
    await choose(partOf(shortened, [first]))
    titles['title:' + code] = full
    // The saved course takes it over although its classes read as before.
    await choose(partOf(shortened, [first]), [])
    expect(title()).toBe(full)
    titles = {}
    await choose(at(20, partOf(shortened, [first])), first)
    await choose(partOf(shortened, [second]))
    expect(title()).toBe(full)
    // Removed and saved again without them, it is a new course.
    await drop(term, code)
    await choose(partOf(shortened, [first]))
    expect(title()).toBe('Comp Sci I')
  })
})

describe('what only class details show', () => {
  const [first] = options
  const [lecture, lab] = first
  const modes = () => first.map((number) => sectionOf(saved(), number)!.mode)

  it('stays when the course is opened again', async () => {
    // The grid calls the lecture online by its room. Its detail knows better.
    const detailed = edited(lab, { mode: 'In person', requirements: 'Majors only' })
    const sections = detailed.course.sections.map((s) =>
      s.classNumber === lecture ? { ...s, mode: 'Mostly online' } : s,
    )
    await choose(partOf(at(18, { ...page, course: { ...detailed.course, sections } }), [first]))
    expect(page.course.sections.slice(0, 2).map((s) => s.mode)).toEqual(['Online', 'Unconfirmed'])
    expect((await choose(partOf(at(20), [first]), first))!.collected).toBe(at(20).collected)
    expect(modes()).toEqual(['Mostly online', 'In person'])
    expect(sectionOf(saved(), lab)!.requirements).toBe('Majors only')
  })

  it('stays with a class whose room was saved as the page writes it', async () => {
    const [meeting] = sectionOf(page, lab)!.meetings
    const placed = (room: string, patch: object = {}) =>
      partOf(edited(lab, { meetings: [{ ...meeting, room }], ...patch }), [first])
    data[key] = at(18, placed('Gab 105', { mode: 'In person' }))
    await choose(at(20, placed('GAB 105')), first)
    expect(sectionOf(saved(), lab)).toMatchObject({
      mode: 'In person',
      meetings: [{ ...meeting, room: 'GAB 105' }],
    })
  })

  it('takes the place of what was saved once a detail shows something else', async () => {
    await choose(partOf(edited(lab, { mode: 'In person', requirements: 'Majors only' }), [first]))
    const again = edited(lab, { mode: 'Hybrid', requirements: 'Seniors only' })
    for (const changed of [[], first]) {
      await choose(partOf(again, [first]), changed)
      expect(modes()).toEqual(['Online', 'Hybrid'])
      expect(sectionOf(saved(), lab)!.requirements).toBe('Seniors only')
    }
  })
})

it('tells the saved credits, which a page may not show', async () => {
  const [first, second] = options
  const known = { ...page, course: { ...course, credits: 1, creditsMax: 6 } }
  const credits = { credits: 1, creditsMax: 6 }
  expect(await creditsOf(term, code)).toBeNull()
  await choose(partOf(known, [first]))
  expect(await creditsOf(term, code)).toEqual(credits)
  // An option saved from a page without them changes nothing about them.
  await choose(partOf(at(20), [second]))
  expect(await creditsOf(term, code)).toEqual(credits)
  await drop(term, code)
  await choose(partOf(page, [first]))
  expect(await creditsOf(term, code)).toBeNull()
})

describe('removing options', () => {
  it('takes one away with the sections that no other option needs', async () => {
    const [first, second, third] = options
    await choose(page)
    expect((await drop(term, code, [first]))!.options).toEqual([third, second])
    const left = new Set([...second, ...third])
    expect(new Set(saved()!.course.sections.map((s) => s.classNumber))).toEqual(left)
    // An option that is not saved changes nothing.
    expect((await drop(term, code, [first]))!.options).toEqual([third, second])
  })

  it.each([
    ['the last option goes', [options[0]]],
    ['all go at once', undefined],
  ])('takes the listing and the course out of the plan when %s', async (_, gone) => {
    await choose(partOf(page, [options[0]]))
    const math: Capture = { ...page, course: { ...course, code: 'MATH 1710' } }
    data[storageKey(math)] = math
    const plan = initial({
      id: 'public-2027-Spring',
      kind: 'public',
      label: '',
      starts: '',
      ends: '',
      collected: '',
      source: '',
    })
    data[planKey] = { ...plan, codes: [code, 'MATH 1710'], optional: [code] }
    expect(await drop(term, code, gone)).toBeNull()
    expect(saved()).toBeUndefined()
    expect(data[planKey]).toMatchObject({ codes: ['MATH 1710'], optional: [] })
    // The term's last course takes the plan along.
    await drop(term, 'MATH 1710')
    expect(data).toEqual({})
  })
})

describe('the dates that only a class detail shows', () => {
  const [first] = options
  const [, lab] = first
  const [meeting] = sectionOf(page, lab)!.meetings
  const weekly = { ...meeting, day: 6 }
  const held = [
    { ...weekly, starts: '2027-01-30', ends: '2027-01-31' },
    { ...weekly, starts: '2027-02-27', ends: '2027-02-28' },
  ]
  const unread = (patch: object = {}) =>
    edited(lab, { detailDates: 'unread', meetings: [weekly], ...patch })
  const read = edited(lab, { detailDates: 'read', meetings: held, mode: 'In person' })
  const own = () => sectionOf(saved(), lab)!

  it('reach an option that was saved before they were read', async () => {
    await choose({ ...partOf(unread({ seats: 2 }), [first]), collected: at(18).collected })
    expect(own()).toMatchObject({ detailDates: 'unread', meetings: [weekly] })
    await choose(partOf(read, [first]), [])
    expect(own()).toMatchObject({ detailDates: 'read', meetings: held, mode: 'In person', seats: 2 })
  })

  it('stay when the page shows the class without them again', async () => {
    await choose({ ...partOf(read, [first]), collected: at(18).collected })
    for (const changed of [first, []]) {
      await choose(partOf(at(20, unread({ seats: 9 })), [first]), changed)
      expect(own()).toMatchObject({ detailDates: 'read', meetings: held, mode: 'In person', seats: 9 })
    }
  })

  it('go when the class moves to other times, rooms or weeks', async () => {
    for (const patch of [
      { meetings: [{ ...weekly, start: weekly.start - 5 }] },
      { meetings: [{ ...weekly, room: 'GAB 110' }] },
      { starts: '2027-01-11', ends: '2027-03-05' },
    ]) {
      await choose({ ...partOf(read, [first]), collected: at(18).collected })
      await choose(partOf(at(20, unread(patch)), [first]), first)
      expect(own(), JSON.stringify(patch)).toMatchObject({ detailDates: 'unread', ...patch })
      await drop(term, code)
    }
  })
})

describe('one listing from two readings', () => {
  const [first, second] = options
  const other = second.find((number) => !first.includes(number))!

  it('is as old as its oldest section', () => {
    const before = partOf(at(17), [first])
    const both = combined([first, second], partOf(at(20), [second]), before)
    // The classes that the new reading does not show keep the old date.
    expect(both.collected).toBe(at(17).collected)
    expect(combined([first, second], at(20), before).collected).toBe(at(20).collected)
  })

  it('never gets older seats from a page that was left open', () => {
    const [shared] = first
    const fresh = partOf({ ...edited(shared, { seats: 2 }), collected: at(20).collected }, [first])
    const stale = partOf(
      { ...edited(shared, { seats: 30, status: 'Open' }), collected: at(18).collected },
      [first, second],
    )
    const listing = combined([first, second], stale, fresh)
    expect(sectionOf(listing, shared)!.seats).toBe(2)
    expect(sectionOf(listing, other)).toBeDefined()
    expect(listing.collected).toBe(at(18).collected)
  })

  it('keeps what only the class details show until the class moves', () => {
    const detailed = {
      ...edited(first[1], { mode: 'Hybrid', requirements: 'Majors only' }),
      collected: at(18).collected,
    }
    const plain = edited(first[1], { mode: 'Unconfirmed' })
    expect(sectionOf(combined([first], at(20, plain), detailed), first[1])).toMatchObject({
      mode: 'Hybrid',
      requirements: 'Majors only',
    })
    const [meeting] = sectionOf(page, first[1])!.meetings
    const moved = edited(first[1], {
      mode: 'Unconfirmed',
      meetings: [{ ...meeting, start: meeting.start - 5 }],
    })
    expect(sectionOf(combined([first], at(20, moved), detailed), first[1])!.mode).toBe('Unconfirmed')
  })

  it('keeps the course description and credits that an earlier page showed', () => {
    const described: Capture = {
      ...at(18),
      course: { ...course, description: 'Synthetic description', credits: 3 },
    }
    const bare: Capture = { ...at(20), course: { ...course, description: '', credits: null } }
    expect(combined([first], bare, described).course).toMatchObject({
      description: 'Synthetic description',
      credits: 3,
    })
  })

  it('keeps local instructor IDs for the same section and name, even after a reorder', () => {
    const section = course.sections[1]
    const prior = edited(section.classNumber, {
      instructors: [
        { id: '90002-0', name: 'First Sample' },
        { id: '90002-1', name: section.instructors[0].name },
      ],
    })
    const listing = combined(options, page, prior)
    expect(sectionOf(listing, section.classNumber)!.instructors[0].id).toBe('90002-1')
    expect(validMessage({ type: 'choose', capture: listing })).toBe(true)
  })

  it('does not reuse instructor IDs across sections or of another section with the number', () => {
    const listing = combined(options, page)
    const ids = listing.course.sections.flatMap((s) => s.instructors.map((i) => i.id))
    expect(new Set(ids).size).toBe(ids.length)
    const section = course.sections[1]
    const renumbered = edited(section.classNumber, { number: '900' })
    const again = combined(options, page, renumbered)
    const [{ id }] = sectionOf(again, section.classNumber)!.instructors
    expect(section.instructors.map((i) => i.id)).not.toContain(id)
  })
})

it('compares with the other courses of the same term only', async () => {
  const listing = (term: string, code: string): Capture => ({
    ...page,
    term,
    course: { ...course, code },
  })
  for (const one of [page, listing(term, 'MATH 1710'), listing('2027 Fall', 'PHYS 1710')])
    data[storageKey(one)] = one
  expect((await othersOf(page)).map((other) => other.course.code)).toEqual(['MATH 1710'])
  expect(options.map(optionKey)).toHaveLength(new Set(options.map(optionKey)).size)
})
