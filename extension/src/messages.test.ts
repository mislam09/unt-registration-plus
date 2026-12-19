import { expect, it } from 'vitest'
import { supported, validMessage } from './messages'

it('limits adapters to known PeopleSoft search pages', () => {
  const url = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  expect(supported(url)).toBe(true)
  expect(supported(url.replace('ps_4', 'ps'))).toBe(true)
  expect(supported(url.replace('my.unt.edu', 'my.unt.edu.example.com'))).toBe(false)
  expect(supported(url.replace('MD_SP', 'ENROLL'))).toBe(false)
})
it('rejects unexpected commands and invalid identifiers', () => {
  expect(validMessage({ type: 'history', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'history', code: 'https://example.org' })).toBe(false)
  expect(validMessage({ type: 'save', capture: {} })).toBe(false)
  expect(validMessage({ type: 'unknown' })).toBe(false)
  expect(validMessage(null)).toBe(false)
})
