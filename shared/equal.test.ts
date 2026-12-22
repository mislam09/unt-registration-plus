import { expect, it } from 'vitest'
import { equal } from './equal'

const meeting = { day: 1, start: 600, end: 650, room: 'GAB 105', campus: 'Denton', starts: null }
const sorted = Object.fromEntries(Object.entries(meeting).sort(([a], [b]) => (a < b ? -1 : 1)))

it('goes by what plain data says, not by the order of its fields', () => {
  expect(JSON.stringify(sorted)).not.toBe(JSON.stringify(meeting))
  expect(equal(sorted, meeting)).toBe(true)
  expect(equal([['async', [sorted]]], [['async', [meeting]]])).toBe(true)
  expect(equal({ ...meeting, ends: undefined }, sorted)).toBe(true)
  expect(equal(undefined, undefined)).toBe(true)
})

it.each([
  ['another value', { ...sorted, start: 605 }, meeting],
  ['a missing field', { ...sorted, room: undefined }, meeting],
  ['a field more', sorted, { ...meeting, ends: '2027-05-07' }],
  ['null for no value', { ends: null }, {}],
  ['another order of a list', [1, 2], [2, 1]],
  ['a longer list', [1], [1, 2]],
  ['a list for an object', [], {}],
  ['a text for a number', { day: '1' }, { day: 1 }],
  ['nothing', undefined, meeting],
])('tells %s apart', (_, a, b) => {
  expect(equal(a, b)).toBe(false)
  expect(equal(b, a)).toBe(false)
})
