import { expect, it } from 'vitest'
import { distinctNames, labelsFor, reviewsUrl } from './instructors'
import type { History } from './model'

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

it('keeps one of the names spelled alike', () => {
  expect(distinctNames(['Avery Reed', 'Kai Nguyen', 'AVERY  Reed', ' ', 'Kai Nguyen'])).toEqual([
    'Avery Reed',
    'Kai Nguyen',
  ])
})

it('searches the reviews of an instructor at this university', () => {
  expect(reviewsUrl('Zoë Reed & Co')).toBe(
    'https://www.ratemyprofessors.com/search/professors?q=Zo%C3%AB%20Reed%20%26%20Co%20University%20of%20North%20Texas',
  )
})
