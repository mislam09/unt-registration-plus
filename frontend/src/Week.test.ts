import { expect, it } from 'vitest'
import { shortNames } from '../../shared/instructors'
import { knownMode, locations, nameParts } from './Week'
import type { Meeting, Section } from '../../shared/model'

// Synthetic sections in the shapes the catalog and saved listings produce.
const section = (mode: string, timing: Section['timing'], meetings: Partial<Meeting>[] = []) =>
  ({ mode, timing, meetings: meetings.map((m) => ({ day: 1, start: 540, end: 590, ...m })) }) as Section

it('treats an unconfirmed instruction mode as unknown', () => {
  expect(knownMode(section('Unconfirmed', 'scheduled'))).toBe('')
  expect(knownMode(section('In person', 'scheduled'))).toBe('In person')
  expect(knownMode(section('Online', 'async'))).toBe('Online')
})

it('names rooms, then a confirmed mode, and never shows the raw unconfirmed mode', () => {
  const room = { room: 'GAB 105', campus: 'Denton' }
  expect(locations(section('Unconfirmed', 'scheduled', [room]))).toBe('GAB 105 · Denton')
  expect(locations(section('Unconfirmed', 'scheduled', [{ room: null, campus: null }]))).toBe(
    'Location to be announced',
  )
  expect(locations(section('In person', 'scheduled', [{ room: null, campus: null }]))).toBe(
    'In person · Location to be announced',
  )
  expect(locations(section('Online', 'async'))).toBe('Online')
  expect(locations(section('Online', 'unknown'))).toBe('Online')
  expect(locations(section('Unconfirmed', 'async'))).toBe('Instruction mode unconfirmed')
  expect(locations(section('Unconfirmed', 'unknown'))).toBe('Location to be announced')
  // Lessons and research have no room in myUNT for good.
  expect(locations(section('Unconfirmed', 'arranged'))).toBe('No set room')
  expect(locations(section('In person', 'arranged'))).toBe('In person · No set room')
})

it('shortens a name to its last name and never to what follows it', () => {
  const parts = (...names: string[]) => {
    const short = shortNames(names)
    return names.map((name, i) => nameParts(name, short[i]))
  }
  expect(parts('Theo J Halloway Jr', 'Owen Lee Marchetti II')).toEqual([
    ['Theo J ', 'Halloway', ' Jr'],
    ['Owen Lee ', 'Marchetti', ' II'],
  ])
  expect(parts('Ines De La Rosa')).toEqual([['Ines ', 'De La Rosa', '']])
  expect(parts('Staff')).toEqual([['', 'Staff', '']])
  // Two people of one last name keep the initials that tell them apart.
  expect(parts('Wren Halloway', 'Theo Halloway Jr')).toEqual([
    ['', 'W. Halloway', ''],
    ['', 'T. Halloway', ''],
  ])
})
