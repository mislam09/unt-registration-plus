import { expect, it } from 'vitest'
import {
  addCourses,
  changeSection,
  initial,
  keepListed,
  parseWorkspace,
  placeOf,
  reconcile,
  startOwn,
  startedOwn,
  storageKey,
  toggleCourse,
  toggleOptional,
  undoRemoval,
  websiteTerm,
  websiteTerms,
} from './state'
import { choice, choiceKey } from './listings'
import type { Term, Course } from '../../shared/model'

const term = { kind: 'official', id: 'a' } as Term
const course = {
  code: 'MATH 1',
  sections: [{ classNumber: '1' }, { classNumber: '2' }, { classNumber: '3' }],
  options: [
    ['1', '2'],
    ['1', '3'],
  ],
} as Course

it('keeps pins only for compatible sections of a course', () => {
  const ws = changeSection(initial(term), course, '1', 'pinned')
  const withLab = changeSection(ws, course, '2', 'pinned')
  const replaced = changeSection(withLab, course, '3', 'pinned')
  expect(replaced.prefs.pinned).toEqual(['1', '3'])
  expect(changeSection(replaced, course, '3', 'excluded').prefs.pinned).toEqual(['1'])
  expect(toggleCourse(replaced, course).prefs.pinned).toEqual([])
})
it('starts a term with its example, and one without an example empty', () => {
  const example = { codes: ['MATH 1', 'HIST 2'], pinned: ['1'] }
  const shown = initial({ ...term, example })
  expect(shown).toMatchObject({
    example: true,
    codes: ['MATH 1', 'HIST 2'],
    colors: { 'MATH 1': 0, 'HIST 2': 1 },
    prefs: { pinned: ['1'], excluded: [] },
  })
  expect(initial({ ...term, example }, false)).toEqual(initial(term))
  expect(initial(term)).toMatchObject({ example: false, codes: [], prefs: { pinned: [] } })
  // A service from before the examples leaves the field out, and a term without one has null.
  expect(initial({ ...term, example: null })).toEqual(initial(term))
  // Its first change makes it the student's own.
  expect(toggleCourse(shown, course).example).toBe(false)
  expect(changeSection(shown, course, '2', 'pinned').example).toBe(false)
  expect(parseWorkspace(term, structuredClone(shown))?.example).toBe(true)
})
it('starts the student’s own schedule without the example but with the preferences set meanwhile', () => {
  const example = { codes: ['MATH 1', 'HIST 2'], pinned: ['1'] }
  const shown = initial({ ...term, example })
  const blocked = [{ day: 1, start: 540, end: 600 }]
  const before = { ...shown, option: 2, prefs: { ...shown.prefs, blocked, openOnly: false } }
  const empty = initial(term)
  const own = startOwn({ ...term, example }, before)
  expect(own).toEqual({ ...empty, prefs: { ...empty.prefs, blocked, openOnly: false } })
  // Only a course that the example does not have can start it.
  expect(startedOwn({ code: 'ART 3', before, after: addCourses(own, ['ART 3']) })).toBe(true)
  expect(startedOwn({ code: 'MATH 1', before, after: toggleCourse(before, course) })).toBe(false)
})
it('plans the real terms on the website, the latest first, and a made-up one only without them', () => {
  const made = { id: 'demo', kind: 'synthetic', starts: '2029-01-16' } as Term
  const spring = { id: 'spring-2027', kind: 'official', starts: '2027-01-11' } as Term
  const fall = { id: 'fall-2027', kind: 'official', starts: '2027-08-23' } as Term
  expect(websiteTerms([made, spring, fall])).toEqual([fall, spring])
  expect(websiteTerms([made])).toEqual([made])
  expect(websiteTerms([])).toEqual([])
})
it('opens the term chosen last on the website, else the latest with a plan, else the latest', () => {
  const example = { codes: ['MATH 1'], pinned: [] }
  const spring = { ...term, id: 'spring-2027', example }
  const fall = { ...spring, id: 'fall-2027' }
  const opened = (kept: Record<string, unknown>) => websiteTerm([fall, spring], (key) => kept[key])
  expect(opened({})).toBe(fall)
  expect(opened({ [choiceKey]: choice('spring-2027') })).toBe(spring)
  // The example is no plan, nor is one that was only started.
  expect(opened({ [storageKey(spring)]: initial(spring) })).toBe(fall)
  expect(opened({ [storageKey(spring)]: initial(spring, false) })).toBe(fall)
  const own = { [storageKey(spring)]: addCourses(initial(spring, false), ['HIST 2']) }
  expect(opened(own)).toBe(spring)
  expect(opened({ ...own, [choiceKey]: choice('fall-2027') })).toBe(fall)
  // A term that the service no longer has, or the form of an earlier release, counts as no choice.
  for (const kept of [choice('fall-2026'), 'spring-2027', null])
    expect(opened({ [choiceKey]: kept })).toBe(fall)
  expect(websiteTerm([], () => undefined)).toBeUndefined()
})
it('keeps a plan for each term', () => {
  expect(storageKey(term)).not.toBe(storageKey({ ...term, id: 'b' }))
})
it('adds a course when pinning but never when excluding a section of another course', () => {
  const empty = initial(term)
  expect(changeSection(empty, course, '2', 'excluded')).toBe(empty)
  const pinned = changeSection(empty, course, '2', 'pinned')
  expect(pinned.codes).toEqual(['MATH 1'])
  expect(changeSection(pinned, course, '3', 'excluded').prefs.excluded).toEqual(['3'])
})
it('drops courses and section constraints the catalog no longer lists', () => {
  const ws = {
    ...initial(term),
    codes: ['MATH 1', 'GONE 9'],
    prefs: { ...initial(term).prefs, pinned: ['1', '77'], excluded: ['3', '78'] },
  }
  const result = reconcile(ws, [course])
  expect(result.missing).toEqual(['GONE 9'])
  expect(result.stale).toEqual(['77', '78'])
  expect(result.ws.codes).toEqual(['MATH 1'])
  expect(result.ws.prefs.pinned).toEqual(['1'])
  expect(result.ws.prefs.excluded).toEqual(['3'])
  const settled = reconcile(result.ws, [course])
  expect(settled).toEqual({ ws: result.ws, missing: [], stale: [] })
  expect(settled.ws).toBe(result.ws)
})
const other = { ...course, code: 'HIST 2', sections: [{ classNumber: '9' }], options: [['9']] } as Course
it('marks courses optional and reads the marks back', () => {
  const ws = toggleCourse(toggleCourse(initial(term), course), other)
  expect(toggleOptional(ws, 'ART 9')).toBe(ws)
  const marked = toggleOptional({ ...ws, option: 2, example: true }, 'HIST 2')
  expect(marked).toMatchObject({ optional: ['HIST 2'], option: 0, example: false })
  expect(parseWorkspace(term, structuredClone(marked))).toEqual(marked)
  expect(toggleOptional(marked, 'HIST 2').optional).toEqual([])
  // Pins keep the mark, and removing or dropping the course clears it.
  expect(changeSection(marked, course, '1', 'pinned').optional).toEqual(['HIST 2'])
  expect(toggleCourse(marked, other).optional).toEqual([])
  const dropped = reconcile(marked, [course])
  expect(dropped.missing).toEqual(['HIST 2'])
  expect(dropped.ws.optional).toEqual([])
})
it('reads a workspace without marks for optional courses and drops marks for other courses', () => {
  const ws = toggleCourse(initial(term), course)
  const { optional, ...rest } = ws
  expect(optional).toEqual([])
  expect(parseWorkspace(term, rest)).toEqual(ws)
  expect(parseWorkspace(term, { ...ws, optional: ['GONE 9', 'MATH 1'] })?.optional).toEqual(['MATH 1'])
})
it('keeps the color of each course while others come and go', () => {
  const named = (code: string) =>
    ({
      code,
      sections: [{ classNumber: code, instructors: [] }],
      options: [[code]],
    }) as unknown as Course
  const [a, b, c, d] = ['ART 1', 'BIOL 2', 'CSCE 3', 'DANC 4'].map(named)
  const all = [a, b, c].reduce(toggleCourse, initial(term))
  expect(all.colors).toEqual({ 'ART 1': 0, 'BIOL 2': 1, 'CSCE 3': 2 })
  expect(parseWorkspace(term, structuredClone(all))).toEqual(all)
  const fewer = toggleCourse(all, a)
  expect(fewer.colors).toEqual({ 'BIOL 2': 1, 'CSCE 3': 2 })
  expect(keepListed(all, [b, c]).colors).toEqual(fewer.colors)
  expect(reconcile(all, [b, c]).ws.colors).toEqual(fewer.colors)
  // The next course takes the free color, however it is added.
  const next = { 'BIOL 2': 1, 'CSCE 3': 2, 'DANC 4': 0 }
  expect(toggleCourse(fewer, d).colors).toEqual(next)
  expect(addCourses(fewer, ['DANC 4']).colors).toEqual(next)
  expect(changeSection(fewer, d, 'DANC 4', 'pinned').colors).toEqual(next)
  // An undo brings the color back, unless another course has it by then.
  const removal = { code: 'ART 1', before: all, after: fewer }
  expect(undoRemoval(toggleOptional(fewer, 'BIOL 2'), removal).colors).toEqual(all.colors)
  expect(undoRemoval(toggleCourse(fewer, d), removal).colors).toEqual({ ...next, 'ART 1': 3 })
})
it('gives a plan without colors, or with damaged ones, the colors by position', () => {
  const ws = toggleCourse(toggleCourse(initial(term), course), other)
  const { colors, ...rest } = ws
  expect(colors).toEqual({ 'MATH 1': 0, 'HIST 2': 1 })
  expect(parseWorkspace(term, rest)).toEqual(ws)
  for (const damaged of [null, 'red', { 'MATH 1': 12, 'GONE 9': 0 }, { 'MATH 1': 0, 'HIST 2': 0 }])
    expect(parseWorkspace(term, { ...ws, colors: damaged })?.colors).toEqual(colors)
})
it('refuses a damaged plan and fills in a preference that is missing or damaged', () => {
  const ws = changeSection(initial(term), course, '1', 'pinned')
  expect(parseWorkspace(term, structuredClone(ws))).toEqual(ws)
  const { prefs } = ws
  for (const damaged of [
    undefined,
    null,
    'MATH 1',
    [],
    {},
    { ...ws, codes: 'MATH 1' },
    { ...ws, codes: [null] },
    { ...ws, codes: Array(11).fill('MATH 1') },
    { ...ws, optional: 'MATH 1' },
    { ...ws, optional: [1] },
    { ...ws, option: -1 },
    { ...ws, option: '0' },
    { ...ws, prefs: undefined },
    { ...ws, prefs: { ...prefs, pinned: [1] } },
    { ...ws, prefs: { ...prefs, excluded: undefined } },
    { ...ws, prefs: { ...prefs, blocked: [null] } },
    { ...ws, prefs: { ...prefs, blocked: [{ day: 1, start: '540', end: 600 }] } },
  ])
    expect(parseWorkspace(term, damaged), JSON.stringify(damaged)).toBeUndefined()
  const { latest, ...missing } = prefs
  expect(parseWorkspace(term, { ...ws, prefs: { ...missing, earliest: '9', theme: 'dark' } })).toEqual(
    ws,
  )
  expect(latest).toBe(1020)
  expect(parseWorkspace(term, { ...ws, prefs: { ...prefs, latest: 900 } })?.prefs.latest).toBe(900)
})
const listed = (code: string, number: string, instructor: string) =>
  ({
    code,
    sections: [{ classNumber: number, instructors: [{ id: instructor, name: 'A' }] }],
    options: [[number]],
  }) as Course
it('drops a course with its pins, marks and instructors once its listing is gone', () => {
  const both = [listed('MATH 1', '1', 'x'), listed('HIST 2', '9', 'y')]
  const ws = {
    ...addCourses(initial(term), ['MATH 1', 'HIST 2']),
    optional: ['HIST 2'],
    option: 3,
    prefs: { ...initial(term).prefs, pinned: ['1'], excluded: ['9'], preferredInstructors: ['x', 'y'] },
  }
  expect(keepListed(ws, both)).toBe(ws)
  expect(keepListed(ws, [both[0]])).toEqual({
    ...ws,
    codes: ['MATH 1'],
    optional: [],
    colors: { 'MATH 1': 0 },
    option: 0,
    prefs: { ...ws.prefs, excluded: [], preferredInstructors: ['x'] },
  })
  // A listing saved again with other class numbers keeps the course and the chosen option.
  expect(keepListed(ws, [listed('MATH 1', '5', 'x'), both[1]])).toMatchObject({
    codes: ['MATH 1', 'HIST 2'],
    option: 3,
    prefs: { pinned: [], excluded: ['9'] },
  })
})
it('prefers an instructor in every section a course has of them', () => {
  const taught = (code: string, ...names: string[]) =>
    ({
      code,
      sections: names.map((name, i) => ({
        classNumber: code + i,
        instructors: [{ id: code + i + '-0', name }],
      })),
    }) as unknown as Course
  const math = taught('MATH 1', 'Ravi Moss', 'Ada Finch', 'Ravi  moss')
  const before = {
    ...addCourses(initial(term), ['MATH 1', 'HIST 2']),
    prefs: { ...initial(term).prefs, preferredInstructors: ['MATH 10-0'] },
  }
  // A plan saved with one section of a person gets the others of that course, and only those.
  const ws = keepListed(before, [math, taught('HIST 2', 'Ravi Moss')])
  expect(ws.prefs.preferredInstructors).toEqual(['MATH 10-0', 'MATH 12-0'])
  expect(keepListed(ws, [math, taught('HIST 2', 'Ravi Moss')])).toBe(ws)
  // So does a section saved later, and the choice outlives the section it was made with.
  const later = {
    ...math,
    sections: [...math.sections.slice(1), ...taught('MATH 9', 'Ravi Moss').sections],
  }
  expect(keepListed(ws, [later, taught('HIST 2')]).prefs.preferredInstructors).toEqual([
    'MATH 12-0',
    'MATH 90-0',
  ])
})
it('finds a schedule again among others, or starts from the first', () => {
  const plan = (math: string[], history = ['9']) => ({ classes: { 'MATH 1': math, 'HIST 2': history } })
  const plans = [plan(['1', '3']), plan(['1', '2']), { classes: { 'MATH 1': ['1', '2'] } }]
  expect(placeOf({ classes: { 'HIST 2': ['9'], 'MATH 1': ['2', '1'] } }, plans)).toBe(1)
  expect(placeOf({ classes: { 'MATH 1': ['1', '2'] } }, plans)).toBe(2)
  expect(placeOf(plan(['4']), plans)).toBe(0)
  expect(placeOf(plan(['1']), [])).toBe(0)
})
it('keeps a course whose listing is saved but cannot be read, with its pins', () => {
  const both = [listed('MATH 1', '1', 'x'), listed('HIST 2', '9', 'y')]
  const ws = {
    ...addCourses(initial(term), ['MATH 1', 'HIST 2']),
    optional: ['MATH 1'],
    option: 3,
    prefs: { ...initial(term).prefs, pinned: ['1'], excluded: ['9'], preferredInstructors: ['x', 'y'] },
  }
  expect(keepListed(ws, [both[1]], ['MATH 1'])).toBe(ws)
  // Only what can be read is scheduled.
  expect(keepListed(ws, [both[1]])).toMatchObject({
    codes: ['HIST 2'],
    optional: [],
    prefs: { pinned: [], excluded: ['9'], preferredInstructors: ['y'] },
  })
  // Once it can be read again, sections that no listing has go as usual.
  const stale = { ...ws, prefs: { ...ws.prefs, pinned: ['1', '77'] } }
  expect(keepListed(stale, [both[1]], ['MATH 1'])).toBe(stale)
  expect(keepListed(stale, both)).toEqual(ws)
  // An unread listing outside the plan keeps nothing in it.
  expect(keepListed(stale, both, ['ART 3'])).toEqual(ws)
  expect(keepListed(ws, [both[1]], ['ART 3']).codes).toEqual(['HIST 2'])
})
it('adds courses in order without repeating one or passing ten', () => {
  const ws = { ...initial(term), codes: ['MATH 1'], option: 4 }
  expect(addCourses(ws, ['MATH 1'])).toBe(ws)
  expect(addCourses(ws, ['HIST 2', 'MATH 1', 'ART 3'])).toMatchObject({
    codes: ['MATH 1', 'HIST 2', 'ART 3'],
    option: 0,
  })
  const many = Array.from({ length: 12 }, (_, i) => 'ART ' + i)
  expect(addCourses(ws, many).codes).toEqual(['MATH 1', ...many.slice(0, 9)])
})
it('undoing a removal restores the course with its place, mark, pins and exclusions', () => {
  const third = { ...other, code: 'ART 3', sections: [{ classNumber: '7' }], options: [['7']] } as Course
  let ws = toggleCourse(toggleCourse(toggleCourse(initial(term), course), other), third)
  ws = toggleOptional(changeSection(ws, course, '2', 'excluded'), 'MATH 1')
  ws = { ...changeSection(ws, course, '1', 'pinned'), option: 3 }
  const after = toggleCourse(ws, course)
  expect(after).toMatchObject({ codes: ['HIST 2', 'ART 3'], optional: [] })
  expect(after.prefs).toMatchObject({ pinned: [], excluded: [] })
  const removal = { code: 'MATH 1', before: ws, after }
  // Undone at once, the earlier workspace returns whole, chosen option included.
  expect(undoRemoval(after, removal)).toBe(ws)
  // After other changes, the course returns to its place and the later changes stay.
  const later = changeSection(toggleOptional(after, 'ART 3'), other, '9', 'excluded')
  expect(undoRemoval(later, removal)).toMatchObject({
    codes: ['MATH 1', 'HIST 2', 'ART 3'],
    optional: ['MATH 1', 'ART 3'],
    prefs: { pinned: ['1'], excluded: ['9', '2'] },
    option: 0,
    example: false,
  })
  // A course saved again since, or a full list, is left alone.
  const again = toggleCourse(later, course)
  expect(undoRemoval(again, removal)).toBe(again)
  const full = { ...later, codes: Array.from({ length: 10 }, (_, i) => 'FULL ' + i) }
  expect(undoRemoval(full, removal)).toBe(full)
})
