import { expect, it } from 'vitest'
import { periodLabel } from '../../shared/grades'
import { instructorLabel, labelsFor, listed, semesterRange } from './grades'
import type { History } from '../../shared/model'

// Synthetic labels in the shape of the grade import: display names, team-taught ones joined by "; ".
const records = ['Avery Reed', 'Jordan Silva; Kai Nguyen', 'Mina Chen, Jr.', 'Avery Reed'].map(
  (instructor) => ({ instructor }) as History,
)

it('matches an instructor only to labels spelled the same after compatibility normalization, case and spacing', () => {
  expect(labelsFor('Avery Reed', records)).toEqual(['Avery Reed'])
  expect(labelsFor('  AVERY   reed ', records)).toEqual(['Avery Reed'])
  // Full-width letters are compatibility forms of the plain ones.
  expect(labelsFor('Ａｖｅｒｙ Ｒｅｅｄ', records)).toEqual(['Avery Reed'])
  expect(labelsFor('Mina Chen, Jr.', records)).toEqual(['Mina Chen, Jr.'])
  for (const name of ['Avery R. Reed', 'Reed, Avery', 'A. Reed', 'Avery Reedy', 'Mina Chen', ''])
    expect(labelsFor(name, records)).toEqual([])
  // One instructor of a team-taught section is not the whole team.
  expect(labelsFor('Jordan Silva', records)).toEqual([])
  expect(labelsFor('Kai Nguyen', records)).toEqual([])
})

it('returns every spelling of a name that grade files record differently', () => {
  // Synthetic periods: each grade file unifies case only within itself.
  const spelled = [
    { period: '2018 Fall', instructor: 'Mina McDonald' },
    { period: '2018 Spring', instructor: 'Mina Mcdonald' },
    { period: '2017 Fall', instructor: 'Mina Mcdonald' },
    { period: '2017 Fall', instructor: 'Mina McDonaldson' },
  ] as History[]
  expect(labelsFor('Mina McDonald', spelled)).toEqual(['Mina McDonald', 'Mina Mcdonald'])
})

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
