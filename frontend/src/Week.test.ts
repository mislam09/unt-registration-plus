import { afterEach, expect, it, vi } from 'vitest'
import { shortNames } from '../../shared/instructors'
import { unverifiedCampus } from '../../shared/public'
import { alreadyStarted, knownMode, locations, nameParts, seatSummary, timesAndCampus } from './Week'
import type { Meeting, Section, Term } from '../../shared/model'

// Synthetic sections in the shapes the catalog and saved listings produce.
const section = (mode: string, timing: Section['timing'], meetings: Partial<Meeting>[] = []) =>
  ({ mode, timing, meetings: meetings.map((m) => ({ day: 1, start: 540, end: 590, ...m })) }) as Section

afterEach(() => vi.useRealTimers())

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
  expect(locations(section('Unconfirmed', 'async'))).toBe('Instruction mode unknown')
  expect(locations(section('Unconfirmed', 'unknown'))).toBe('Location to be announced')
  expect(
    locations(section('In person', 'scheduled', [{ room: 'ART 280', campus: unverifiedCampus }])),
  ).toBe('ART 280 · Campus unknown')
  // Lessons and research have no room in myUNT for good.
  expect(locations(section('Unconfirmed', 'arranged'))).toBe('No set room')
  expect(locations(section('In person', 'arranged'))).toBe('In person · No set room')
})

const spring = { kind: 'official', starts: '2027-01-11', ends: '2027-05-07' } as Term

it('names a campus after the times only when the class is away from the main one', () => {
  const held = (...campuses: (string | null)[]) =>
    timesAndCampus(
      section(
        'In person',
        'scheduled',
        campuses.map((campus, i) => ({ day: i + 1, campus })),
      ),
      spring,
    )
  expect(held('Frisco', 'Frisco')).toBe('Mon / Tue · 9:00–9:50 AM · Frisco')
  expect(held('Denton', 'Discovery Park')).toBe('Mon / Tue · 9:00–9:50 AM · Discovery Park')
  for (const campus of ['Denton', null, unverifiedCampus])
    expect(held(campus)).toBe('Mon · 9:00–9:50 AM')
  expect(timesAndCampus(section('Online', 'async'), spring)).toBe('No set times')
})

it('says how many seats are left', () => {
  const left = (seats: number | null, capacity: number | null) =>
    seatSummary({ status: 'Open', seats, capacity } as Section)
  expect(left(17, 40)).toBe('Open · 17 of 40 seats left')
  expect(left(1, 40)).toBe('Open · 1 of 40 seats left')
  expect(left(1, null)).toBe('Open · 1 seat left')
  expect(left(5, null)).toBe('Open · 5 seats left')
  expect(left(null, 40)).toBe('Open')
})

it('marks a class with dates of its own from the day after its first', () => {
  const winter = { starts: '2026-12-14', ends: '2027-01-08' }
  const online = { ...section('Online', 'async'), ...winter }
  const held = section('In person', 'scheduled', [
    { starts: '2027-03-15', ends: '2027-05-07' },
    { day: 3, ...winter },
  ])
  const on = (day: string, s: Section) => {
    vi.setSystemTime(new Date(day + 'T12:00:00'))
    return alreadyStarted(s, spring)
  }
  vi.useFakeTimers()
  for (const s of [online, held]) {
    expect(on('2026-12-13', s)).toBe(false)
    expect(on('2026-12-14', s)).toBe(false)
    expect(on('2026-12-15', s)).toBe(true)
  }
  // Every class of the term has begun by February, which needs no mark.
  const { starts, ends } = spring
  for (const dates of [{}, { starts, ends }]) {
    expect(on('2027-02-01', section('In person', 'scheduled', [dates]))).toBe(false)
    expect(on('2027-02-01', { ...section('Online', 'async'), ...dates })).toBe(false)
  }
  // Nor does one that is held all term with an exam on a date of its own, or in two parts.
  const exam = { day: 5, starts: '2027-02-26', ends: '2027-02-26' }
  const halves = [
    { starts, ends: '2027-03-05' },
    { starts: '2027-03-08', ends },
  ]
  for (const meetings of [[{}, exam], [{ starts, ends }, exam], halves])
    expect(on('2027-03-01', section('In person', 'scheduled', meetings))).toBe(false)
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
