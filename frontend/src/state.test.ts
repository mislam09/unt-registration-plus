// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { changeSection, initial, readWorkspace, saveWorkspace, toggleCourse } from './state'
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
