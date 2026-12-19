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
it('accepts only well-formed workspaces from another tab', () => {
  const ws = toggleCourse(initial(term), course)
  expect(parseWorkspace(term, JSON.stringify(ws))).toEqual(ws)
  expect(parseWorkspace(term, null)).toBeUndefined()
  expect(parseWorkspace(term, JSON.stringify({ ...ws, codes: 'MATH 1' }))).toBeUndefined()
  expect(parseWorkspace(term, '{"codes":[]')).toBeUndefined()
})
