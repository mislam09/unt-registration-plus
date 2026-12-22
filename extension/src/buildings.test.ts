// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildingCampus, campusBuildings } from './buildings'
import { meetings } from './meetings'
import { campusNames, unverifiedCampus } from '../../shared/public'

const campus = (room: string) => meetings('Monday 10:00AM to 10:50AM', room)[0].campus

describe('building directory', () => {
  it.each([
    ['GAB 105', 'Denton'],
    ['chem 109', 'Denton'],
    ['AUDB 112', 'Denton'],
    ['ENV 120', 'Denton'],
    ['NTDP B185', 'Discovery Park'],
    ['NTRP B185', 'Discovery Park'],
    ['FRLD 260', 'Frisco'],
    ['FRIP 218', 'Inspire Park'],
    // The grid has some rooms of these two buildings in words.
    ['Frisco Landing 150', 'Frisco'],
    ['Frisco Inspire Park 218', 'Inspire Park'],
  ])('places %s at %s', (room, expected) => {
    expect(campus(room)).toBe(expected)
  })

  it('leaves unknown codes and buildings at other sites unverified', () => {
    const rooms = [
      'XYZ 110',
      'AUD 112',
      'EESAT 120',
      'NTDPX 1',
      'MGVB 140',
      'VICT 101',
      'AST1 101',
      'WRLB 100',
      'CHEC 200',
      'NTCL 100',
      'Frisco 100',
      'Frisco Landings 1',
    ]
    for (const room of rooms) expect(campus(room)).toBe(unverifiedCampus)
    expect(campus('UNT Internet Course')).toBeNull()
  })

  it('suggests every campus it assigns', () => {
    expect(Object.keys(campusBuildings)).toEqual([...campusNames])
  })

  it('lists each code once', () => {
    const codes = Object.values(campusBuildings).flat()
    expect(buildingCampus.size).toBe(codes.length)
    for (const code of codes) expect(code).toMatch(/^[A-Z][A-Z0-9]{1,7}$/)
  })
})
