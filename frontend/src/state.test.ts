// @vitest-environment jsdom
import { expect, it } from 'vitest'
import {
  changeSection,
  initial,
  parseWorkspace,
  readWorkspace,
  reconcile,
  saveWorkspace,
  toggleCourse,
  toggleOptional,
  undoRemoval,
} from './state'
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

it('keeps pins only for compatible sections of a saved course', () => {
  const ws = changeSection(initial(term), course, '1', 'pinned')
  const withLab = changeSection(ws, course, '2', 'pinned')
  const replaced = changeSection(withLab, course, '3', 'pinned')
  expect(replaced.prefs.pinned).toEqual(['1', '3'])
  expect(changeSection(replaced, course, '3', 'excluded').prefs.pinned).toEqual(['1'])
  expect(toggleCourse(replaced, course).prefs.pinned).toEqual([])
})
it('persists only within a term', () => {
  const ws = toggleCourse(initial(term), course)
  expect(saveWorkspace(term, ws)).toBe(true)
  expect(readWorkspace(term)).toEqual(ws)
  expect(readWorkspace({ ...term, id: 'b' }).codes).toEqual([])
})
it('recovers from corrupted browser storage', () => {
  localStorage.setItem('planner:v1:a', '{')
  expect(readWorkspace(term)).toEqual(initial(term))
})
it('saves a course when pinning but never when excluding an unsaved section', () => {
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
  expect(result.stale).toBe(2)
  expect(result.ws.codes).toEqual(['MATH 1'])
  expect(result.ws.prefs.pinned).toEqual(['1'])
  expect(result.ws.prefs.excluded).toEqual(['3'])
  const settled = reconcile(result.ws, [course])
  expect(settled.ws).toBe(result.ws)
})
const other = { ...course, code: 'HIST 2', sections: [{ classNumber: '9' }], options: [['9']] } as Course
it('marks saved courses optional and persists the marks with the term', () => {
  const ws = toggleCourse(toggleCourse(initial(term), course), other)
  expect(toggleOptional(ws, 'ART 9')).toBe(ws)
  const marked = toggleOptional({ ...ws, option: 2, sample: true }, 'HIST 2')
  expect(marked).toMatchObject({ optional: ['HIST 2'], option: 0, sample: false })
  expect(saveWorkspace(term, marked)).toBe(true)
  expect(readWorkspace(term).optional).toEqual(['HIST 2'])
  expect(readWorkspace({ ...term, id: 'b' }).optional).toEqual([])
  expect(toggleOptional(marked, 'HIST 2').optional).toEqual([])
  // Pins keep the mark, and removing or dropping the course clears it.
  expect(changeSection(marked, course, '1', 'pinned').optional).toEqual(['HIST 2'])
  expect(toggleCourse(marked, other).optional).toEqual([])
  const dropped = reconcile(marked, [course])
  expect(dropped.missing).toEqual(['HIST 2'])
  expect(dropped.ws.optional).toEqual([])
})
it('reads workspaces saved without optional courses and drops marks for unsaved courses', () => {
  const ws = toggleCourse(initial(term), course)
  const { optional, ...older } = ws
  expect(optional).toEqual([])
  expect(parseWorkspace(term, JSON.stringify(older))).toEqual(ws)
  expect(
    parseWorkspace(term, JSON.stringify({ ...ws, optional: ['GONE 9', 'MATH 1'] }))?.optional,
  ).toEqual(['MATH 1'])
  expect(parseWorkspace(term, JSON.stringify({ ...ws, optional: 'MATH 1' }))).toBeUndefined()
  expect(parseWorkspace(term, JSON.stringify({ ...ws, optional: [1] }))).toBeUndefined()
})
it('accepts only well-formed workspaces from another tab', () => {
  const ws = toggleCourse(initial(term), course)
  expect(parseWorkspace(term, JSON.stringify(ws))).toEqual(ws)
  expect(parseWorkspace(term, null)).toBeUndefined()
  expect(parseWorkspace(term, JSON.stringify({ ...ws, codes: 'MATH 1' }))).toBeUndefined()
  expect(parseWorkspace(term, '{"codes":[]')).toBeUndefined()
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
    sample: false,
  })
  // A course saved again since, or a full list, is left alone.
  const again = toggleCourse(later, course)
  expect(undoRemoval(again, removal)).toBe(again)
  const full = { ...later, codes: Array.from({ length: 10 }, (_, i) => 'FULL ' + i) }
  expect(undoRemoval(full, removal)).toBe(full)
})
