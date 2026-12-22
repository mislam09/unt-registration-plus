// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildingCampus, campusBuildings } from './buildings'
import { meetings } from './meetings'
import { campusNames, unverifiedCampus } from '../../shared/public'

const placed = (room: string) => meetings('Monday 10:00AM to 10:50AM', room)[0]
const campus = (room: string) => placed(room).campus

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

  it('writes the codes of buildings in capitals, and nothing else', () => {
    for (const [room, expected] of [
      ['Wh 317', 'WH 317'],
      ['Musa 113A', 'MUSA 113A'],
      ['NTDP B185', 'NTDP B185'],
      ['Frisco Landing 150', 'Frisco Landing 150'],
      ['UNT Internet Course', 'UNT Internet Course'],
    ])
      expect(placed(room).room).toBe(expected)
    // Patterns at one time are one meeting, which names a room once however the page writes it.
    const twice = 'Monday 10:00AM to 10:50AM\nMonday 10:00AM to 10:50AM'
    expect(meetings(twice, 'Art 318\nART 318').map((m) => m.room)).toEqual(['ART 318'])
    expect(meetings(twice, 'Gab 105\nFrisco Landing 150')).toEqual([])
    expect(meetings(twice, 'Gab 105\nWh 317').map((m) => m.room)).toEqual(['GAB 105 / WH 317'])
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
