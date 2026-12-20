import { expect, it } from 'vitest'
import { instructorLabel, labelFor, periodLabel } from './grades'
import type { History } from '../../shared/model'

// Synthetic labels in the shape of the grade import: display names, team-taught ones joined by "; ".
const records = ['Avery Reed', 'Jordan Silva; Kai Nguyen', 'Mina Chen, Jr.'].map(
  (instructor) => ({ instructor }) as History,
)

it('matches an instructor only to a label spelled the same apart from case and spacing', () => {
  expect(labelFor('Avery Reed', records)).toBe('Avery Reed')
  expect(labelFor('  AVERY   reed ', records)).toBe('Avery Reed')
  expect(labelFor('Mina Chen, Jr.', records)).toBe('Mina Chen, Jr.')
  for (const name of ['Avery R. Reed', 'Reed, Avery', 'A. Reed', 'Avery Reedy', 'Mina Chen', ''])
    expect(labelFor(name, records)).toBeUndefined()
  // One instructor of a team-taught section is not the whole team.
  expect(labelFor('Jordan Silva', records)).toBeUndefined()
  expect(labelFor('Kai Nguyen', records)).toBeUndefined()
})

it('words grade periods and team-taught labels for students', () => {
  expect(periodLabel('2018 Spring')).toBe('Spring 2018')
  expect(periodLabel('Fall 2018')).toBe('Fall 2018')
  expect(instructorLabel('Avery Reed')).toBe('Avery Reed')
  expect(instructorLabel('Jordan Silva; Kai Nguyen')).toBe('Jordan Silva & Kai Nguyen (team-taught)')
})
