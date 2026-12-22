// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import {
  cellOf,
  readOptions,
  searchRows,
  noFacts,
  readFacts,
  withFacts,
  units,
  classDetail,
} from './parser'
import { meetings } from './meetings'
import { unverifiedCampus, validCapture } from '../../shared/public'
import grid from '../fixtures/class-options.html?raw'
import states from '../fixtures/class-states.html?raw'
import results from '../fixtures/search.html?raw'
import sessions from '../fixtures/class-sessions.html?raw'
import details from '../fixtures/class-detail-details.html?raw'
import enrollment from '../fixtures/class-detail-enrollment.html?raw'
import dates from '../fixtures/class-detail-meetings.html?raw'

const spring = { starts: '2027-01-11', ends: '2027-05-07' }
const undated = { starts: null, ends: null }

/** Adds Section 101 as a second component of a class-sessions row, with these fields of its own. */
function shared(row: number, fields: Record<string, string>) {
  const spans = Object.entries({
    MTG_SCHED_L: 'Friday 9:00AM to 9:50AM',
    MTG_LOC_LONG: 'GAB 105',
    ...fields,
  }).map(([name, value]) => `<span id="SSR_CLSRCH_F_WK_SSR_${name}_2$${row}">${value}</span>`)
  document
    .getElementById('SSR_CLS_DTLS_VW$0_row_' + row)!
    .insertAdjacentHTML(
      'beforeend',
      `<td><a id="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_2$295$$${row}">Section 101 - Class Nbr 92101</a>` +
        spans.join('') +
        '</td>',
    )
}

beforeAll(() => {
  // jsdom has no innerText. Chromium returns line breaks for <br> and around <p>, and collapses other
  // whitespace.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      const copy = this.cloneNode(true) as HTMLElement
      for (const br of copy.querySelectorAll('br')) br.replaceWith('\u0001')
      for (const p of copy.querySelectorAll('p')) p.prepend('\u0001\u0001')
      return copy
        .textContent!.replace(/\s+/g, ' ')
        .replace(/ ?\u0001 ?/g, '\n')
        .trim()
    },
  })
})

describe('public PeopleSoft pages', () => {
  it('identifies search titles and ignores malformed or hidden results', () => {
    document.body.innerHTML = results
    expect(searchRows(document).map((r) => r.code)).toEqual(['CSCE 1030'])
    document.querySelector('li')!.hidden = true
    expect(searchRows(document)).toEqual([])
    document.body.innerHTML = results.replace('CSCE 1030', 'Student Homepage')
    expect(searchRows(document)).toEqual([])
  })
  it('reads the full title of a result, and none where the page shows none', () => {
    const title = (text: string) => {
      document.body.innerHTML = results.replace('Example course', text)
      return searchRows(document).map((r) => r.title)
    }
    expect(title('Mass Communication\u0007 and&nbsp; Society.')).toEqual([
      'Mass Communication and Society',
    ])
    expect(title('Criminology. 3600. Criminology')).toEqual(['Criminology'])
    expect(title('History of the U.S.')).toEqual(['History of the U.S.'])
    expect(title('')).toEqual([''])
    expect(title('x'.repeat(161))).toEqual([''])
    expect(title('<input value="Typed" />')).toEqual([''])
    document.querySelector('[id*="PTS_LIST_SUMMARY"]')!.remove()
    expect(searchRows(document)).toMatchObject([{ code: 'CSCE 1030', title: '' }])
  })
  it('preserves linked options and deduplicates shared components', () => {
    document.body.innerHTML = grid
    const data = readOptions(document).capture!
    expect(data.term).toBe('2027 Spring')
    expect(data.course.options).toEqual([
      ['90001', '90002'],
      ['90001', '90003'],
      ['90004', '90005'],
    ])
    expect(data.course.sections).toHaveLength(5)
    expect(data.course.sections[0]).toMatchObject({
      classNumber: '90001',
      mode: 'Online',
      timing: 'async',
      meetings: [],
      status: 'Open',
      seats: 4,
      capacity: 20,
    })
    expect(data.course.sections[1].meetings[0]).toMatchObject({
      day: 1,
      start: 640,
      end: 810,
      campus: 'Discovery Park',
    })
    expect(data.course.sections[1].instructors).toEqual([{ id: '90002-0', name: 'Instructor Sample' }])
    expect(data.course.sections[3].meetings.map((m) => m.day)).toEqual([2, 4])
  })
  it('treats "None" as asynchronous only in the UNT Internet Course room', () => {
    document.body.innerHTML = grid.replaceAll('>UNT Internet Course<', '>NTDP F218<')
    expect(readOptions(document).capture!.course.sections[0]).toMatchObject({
      timing: 'arranged',
      meetings: [],
    })
    document.body.innerHTML = grid.replaceAll('>UNT Internet Course<', '>UNT Internet Course<br />TBA<')
    expect(readOptions(document).capture!.course.sections[0].timing).toBe('unknown')
    // A shared component read differently in two rows makes the listing inconsistent.
    document.body.innerHTML = grid.replace('>UNT Internet Course<', '>NTDP F218<')
    expect(readOptions(document).capture).toBeNull()
  })
  it('tells a class without set times from one whose times are not there yet', () => {
    // Lessons and research have "None" for their days for good, with a room or without a room field.
    const timing = (schedule: string, room: string | null) => {
      document.body.innerHTML = grid
        .replaceAll(/(MTG_SCHED_L_1\$134\$\$[01]"[^>]*>)None/g, '$1' + schedule)
        .replaceAll('>UNT Internet Course<', '>' + room + '<')
      if (room === null)
        for (const cell of document.querySelectorAll('span[id*="MTG_LOC_LONG_1$"]')) cell.remove()
      const { capture } = readOptions(document)
      expect(validCapture(capture)).toBe(true)
      return capture!.course.sections[0].timing
    }
    expect(timing('None', null)).toBe('arranged')
    expect(timing('None', 'None')).toBe('arranged')
    expect(timing('None', 'UNT Internet Course')).toBe('async')
    for (const schedule of ['TBA', 'To be Announced', '', 'Monday', 'By appointment'])
      expect(timing(schedule, 'None'), schedule).toBe('unknown')
  })
  it('keeps the dates of every class, also of one without set times', () => {
    // An online class of the three weeks before the term, as myUNT lists it.
    document.body.innerHTML = grid.replaceAll(
      /(MTG_DT_LONG_1\$88\$\$[01]"[^>]*>)[^<]*/g,
      '$112/14/2026&nbsp;- 01/08/2027',
    )
    const { capture } = readOptions(document)
    expect(capture!.course.sections[0]).toMatchObject({
      timing: 'async',
      meetings: [],
      starts: '2026-12-14',
      ends: '2027-01-08',
    })
    expect(capture!.course.sections[3]).toMatchObject(spring)
    expect(validCapture(capture)).toBe(true)
    // Two ranges reach from the first date to the last, and one that cannot be read tells nothing.
    const cell = document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_DT_LONG_1$88$$3')!
    const dates = (html: string) => {
      cell.innerHTML = html
      const { starts, ends } = readOptions(document).capture!.course.sections[3]
      return [starts, ends]
    }
    expect(dates('03/08/2027 - 05/07/2027<br>01/11/2027 - 03/05/2027')).toEqual(Object.values(spring))
    for (const html of ['01/11/2027 - 03/05/2027<br>TBA', 'TBA', ''])
      expect(dates(html), html).toEqual([null, null])
  })
  it('lists an instructor of two meeting times once', () => {
    document.body.innerHTML = grid
    document.getElementById('SSR_CLSRCH_F_WK_SSR_INSTR_LONG_2$161$$0')!.innerHTML =
      'Sample,Avery J.<br><br>Sample,Avery J.<br><br>Example,Robin'
    const section = readOptions(document).capture!.course.sections.find((s) => s.classNumber === '90002')
    expect(section!.instructors).toEqual([
      { id: '90002-0', name: 'Avery J. Sample' },
      { id: '90002-1', name: 'Robin Example' },
    ])
  })
  it('reads how many options a long list has and the button that shows them', () => {
    const rest = (count: string, button = 'Display 35 More') => {
      document.body.innerHTML =
        grid +
        `<span class="ps_box-value" id="SSR_CLSRCH_F_WK_SSR_MSG_TEXT">${count}</span>` +
        `<a id="SSR_CLSRCH_F_WK_SSR_CHANGE_BTN" class="ps-button" role="button">${button}</a>`
      return readOptions(document).rest
    }
    expect(rest('1 - 50 of 85 options')).toEqual({ total: 85, button: 'Display 35 More' })
    expect(rest('1 - 50 of 85 options', 'Change')).toEqual({ total: 85, button: '' })
    // The page counts the options in the same place once all of them are there.
    for (const count of ['3 options', '1 option', '1 - 3 of 3 options', '', 'Class Options'])
      expect(rest(count), count).toBeNull()
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MSG_TEXT')!.textContent = '1 - 50 of 85 options'
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MSG_TEXT')!.hidden = true
    expect(readOptions(document).rest).toBeNull()
  })
  it('ignores changed row counters and never saves a partially parsed bundle', () => {
    document.body.innerHTML = grid
      .replaceAll('win4div', 'win57div')
      .replaceAll('$294$$', '$902$$')
      .replace('Section 301', 'Bad 301')
    expect(readOptions(document).capture?.course.options).toEqual([
      ['90001', '90003'],
      ['90004', '90005'],
    ])
    expect(readOptions(document).unread).toBe(1)
    document.getElementById('TERM_VAL_TBL_DESCR')!.remove()
    expect(readOptions(document).capture).toBeNull()
  })
  it('counts a visible option without a readable class link beside readable ones', () => {
    const read = (edit: (row: Element) => void) => {
      document.body.innerHTML = grid
      edit(document.getElementById('SSR_CLS_DTLS_VW$0_row_1')!)
      const { capture, unread, rows } = readOptions(document)
      return [capture?.course.options, unread, rows]
    }
    const others = [
      ['90001', '90002'],
      ['90004', '90005'],
    ]
    const links = (row: Element) => [...row.querySelectorAll('a[id*="CMPNT_DESCR"]')]
    // Links with other IDs, plain text in their place, and links myUNT shows nobody.
    const unknown = (row: Element) =>
      links(row).forEach((a) => (a.id = a.id.replace('CMPNT_DESCR', 'COMPONENT')))
    const plain = (row: Element) => links(row).forEach((a) => a.replaceWith(a.textContent!))
    const hidden = (row: Element) => links(row).forEach((a) => ((a as HTMLElement).hidden = true))
    for (const edit of [unknown, plain, hidden]) expect(read(edit)).toEqual([others, 1, 3])
    // A hidden row is no option the student could miss.
    expect(read((row) => ((row as HTMLElement).hidden = true))).toEqual([others, 0, 2])
  })
  it('counts the option rows on the page when it can read none of them', () => {
    const read = (html: string) => {
      document.body.innerHTML = html
      const { code, capture, rows } = readOptions(document)
      expect(capture).toBeNull()
      return [code, rows]
    }
    expect(read(grid.replaceAll('Section ', 'Class '))).toEqual(['CSCE 1030', 3])
    // Rows whose links have other IDs, or whose components disagree, hold no readable option either.
    expect(read(grid.replaceAll('CMPNT_DESCR', 'COMPONENT'))).toEqual(['CSCE 1030', 3])
    expect(read(grid.replace('>UNT Internet Course<', '>NTDP F218<'))).toEqual(['CSCE 1030', 3])
    expect(read(grid.replace('2027 Spring', 'Spring'))).toEqual(['CSCE 1030', 3])
    expect(read(grid.replace('>CSCE 1030<', '>Course<'))).toEqual(['', 3])
    // Hidden rows, and pages without the grid, show the student no options.
    expect(read(grid.replaceAll('<tr ', '<tr hidden '))).toEqual(['CSCE 1030', 0])
    expect(read(results)).toEqual(['', 0])
  })
  it('reads seat states, unconfirmed times and multi-line fields', () => {
    document.body.innerHTML = states
    const { capture, unread } = readOptions(document)
    expect(unread).toBe(0)
    const sections = Object.fromEntries(capture!.course.sections.map((s) => [s.classNumber, s]))
    expect(sections['91001']).toMatchObject({
      status: 'Open',
      seats: 12,
      capacity: 40,
      timing: 'scheduled',
    })
    expect(sections['91001'].instructors.map((i) => i.name)).toEqual([
      'Instructor J Sample Jr',
      'Teacher Alan Example II',
    ])
    expect(sections['91001'].meetings).toEqual([
      { day: 2, start: 570, end: 650, room: 'NTDP B185', campus: 'Discovery Park', ...spring },
      { day: 4, start: 570, end: 650, room: 'NTDP B185', campus: 'Discovery Park', ...spring },
      { day: 5, start: 540, end: 650, room: 'GAB 105', campus: 'Denton', ...spring },
    ])
    expect(sections['91002']).toMatchObject({ status: 'Closed', seats: 0, capacity: 40 })
    expect(sections['91003']).toMatchObject({ status: 'Waitlist', seats: null, capacity: null })
    expect(sections['91004']).toMatchObject({ status: 'Closed', seats: null, capacity: null })
    expect(sections['91005']).toMatchObject({
      status: 'Open',
      timing: 'unknown',
      meetings: [],
      instructors: [],
    })
  })
  it('replaces control characters in read text so the listing can be saved', () => {
    document.body.innerHTML = grid
    document.getElementById('SSR_CLSRCH_F_WK_SSR_INSTR_LONG_2$161$$0')!.innerHTML =
      'Sample,\u0007Instructor\u007f<br />\u001bExample,Teacher'
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_LOC_LONG_2$0')!.textContent = 'NTDP\u0085F218'
    document.getElementById('SSR_CRSE_INFO_V_COURSE_TITLE_LONG')!.textContent = 'COMPUTER\u0000SCIENCE I'
    const capture = readOptions(document).capture!
    const section = capture.course.sections.find((s) => s.classNumber === '90002')!
    expect(capture.course.title).toBe('COMPUTER SCIENCE I')
    expect(section.instructors.map((i) => i.name)).toEqual(['Instructor Sample', 'Teacher Example'])
    expect(section.meetings.map((m) => [m.room, m.campus])).toEqual([['NTDP F218', 'Discovery Park']])
    expect(validCapture(capture)).toBe(true)
  })
  it('reads each instructor of a team, whose names end with a comma but for the last', () => {
    document.body.innerHTML = grid
    const cell = document.getElementById('SSR_CLSRCH_F_WK_SSR_INSTR_LONG_2$161$$0')!
    const names = (html: string) => {
      cell.innerHTML = html
      return readOptions(document)
        .capture!.course.sections.find((s) => s.classNumber === '90002')!
        .instructors.map((i) => i.name)
    }
    expect(names('Sample Jr,Avery J,<br>Example II,Robin Alan')).toEqual([
      'Avery J Sample Jr',
      'Robin Alan Example II',
    ])
    expect(names('Sample,Avery,<br>Example-Test,Robin Lee,<br>de la Muestra,Kim')).toEqual([
      'Avery Sample',
      'Robin Lee Example-Test',
      'Kim de la Muestra',
    ])
    expect(names('Staff,<br>Example,Robin')).toEqual(['Robin Example'])
    expect(names('Sample,Avery,<br>To be Announced')).toEqual(['Avery Sample'])
  })
  it('reads the other fields of a class without padding or the commas of a list', () => {
    document.body.innerHTML = grid
    const field = (name: string, html: string) =>
      (document.getElementById('SSR_CLSRCH_F_WK_SSR_' + name)!.innerHTML = html)
    const read = (classNumber: string) =>
      readOptions(document).capture!.course.sections.find((s) => s.classNumber === classNumber)!
    // The page pads the building code to five characters and ends "None" with a line break.
    field('MTG_LOC_LONG_2$0', 'Env&nbsp;&nbsp; 110')
    expect(read('90002').meetings.map((m) => [m.room, m.campus])).toEqual([['ENV 110', 'Denton']])
    for (const row of [0, 1]) field('MTG_SCHED_L_1$134$$' + row, 'None<br>')
    expect(read('90001')).toMatchObject({ timing: 'async', mode: 'Online' })
    // A class with two patterns has a line for each of them.
    field('MTG_SCHED_L_2$135$$0', 'Monday<br>9:00AM to 9:50AM,<br>Friday<br>1:00PM to 1:50PM')
    field('MTG_LOC_LONG_2$0', 'Env&nbsp;&nbsp; 110,<br>NTDP F218')
    field('MTG_DT_LONG_1$88$$0', '01/11/2027&nbsp;- 03/05/2027,<br>03/08/2027&nbsp;- 05/07/2027')
    expect(read('90002').meetings).toEqual([
      {
        ...{ day: 1, start: 540, end: 590, room: 'ENV 110', campus: 'Denton' },
        ...{ starts: '2027-01-11', ends: '2027-03-05' },
      },
      {
        ...{ day: 5, start: 780, end: 830, room: 'NTDP F218', campus: 'Discovery Park' },
        ...{ starts: '2027-03-08', ends: '2027-05-07' },
      },
    ])
  })
  it('takes no placeholder for an instructor', () => {
    document.body.innerHTML = grid
    const cell = document.getElementById('SSR_CLSRCH_F_WK_SSR_INSTR_LONG_2$161$$0')!
    const names = () =>
      readOptions(document)
        .capture!.course.sections.find((s) => s.classNumber === '90002')!
        .instructors.map((i) => i.name)
    for (const nobody of ['None', 'Staff', 'TBA', 'To be Announced']) {
      cell.innerHTML = 'Sample,Instructor<br />' + nobody
      expect(names(), nobody).toEqual(['Instructor Sample'])
      cell.innerHTML = nobody
      expect(names(), nobody).toEqual([])
    }
    // Only the whole text is one: people can have such names.
    cell.innerHTML = 'None,Alex<br />Stafford,Sam'
    expect(names()).toEqual(['Alex None', 'Sam Stafford'])
  })
  it('joins repeated field spans instead of reading only the first', () => {
    document.body.innerHTML = grid
    const span = document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_SCHED_L_1$134$$3')!
    const extra = span.cloneNode() as HTMLElement
    extra.id = 'SSR_CLSRCH_F_WK_SSR_MTG_SCHED_L_1$999$$3'
    extra.textContent = 'Friday 8:00AM to 9:00AM'
    span.after(extra)
    const section = readOptions(document).capture!.course.sections.find(
      (s) => s.classNumber === '90004',
    )!
    expect(section.meetings.map((m) => m.day)).toEqual([2, 4, 5])
    extra.textContent = 'Monday 8:00AM to 9:00AM'
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_LOC_LONG_1$3')!.innerHTML =
      'NTDP E264<br />NTDP F218'
    expect(
      readOptions(document).capture!.course.sections.find((s) => s.classNumber === '90004')!.meetings,
    ).toEqual([
      { day: 2, start: 640, end: 720, room: 'NTDP E264', campus: 'Discovery Park', ...spring },
      { day: 4, start: 640, end: 720, room: 'NTDP E264', campus: 'Discovery Park', ...spring },
      { day: 1, start: 480, end: 540, room: 'NTDP F218', campus: 'Discovery Park', ...spring },
    ])
  })
  it('reads eight-week date ranges', () => {
    document.body.innerHTML = sessions
    const { capture, unread } = readOptions(document)
    expect(unread).toBe(0)
    expect(
      capture!.course.sections.map((s) => [
        s.classNumber,
        ...s.meetings.map((m) => m.starts + ' ' + m.ends),
      ]),
    ).toEqual([
      ['92001', '2027-01-11 2027-05-07', '2027-01-11 2027-05-07'],
      ['92081', '2027-01-11 2027-03-05', '2027-01-11 2027-03-05'],
      ['92082', '2027-03-08 2027-05-07', '2027-03-08 2027-05-07'],
    ])
  })
  it("gives each component its own date field, else the row's single date field", () => {
    document.body.innerHTML = grid
    const dates = (n: string) =>
      readOptions(document)
        .capture!.course.sections.find((s) => s.classNumber === n)!
        .meetings.map((m) => [m.day, m.starts, m.ends])
    expect(dates('90002')).toEqual([[1, '2027-01-11', '2027-05-07']])
    const span = document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_DT_LONG_1$88$$3')!
    const own = span.cloneNode() as HTMLElement
    own.id = 'SSR_CLSRCH_F_WK_SSR_MTG_DT_LONG_2$89$$3'
    own.textContent = '03/08/2027\u00a0- 05/07/2027'
    span.after(own)
    expect(dates('90004')).toEqual([
      [2, '2027-01-11', '2027-05-07'],
      [4, '2027-01-11', '2027-05-07'],
    ])
    expect(dates('90005')).toEqual([[4, '2027-03-08', '2027-05-07']])
    // Two differing date fields leave a component without its own field undated.
    own.id = 'SSR_CLSRCH_F_WK_SSR_MTG_DT_LONG_3$89$$3'
    expect(dates('90005')).toEqual([[4, null, null]])
    own.textContent = span.textContent
    expect(dates('90005')).toEqual([[4, '2027-01-11', '2027-05-07']])
  })
  it('leaves a component undated when the dates it borrows differ between rows', () => {
    document.body.innerHTML = sessions
    // Each row's only date field belongs to its first component, so a shared second component
    // without a date field of its own borrows a different range in each row.
    const lab = (row: number, own?: string) => shared(row, own ? { MTG_DT_LONG: own } : {})
    const dates = () => {
      const { capture, unread } = readOptions(document)
      expect(unread).toBe(0)
      if (!capture) return null
      expect(capture.course.options).toHaveLength(3)
      return capture.course.sections.map((s) => [
        s.classNumber,
        ...s.meetings.map((m) => m.starts + ' ' + m.ends),
      ])
    }
    for (const row of [0, 1, 2]) lab(row)
    const expected = [
      ['92001', '2027-01-11 2027-05-07', '2027-01-11 2027-05-07'],
      ['92101', 'null null'],
      ['92081', '2027-01-11 2027-03-05', '2027-01-11 2027-03-05'],
      ['92082', '2027-03-08 2027-05-07', '2027-03-08 2027-05-07'],
    ]
    expect(dates()).toEqual(expected)
    // Row order does not decide the borrowed dates.
    const body = document.querySelector('tbody')!
    body.append(...[...body.children].reverse())
    expect(dates()).toEqual([expected[3], expected[1], expected[2], expected[0]])
    // The same borrowed range in every row is kept.
    document.body.innerHTML = sessions.replaceAll(
      /\d\d\/\d\d\/2027&nbsp;- \d\d\/\d\d\/2027/g,
      '01/11/2027 - 05/07/2027',
    )
    for (const row of [0, 1, 2]) lab(row)
    expect(dates()?.[1]).toEqual(['92101', '2027-01-11 2027-05-07'])
    // A date field of its own in any row wins over borrowed dates; two that differ are inconsistent.
    document.body.innerHTML = sessions
    lab(0)
    lab(1)
    lab(2, '01/11/2027 - 03/05/2027')
    expect(dates()?.[1]).toEqual(['92101', '2027-01-11 2027-03-05'])
    document.getElementById('SSR_CLS_DTLS_VW$0_row_0')!.lastElementChild!.remove()
    lab(0, '03/08/2027 - 05/07/2027')
    expect(dates()).toBeNull()
  })
  it("keeps no single row's status, seats, instructors or mode for a component the rows disagree on", () => {
    const read = () => {
      const s = readOptions(document).capture!.course.sections.find((s) => s.classNumber === '92101')!
      return [s.status, s.seats, s.capacity, s.mode, s.instructors.map((i) => i.name)]
    }
    const rows = (
      fields: (row: number) => Record<string, string>,
      statuses = ['Open', 'Open', 'Open'],
    ) => {
      document.body.innerHTML = sessions
      for (const row of [0, 1, 2]) {
        document.getElementById('SSR_DER_CS_GRP_SSR_DESCR$' + row)!.textContent = statuses[row]
        shared(row, fields(row))
      }
    }
    const reversed = () => {
      const body = document.querySelector('tbody')!
      body.append(...[...body.children].reverse())
      return read()
    }
    // Without seats of its own the component takes each row's status, which differs here.
    rows((row) => ({ INSTR_LONG: 'Row' + row + ',Teacher' }), ['Open', 'Closed', 'Wait List'])
    expect(read()).toEqual(['Unknown', null, null, 'Unconfirmed', []])
    expect(reversed()).toEqual(['Unknown', null, null, 'Unconfirmed', []])
    rows(() => ({ INSTR_LONG: 'Example,Teacher' }), ['Closed', 'Closed', 'Closed'])
    expect(read()).toEqual(['Closed', null, null, 'Unconfirmed', ['Teacher Example']])
    expect(reversed()).toEqual(['Closed', null, null, 'Unconfirmed', ['Teacher Example']])
    rows(() => ({ DESCR50: 'Open Seats 3 of 25' }))
    expect(read()).toEqual(['Open', 3, 25, 'Unconfirmed', []])
    rows((row) => ({ DESCR50: 'Open Seats ' + (row + 2) + ' of 25' }))
    expect(read()).toEqual(['Open', null, null, 'Unconfirmed', []])
    expect(reversed()).toEqual(['Open', null, null, 'Unconfirmed', []])
    // A full one says itself that it has places on its wait list, whatever the status of each option.
    const waiting = (places: number) => ({ DESCR50: `Waitlist Available Places ${places} of 5` })
    rows(() => waiting(5), ['Closed', 'Wait List', 'Closed'])
    expect(read()).toEqual(['Waitlist', null, null, 'Unconfirmed', []])
    rows(() => waiting(0), ['Closed', 'Closed', 'Closed'])
    expect(read()).toEqual(['Closed', null, null, 'Unconfirmed', []])
    // A component without confirmed times keeps its delivery mode only when every row agrees.
    const room = (row: number) => (row ? 'GAB 105' : 'UNT Internet Course')
    rows((row) => ({ MTG_SCHED_L: 'TBA', MTG_LOC_LONG: room(row) }))
    expect(read()).toEqual(['Open', null, null, 'Unconfirmed', []])
    expect(reversed()).toEqual(['Open', null, null, 'Unconfirmed', []])
    rows(() => ({ MTG_SCHED_L: 'TBA', MTG_LOC_LONG: 'UNT Internet Course' }))
    expect(read()).toEqual(['Open', null, null, 'Online', []])
  })
  it("keeps the classes' own status and never the student's, as a signed-in page shows both", () => {
    const read = (status: string) => {
      document.body.innerHTML = states
      // The third row is wait-listed and has no seat count, so the status decides.
      document.getElementById('SSR_DER_CS_GRP_SSR_DESCR$2')!.textContent = status
      const { capture } = readOptions(document)
      expect(JSON.stringify(capture)).not.toMatch(/Enrolled|Dropped/)
      return capture!.course.sections.find((s) => s.classNumber === '91003')!.status
    }
    expect(read('Wait List / Enrolled')).toBe('Waitlist')
    expect(read('Open / Enrolled')).toBe('Open')
    // The student's own place on a wait list is not the status of the class.
    expect(read('Closed / Wait List')).toBe('Closed')
    expect(read('Open / Dropped')).toBe('Open')
    expect(read('Enrolled')).toBe('Unknown')
  })
  it('names the rows it read, with their numbers and the cells of their fields', () => {
    document.body.innerHTML = grid
    const { listed } = readOptions(document)
    expect(listed.map(({ number, classes }) => [number, ...classes])).toEqual([
      ['1', '90001', '90002'],
      ['2', '90001', '90003'],
      ['4', '90004', '90005'],
    ])
    const cells = (['OPTION_DESCR', 'CMPNT_DESCR', 'MTG_LOC_LONG', 'INSTR_LONG'] as const).map((field) =>
      cellOf(listed[1], field),
    )
    expect(cells.map((cell) => cell?.classList[1])).toEqual([
      'OPTION_NSFF',
      'CMPNT_CLASS_NBR',
      'ROOM',
      'INSTRUCTOR',
    ])
    expect(cells.every((cell) => cell?.parentElement === listed[1].row)).toBe(true)
    cells[0]!.hidden = true
    expect(cellOf(listed[1], 'OPTION_DESCR')).toBeNull()
    // A row that cannot be read is not listed.
    listed[0].row.querySelector('a[id*="CMPNT_DESCR"]')!.textContent = 'Lecture 400'
    expect(readOptions(document).listed.map((row) => row.number)).toEqual(['2', '4'])
  })
  it('leaves unreadable dates or dates without the weekday unknown', () => {
    const dates = (raw: string, range: string) =>
      meetings(raw, 'GAB 105', range).map((m) => [m.day, m.starts, m.ends])
    expect(dates('Monday Friday 10:00AM to 10:50AM', '01/11/2027 - 01/11/2027')).toEqual([
      [1, '2027-01-11', '2027-01-11'],
      [5, null, null],
    ])
    for (const range of ['TBA', '01/11/2027', '02/30/2027 - 05/07/2027', '05/07/2027 - 01/11/2027', ''])
      expect(dates('Monday 10:00AM to 10:50AM', range)).toEqual([[1, null, null]])
  })
  it('pairs date lines with pattern lines and merges a repeated pattern across its ranges', () => {
    const first = '01/11/2027 - 03/05/2027',
      second = '03/08/2027 - 05/07/2027'
    const dates = (raw: string, range: string) =>
      meetings(raw, 'GAB 105', range).map((m) => [m.day, m.start, m.starts, m.ends])
    const changed = 'Monday 9:00AM to 9:50AM\nMonday 1:00PM to 1:50PM'
    expect(dates(changed, first + '\n' + second)).toEqual([
      [1, 540, '2027-01-11', '2027-03-05'],
      [1, 780, '2027-03-08', '2027-05-07'],
    ])
    expect(dates(changed, first)).toEqual([
      [1, 540, '2027-01-11', '2027-03-05'],
      [1, 780, '2027-01-11', '2027-03-05'],
    ])
    expect(dates(changed + '\nFriday 9:00AM to 9:50AM', first + '\n' + second)).toEqual([
      [1, 540, null, null],
      [1, 780, null, null],
      [5, 540, null, null],
    ])
    const repeated = 'Monday 9:00AM to 9:50AM\nMonday 9:00AM to 9:50AM'
    expect(dates(repeated, second + '\n' + first)).toEqual([[1, 540, '2027-01-11', '2027-05-07']])
    expect(dates(repeated, first + '\nTBA')).toEqual([[1, 540, null, null]])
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
  it('merges a repeated pattern on one campus, keeping each room, and rejects two campuses at once', () => {
    const repeated = 'Monday 10:00AM to 10:50AM\nMonday 10:00AM to 10:50AM'
    expect(meetings(repeated, 'GAB 105\nGAB 110')).toEqual([
      { day: 1, start: 600, end: 650, room: 'GAB 105 / GAB 110', campus: 'Denton', ...undated },
    ])
    expect(meetings(repeated, 'GAB 105\nGAB 105')).toEqual([
      { day: 1, start: 600, end: 650, room: 'GAB 105', campus: 'Denton', ...undated },
    ])
    expect(
      meetings(repeated.replaceAll('Monday', 'Monday Wednesday'), 'XYZ 110\nABC 220').map((m) => [
        m.day,
        m.room,
        m.campus,
      ]),
    ).toEqual([
      [1, 'XYZ 110 / ABC 220', unverifiedCampus],
      [3, 'XYZ 110 / ABC 220', unverifiedCampus],
    ])
    const long = 'GAB ' + 'x'.repeat(60)
    expect(meetings(repeated, long + '\n' + long.replace('GAB', 'GAB 2'))).toEqual([])
    expect(meetings(repeated, 'GAB 105\nNTDP F218')).toEqual([])
    const partly = 'Monday 10:00AM to 10:50AM\nMonday 10:30AM to 11:20AM'
    expect(meetings(partly, 'GAB 105\nNTDP F218')).toEqual([])
    expect(meetings(partly, 'GAB 105')).toEqual([
      { day: 1, start: 600, end: 680, room: 'GAB 105', campus: 'Denton', ...undated },
    ])
  })
  it('marks rooms outside the verified building list as an unverified campus', () => {
    const campus = (room: string) => meetings('Monday 10:00AM to 10:50AM', room)[0].campus
    expect(campus('XYZ 110')).toBe(unverifiedCampus)
    expect(campus('GAB 105')).toBe('Denton')
    expect(campus('UNT Internet Course')).toBeNull()
    expect(campus('TBA')).toBeNull()
    expect(campus('')).toBeNull()
  })
})

describe('visible course and class information', () => {
  const tab = (html: string) => new DOMParser().parseFromString(html, 'text/html')

  it('omits options with a hidden linked component', () => {
    document.body.innerHTML = grid
    document.querySelector<HTMLElement>('a[id^="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_2"]')!.hidden = true
    const { capture, unread } = readOptions(document)
    expect(unread).toBe(1)
    expect(capture?.course.options).toEqual([
      ['90001', '90003'],
      ['90004', '90005'],
    ])
  })

  it('reads fixed or variable course units and rejects invalid ranges', () => {
    expect(units('3.00')).toEqual({ credits: 3, creditsMax: null })
    expect(units('0.25 - 3.50')).toEqual({ credits: 0.25, creditsMax: 3.5 })
    expect(units('1 - 1')).toEqual({ credits: 1, creditsMax: null })
    for (const value of ['', '4 to 5', '2 - 1', '1 - 21', '3.125', '3 hours', '-1'])
      expect(units(value), value).toBeNull()
  })

  it('keeps course units separate from component units and retains details after closing', () => {
    document.body.innerHTML = grid
    const capture = readOptions(document).capture!
    const closed = readFacts(document, [tab(details)], capture, noFacts())
    expect(closed).toMatchObject({ units: null, description: null })
    const toggle = document.querySelector('[aria-expanded]')!
    toggle.setAttribute('aria-expanded', 'true')
    const opened = readFacts(document, [tab(enrollment)], capture, closed)
    toggle.setAttribute('aria-expanded', 'false')
    const result = withFacts(capture, readFacts(document, [], capture, opened))
    expect(validCapture(result)).toBe(true)
    expect(result.course).toMatchObject({ credits: 3, creditsMax: null })
    expect(result.course.description).toContain('Corequisite(s): SAMP 1015.')
    expect(result.course.sections[1]).toMatchObject({
      classNumber: '90002',
      mode: 'In person',
      requirements: expect.stringContaining('SAMP 1000'),
    })
    expect(result.course.sections.filter((s) => s.requirements)).toHaveLength(1)
    expect(result.course.prerequisites).toBe('')
    expect(capture.course.credits).toBeNull()
  })

  it('reads the dates of a class that meets on a few weekends from its Meeting Information', () => {
    // The grid has one range for the whole term, and the weekend once for each time it is held.
    const weekend = 'Saturday Sunday<br>8:00AM to 11:20AM<br>&nbsp;<br>'
    document.body.innerHTML = grid
    const field = (name: string, html: string) =>
      (document.getElementById('SSR_CLSRCH_F_WK_SSR_' + name)!.innerHTML = html)
    field('MTG_SCHED_L_2$135$$0', weekend.repeat(4))
    field('MTG_LOC_LONG_2$0', 'FRLD&nbsp; 458<br>'.repeat(4))
    const capture = readOptions(document).capture!
    const section = (from: typeof capture) =>
      from.course.sections.find((s) => s.classNumber === '90002')!
    const place = { start: 480, end: 680, room: 'FRLD 458', campus: 'Frisco' }
    expect(section(capture)).toMatchObject({ detailDates: 'unread', ...spring })
    expect(section(capture).meetings).toEqual([
      { day: 6, ...place, ...spring },
      { day: 7, ...place, ...spring },
    ])
    expect(validCapture(capture)).toBe(true)
    const read = (html: string) =>
      withFacts(capture, readFacts(document, [tab(html)], capture, noFacts()))
    const opened = read(dates)
    expect(validCapture(opened)).toBe(true)
    expect(section(opened)).toMatchObject({ detailDates: 'read', ...spring })
    expect(section(opened).meetings).toEqual(
      [6, 7].flatMap((day) =>
        [
          ['2027-01-30', '2027-01-31'],
          ['2027-02-27', '2027-02-28'],
          ['2027-03-20', '2027-03-21'],
          ['2027-04-24', '2027-04-25'],
        ].map(([starts, ends]) => ({ day, ...place, starts, ends })),
      ),
    )
    // Rows of another class, other times or a date that cannot be read leave it as the grid has it.
    for (const html of [
      dates.replace('Section 301', 'Section 302'),
      dates.replace('90002', '90003'),
      dates.replaceAll('8:00AM', '9:00AM'),
      dates.replace('02/27/2027', 'February 27'),
      dates.replaceAll('Meeting Dates', 'Dates'),
      details,
    ])
      expect(section(read(html)).meetings, html.slice(0, 60)).toEqual(section(capture).meetings)
  })

  it('takes the dates of any class from its Meeting Information when they are others', () => {
    document.body.innerHTML = grid
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_SCHED_L_2$135$$0')!.innerHTML =
      'Saturday Sunday<br>8:00AM to 11:20AM'
    document.getElementById('SSR_CLSRCH_F_WK_SSR_MTG_LOC_LONG_2$0')!.textContent = 'FRLD 458'
    const capture = readOptions(document).capture!
    const read = (html: string) =>
      withFacts(capture, readFacts(document, [tab(html)], capture, noFacts())).course.sections[1]
    expect(read(dates)).toMatchObject({ detailDates: 'read' })
    // The tab of an ordinary class has the same dates as the grid.
    const same = dates.replaceAll(/\d\d\/\d\d\/2027 - \d\d\/\d\d\/2027/g, '01/11/2027 - 05/07/2027')
    expect(read(same)).toEqual(capture.course.sections[1])
  })

  it('rejects other course codes, sections, oversized fields and unrelated tabs', () => {
    document.body.innerHTML = grid
    const capture = readOptions(document).capture!
    for (const html of [
      enrollment.replace('CSCE 1030', 'CSCE 1030A'),
      enrollment.replace('90002', '90001'),
      enrollment.replace('Section 301', 'Section 309'),
      enrollment.replace('Requirements', 'Notes'),
      enrollment.replace('SAMP', 'x'.repeat(4001)),
      enrollment.replace('Class Information', 'Other'),
      enrollment.replace('<table>', '<table hidden>'),
      enrollment.replace('Synthetic requirement', '<textarea>Ignored input</textarea>'),
      enrollment.replace('<table>', '<table contenteditable="true">'),
      enrollment.replace('<td>', '<td contenteditable>'),
      enrollment.replace('<td>', '<td contenteditable="plaintext-only">'),
    ])
      expect(readFacts(document, [tab(html)], capture, noFacts())).toEqual(noFacts())
    // A region marked not editable holds no typed text.
    const fixed = readFacts(
      document,
      [tab(enrollment.replace('<table>', '<table contenteditable="FALSE">'))],
      capture,
      noFacts(),
    )
    expect(fixed.sections['90002'].requirements).toContain('SAMP 1000')
  })

  it('identifies mode by its visible heading and ignores conflicting values', () => {
    const other = details.replaceAll('win4div', 'win10div').replaceAll('FIELD3', 'FIELD8')
    const mode = (html: string) => classDetail(tab(html), 'CSCE 1030')?.mode
    expect(mode(other.replace('Face to Face', '100-Percent Online Course'))).toBe('Online')
    expect(mode(other.replace('Face to Face', 'Blended'))).toBe('Blended')
    expect(mode(other.replaceAll('Instruction Mode', 'Grading'))).toBeNull()
    expect(mode(other + '<span id="DERIVED_SSR_FL_SSR_DTL_FIELD8$1">Online</span>')).toBeNull()
  })
})
