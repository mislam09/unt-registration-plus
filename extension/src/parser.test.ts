// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readCourse, searchRows, meetings } from './parser'
import grid from '../fixtures/class-options.html?raw'
import results from '../fixtures/search.html?raw'

describe('public PeopleSoft pages', () => {
  it('identifies search titles and ignores malformed or hidden results', () => {
    document.body.innerHTML = results
    expect(searchRows(document).map((r) => r.code)).toEqual(['CSCE 1030'])
    document.querySelector('li')!.hidden = true
    expect(searchRows(document)).toEqual([])
    document.body.innerHTML = results.replace('CSCE 1030', 'Student Homepage')
    expect(searchRows(document)).toEqual([])
  })
  it('preserves linked options and deduplicates shared components', () => {
    document.body.innerHTML = grid
    const data = readCourse(document)!
    expect(data.term).toBe('2027 Spring')
    expect(data.course.options).toEqual([
      ['90001', '90002'],
      ['90001', '90003'],
      ['90004', '90005'],
    ])
    expect(data.course.sections).toHaveLength(5)
    expect(data.course.sections[0].timing).toBe('unknown')
    expect(data.course.sections[1].meetings[0]).toMatchObject({
      day: 1,
      start: 640,
      end: 810,
      campus: 'Discovery Park',
    })
    expect(data.course.sections[3].meetings.map((m) => m.day)).toEqual([2, 4])
  })
  it('ignores changed row counters and never saves a partially parsed bundle', () => {
    document.body.innerHTML = grid
      .replaceAll('win4div', 'win57div')
      .replaceAll('$294$$', '$902$$')
      .replace('Section 301', 'Bad 301')
    expect(readCourse(document)?.course.options).toHaveLength(2)
    document.getElementById('TERM_VAL_TBL_DESCR')!.remove()
    expect(readCourse(document)).toBeNull()
  })
  it('handles noon, midnight and multiple patterns without guessing', () => {
    expect(
      meetings('Sunday 12:00AM to 12:30AM Tuesday Thursday 12:30PM to 1:50PM', 'FRLD 100').map(
        (m) => m.start,
      ),
    ).toEqual([0, 750, 750])
    expect(meetings('Monday10:00AM to 10:50AM', '')).toHaveLength(1)
    expect(meetings('Monday 10:00AM to 12:50PM and by appointment', '')).toEqual([])
    expect(meetings('Friday 15:00AM to 3:00PM', '')).toEqual([])
  })
})
