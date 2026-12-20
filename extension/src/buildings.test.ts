// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildingCampus, campusBuildings } from './buildings'
import { meetings } from './parser'
import { unverifiedCampus } from '../../shared/public'

const campus = (room: string) => meetings('Monday 10:00AM to 10:50AM', room)[0].campus

describe('building directory', () => {
  it.each([
    ['GAB 105', 'Denton'],
    ['chem 109', 'Denton'],
    ['MGVB 140', 'Denton'],
    ['NTDP B185', 'Discovery Park'],
    ['NTRP B185', 'Discovery Park'],
    ['FRLD 260', 'Frisco'],
    ['FRIP 218', 'Inspire Park'],
  ])('places %s at %s', (room, expected) => {
    expect(campus(room)).toBe(expected)
  })

  it('leaves unknown codes and buildings at other sites unverified', () => {
    for (const room of ['XYZ 110', 'AST1 101', 'WRLB 100', 'CHEC 200', 'NTDPX 1'])
      expect(campus(room)).toBe(unverifiedCampus)
    expect(campus('UNT Internet Course')).toBeNull()
  })

  it('lists each code once', () => {
    const codes = Object.values(campusBuildings).flat()
    expect(buildingCampus.size).toBe(codes.length)
    for (const code of codes) expect(code).toMatch(/^[A-Z][A-Z0-9]{1,7}$/)
  })
})
