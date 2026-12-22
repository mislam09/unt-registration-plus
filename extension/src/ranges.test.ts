import { expect, it } from 'vitest'
import { ranges } from './ranges'

it.each([
  [['27'], '27'],
  [['1', '2'], '1, 2'],
  [['3', '1', '2', '7'], '1–3, 7'],
  [['9', '10', '11', '10', '13', '14'], '9–11, 13, 14'],
])('writes %j as %s', (numbers, text) => {
  expect(ranges(numbers)).toBe(text)
})
