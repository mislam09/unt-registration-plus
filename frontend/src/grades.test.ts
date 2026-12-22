import { expect, it } from 'vitest'
import { periodLabel } from '../../shared/grades'
import { instructorLabel, listed, semesterRange } from './grades'

it('words grade periods, team-taught labels and lists for students', () => {
  expect(periodLabel('2018 Spring')).toBe('Spring 2018')
  expect(periodLabel('Fall 2018')).toBe('Fall 2018')
  expect(instructorLabel('Avery Reed')).toBe('Avery Reed')
  expect(instructorLabel('Jordan Silva; Kai Nguyen')).toBe('Jordan Silva & Kai Nguyen (team-taught)')
  expect(listed([])).toBe('')
  expect(listed(['Fall 2018'])).toBe('Fall 2018')
  expect(listed(['Fall 2018', 'Spring 2018'])).toBe('Fall 2018 and Spring 2018')
  expect(listed(['Fall 2018', 'Spring 2018', 'Fall 2017'])).toBe('Fall 2018, Spring 2018 and Fall 2017')
})

it('names one semester, or the first and last of several', () => {
  expect(semesterRange(['2025 Fall', '2025 Fall'])).toBe('Fall 2025')
  expect(semesterRange(['2024 Fall', '2025 Summer', '2023 Spring'])).toBe('Spring 2023 to Summer 2025')
})
