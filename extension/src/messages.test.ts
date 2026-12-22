// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accepts,
  codeLimit,
  groupsOf,
  listingLimit,
  nameLimit,
  optionKey,
  partOf,
  send,
  supported,
  validMessage,
} from './messages'
import { readOptions } from './parser'
import grid from '../fixtures/class-options.html?raw'
import manifest from '../manifest.json'
import { unverifiedCampus } from '../../shared/public'

describe('the pages the extension runs on', () => {
  const page = (host: string, site: string, component: string) =>
    `https://${host}/psc/${site}/EMPLOYEE/SA/c/SSR_STUDENT_FL.${component}.GBL`
  // Search results, then class options as myUNT opens them signed out and signed in.
  const components = ['SSR_CLSRCH_ES_FL', 'SSR_MD_SP_FL', 'SSR_MD_CRSEINFO_FL']

  it.each(components)('accepts %s on myUNT only', (component) => {
    expect(supported(page('my.unt.edu', 'ps', component))).toBe(true)
    expect(supported(page('my.unt.edu', 'ps_42', component) + '?Action=U&MD=Y')).toBe(true)
    expect(supported(page('my.unt.edu.example.com', 'ps', component))).toBe(false)
    expect(supported(page('my.unt.edu', 'ps', component).replace('https:', 'http:'))).toBe(false)
  })

  it('refuses every other myUNT page', () => {
    for (const component of ['SSR_MD_ENROLL_FL', 'SSR_CRSE_INFO_FL', 'SSR_CLSRCH_MAIN_FL', 'SSR_MD_FL'])
      expect(supported(page('my.unt.edu', 'ps', component))).toBe(false)
  })

  it('are the same in the manifest', () => {
    expect(manifest.content_scripts.flatMap((script) => script.matches)).toEqual(
      components.map((component) => page('my.unt.edu', 'ps*', component) + '*'),
    )
  })
})
describe('commands', () => {
  const course = { term: '2027 Spring', code: 'CSCE 1030' }
  const names = (count: number) => Array.from({ length: count }, (_, i) => 'Avery Sample ' + i)
  const codes = (count: number) => Array.from({ length: count }, (_, i) => 'SAMP ' + (1000 + i))
  const titled = (titles: unknown) => ({ type: 'summaries', codes: codes(2), titles })
  it.each([
    ['the question whether the student agreed', { type: 'consent' }],
    ['the grades of listed courses', { type: 'summaries', codes: codes(codeLimit) }],
    [
      'their titles in the list',
      { type: 'summaries', codes: codes(2), titles: { 'SAMP 1001': 'Sample Title: Part I' } },
    ],
    ['a second attempt at them', { type: 'summaries', codes: codes(1), again: true }],
    ['the records of a course', { type: 'records', code: 'CSCE 1030' }],
    [
      'the records of instructors',
      { type: 'records', code: 'CSCE 1030', names: names(nameLimit), others: true, again: false },
    ],
    ['the saved options', { type: 'chosen', ...course }],
    ['the removal of a course', { type: 'drop', ...course }],
    ['the removal of an option', { type: 'drop', ...course, options: [['90001', '90002']] }],
    ['the planner', { type: 'open' }],
    ['the planner at a course', { type: 'open', ...course }],
  ])('accept %s', (_, message) => {
    expect(validMessage(message)).toBe(true)
  })
  it.each([
    ['nothing', null],
    ['text', 'open'],
    ['an unknown type', { type: 'unknown' }],
    ['one course in place of a list', { type: 'summaries', codes: 'CSCE 1030' }],
    ['an address among the courses', { type: 'summaries', codes: ['https://example.org'] }],
    ['too many courses', { type: 'summaries', codes: codes(codeLimit + 1) }],
    ['the title of a course that is not listed', titled({ 'SAMP 2000': 'Sample Title' })],
    ['a title under another name', titled({ listing: 'Sample Title' })],
    ['titles in a list', titled(['Sample Title'])],
    ['a title in place of titles', titled('Sample Title')],
    ['no titles', titled(null)],
    ['an empty title', titled({ 'SAMP 1000': '' })],
    ['a title that is too long', titled({ 'SAMP 1000': 'x'.repeat(161) })],
    ['a title with a line break', titled({ 'SAMP 1000': 'Sample\nTitle' })],
    ['a title that is no text', titled({ 'SAMP 1000': ['Sample Title'] })],
    ['a second attempt that is no flag', { type: 'summaries', codes: codes(1), again: 'yes' }],
    ['an address in place of a course', { type: 'records', code: 'https://example.org' }],
    ['an empty name', { type: 'records', code: 'CSCE 1030', names: [' '] }],
    ['a name that is too long', { type: 'records', code: 'CSCE 1030', names: ['x'.repeat(121)] }],
    ['a name that is no text', { type: 'records', code: 'CSCE 1030', names: [5] }],
    ['too many names', { type: 'records', code: 'CSCE 1030', names: names(nameLimit + 1) }],
    ['a flag that is no flag', { type: 'records', code: 'CSCE 1030', others: 'yes' }],
    ['saved options without a term', { type: 'chosen', code: 'CSCE 1030' }],
    ['a storage key in place of a course', { type: 'chosen', ...course, code: 'listing:x' }],
    ['an option that is no list', { type: 'drop', ...course, options: ['90001'] }],
    ['a class number that is no number', { type: 'drop', ...course, options: [['listing:x']] }],
    ['a term in a list', { type: 'open', term: ['2027 Spring'] }],
    ['an empty listing', { type: 'choose', capture: {} }],
    ['an update without a listing', { type: 'refresh', changed: [] }],
    ['a comparison without a listing', { type: 'fits', capture: null }],
  ])('refuse %s', (_, message) => {
    expect(validMessage(message)).toBe(false)
  })
})

describe('a message the worker does not answer', () => {
  afterEach(() => vi.unstubAllGlobals())
  const ask = (runtime: object) => {
    vi.stubGlobal('chrome', { runtime })
    return send({ type: 'records', code: 'CSCE 1030' })
  }
  const sendMessage = async () => {
    throw new Error('Synthetic failure')
  }
  it('asks for a reload once the extension was updated under the page', async () => {
    const updated = {
      ok: false,
      error: 'UNT Registration Plus was updated. Reload this page to keep using it.',
    }
    expect(await ask({ id: undefined, sendMessage })).toEqual(updated)
    expect(await ask({ id: undefined })).toEqual(updated)
  })
  it('asks for another attempt while the extension is still there', async () => {
    expect(await ask({ id: 'extension-id', sendMessage })).toEqual({
      ok: false,
      error: 'This did not work. Try again.',
    })
  })
})

describe('options in groups', () => {
  const pairs = (count: number, lectures: number) =>
    Array.from({ length: count }, (_, i) => [String(1 + (i % lectures)), String(1000 + i)])
  it('hold as many options and classes as one message may', () => {
    expect(groupsOf([])).toEqual([])
    expect(groupsOf(pairs(120, 1)).map((group) => group.length)).toEqual([120])
    expect(groupsOf(pairs(139, 1)).map((group) => group.length)).toEqual([120, 19])
    // Every option has a lecture of its own, so that classes run out first.
    expect(groupsOf(pairs(120, 120)).map((group) => group.length)).toEqual([75, 45])
    expect(groupsOf(pairs(139, 7)).flat()).toEqual(pairs(139, 7))
  })
})

describe('saved listings', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  const course = capture.course
  const section = course.sections[1]
  const listing = (patch: object) => ({ ...capture, course: { ...course, ...patch } })
  // Each edit changes one field of the scheduled section 90002 and keeps every option valid.
  const edit = (patch: object) =>
    listing({ sections: course.sections.map((s, i) => (i === 1 ? { ...s, ...patch } : s)) })
  const meeting = (patch: object) =>
    edit({ meetings: section.meetings.map((m, i) => (i === 0 ? { ...m, ...patch } : m)) })
  const spare = (classNumber: unknown) =>
    listing({ sections: [...course.sections, { ...section, classNumber }] })
  const extra = Array.from({ length: 7 }, (_, i) => ({ ...section, classNumber: String(91000 + i) }))
  const bundle = (size: number) =>
    listing({
      sections: [...course.sections, ...extra],
      options: [...course.options, extra.slice(0, size).map((s) => s.classNumber)],
    })
  it('are matched by the class numbers of an option in any order', () => {
    expect(optionKey(['90011', '90001'])).toBe(optionKey(['90001', '90011']))
    expect(optionKey(['90011'])).not.toBe(optionKey(['90001', '90011']))
  })

  it('are updated with the classes that were read anew', () => {
    const refresh = (changed: unknown) => validMessage({ type: 'refresh', capture, changed })
    expect(refresh([])).toBe(true)
    expect(refresh(course.options[0])).toBe(true)
    for (const changed of [undefined, '90001', [90001], ['listing:x'], Array(151).fill('1')])
      expect(refresh(changed)).toBe(false)
  })

  it('are cut down to an option and its sections', () => {
    const [option] = course.options
    const part = partOf(capture, [option])
    expect(part.course.options).toEqual([option])
    expect(part.course.sections.map((s) => s.classNumber).sort()).toEqual([...option].sort())
    expect(part).toMatchObject({ term: capture.term, course: { code: course.code } })
    expect(validMessage({ type: 'choose', capture: part })).toBe(true)
  })

  const accepted: [string, unknown][] = [
    ['parsed listing', capture],
    ['unchanged section', edit({})],
    ['unchanged meeting', meeting({})],
    ['section with unconfirmed times', edit({ timing: 'unknown', meetings: [] })],
    ['section outside every option', spare('91009')],
    ['six-component option', bundle(6)],
    ['match of a known section', listing({ matches: ['90002'] })],
    [
      'accented instructor name with a non-breaking space',
      edit({ instructors: [{ id: '90002-0', name: 'José\u00a0Núñez' }] }),
    ],
    ['room with a non-control symbol', meeting({ room: 'GAB 105 · Annex' })],
  ]
  // Control characters, U+0000 to U+001F and U+007F to U+009F, in each free-text field.
  const controls: [string, unknown][] = [
    ['null in the title', listing({ title: 'COMPUTER\u0000SCIENCE I' })],
    ['line break in the description', listing({ description: 'Intro\nto programming' })],
    ['carriage return in the prerequisites', listing({ prerequisites: 'CSCE 1025\r' })],
    ['tab in the corequisites', listing({ corequisites: '\tCSCE 1035' })],
    ['escape in the component', edit({ component: 'Lecture\u001b[2J' })],
    ['delete in the mode', edit({ mode: 'Online\u007f' })],
    ['line break in the room', meeting({ room: 'NTDP\nB185' })],
    ['next-line control in the campus', meeting({ campus: 'Denton\u0085' })],
    [
      'last C1 control in an instructor id',
      edit({ instructors: [{ id: '90002-0\u009f', name: 'A B' }] }),
    ],
    ['bell in an instructor name', edit({ instructors: [{ id: '90002-0', name: 'Instructor\u0007' }] })],
  ]
  const variants: [string, unknown][] = [
    ['missing collection time', { ...capture, collected: undefined }],
    ['unparseable collection time', { ...capture, collected: '2027-13-45T99:00:00Z' }],
    ['term in an array', { ...capture, term: [capture.term] }],
    ['collection time in an array', { ...capture, collected: [capture.collected] }],
    ['course code in an array', listing({ code: [course.code] })],
    ['long title', listing({ title: 'x'.repeat(161) })],
    ['non-string option', listing({ options: [[5]] })],
    ['option with unknown section', listing({ options: [['99999']] })],
    ['seven-component option', bundle(7)],
    ['repeated section', listing({ sections: [...course.sections, section] })],
    ['class number in an array', spare(['91009'])],
    ['non-string match', listing({ matches: [90002] })],
    ['match of an unknown section', listing({ matches: ['99999'] })],
    ['section number in an array', edit({ number: [section.number] })],
    ['unknown status', edit({ status: 'Full' })],
    ['negative seat count', edit({ seats: -1 })],
    ['fractional capacity', edit({ capacity: 1.5 })],
    ['unknown timing', edit({ timing: 'weekly', meetings: [] })],
    ['scheduled without meetings', edit({ meetings: [] })],
    ['async with meetings', edit({ timing: 'async' })],
    ['missing instructors', edit({ instructors: null })],
    ['non-string instructor', edit({ instructors: [{ id: '90002-0', name: 5 }] })],
    ['invalid day', meeting({ day: 'x' })],
    ['day as text', meeting({ day: '1' })],
    ['day after Sunday', meeting({ day: 8 })],
    ['reversed meeting', meeting({ end: 0 })],
    ['meeting past midnight', meeting({ end: 1441 })],
    ['long room', meeting({ room: 'x'.repeat(121) })],
    ['long campus', meeting({ campus: 'x'.repeat(41) })],
    // Only documented fields are stored, at every level.
    ['note beside the listing', { ...capture, note: 'Synthetic note' }],
    ['student ID on the course', listing({ studentId: '11111111' })],
    ['cart state on a section', edit({ cart: 'in cart' })],
    ['extra meeting field', meeting({ extra: 'Synthetic' })],
    [
      'extra instructor field',
      edit({ instructors: [{ id: '90002-0', name: 'A B', email: 'synthetic@example.com' }] }),
    ],
  ]
  it.each(accepted)('%s is accepted', (_, value) => {
    expect(validMessage({ type: 'choose', capture: value })).toBe(true)
  })
  it.each(variants)('%s is rejected', (_, value) => {
    expect(validMessage({ type: 'choose', capture: value })).toBe(false)
  })
  it.each(controls)('%s is rejected', (_, value) => {
    expect(validMessage({ type: 'choose', capture: value })).toBe(false)
  })
  it('bounds the stored size of the whole listing', () => {
    // Requirements on fifty more sections fill the listing, and the description makes up the rest.
    const padded = (length: number) => {
      const added = Array.from({ length: 50 }, (_, i) => ({
        ...section,
        classNumber: String(93000 + i),
        requirements: '',
      }))
      const copy = listing({ sections: [...course.sections, ...added], description: '' })
      const each = Math.floor((length - JSON.stringify(copy).length) / added.length)
      for (const s of added) s.requirements = 'x'.repeat(each)
      copy.course.description = 'x'.repeat(length - JSON.stringify(copy).length)
      expect(JSON.stringify(copy)).toHaveLength(length)
      return copy
    }
    expect(validMessage({ type: 'choose', capture: padded(listingLimit) })).toBe(true)
    expect(validMessage({ type: 'choose', capture: padded(listingLimit + 1) })).toBe(false)
  })
  it('fits a listing at the section and option limits with dated meetings and credit ranges', () => {
    const [monday] = section.meetings
    expect(monday).toMatchObject({ starts: '2027-01-11', ends: '2027-05-07' })
    const week = [1, 2, 3, 4, 5].map((day) => ({
      ...monday,
      day,
      room: 'NTDP B185 / NTDP B190',
      campus: unverifiedCampus,
    }))
    const sections = Array.from({ length: 150 }, (_, i) => {
      const classNumber = String(92000 + i)
      return {
        ...section,
        classNumber,
        number: String(i + 1).padStart(3, '0'),
        status: 'Waitlist',
        seats: null,
        capacity: null,
        meetings: week,
        instructors: [0, 1, 2].map((n) => ({
          id: classNumber + '-' + n,
          name: 'Instructor Sample-Example',
        })),
      }
    })
    const options = Array.from({ length: 120 }, (_, i) =>
      [0, 25, 50, 75, 100, 125].map((k) => sections[(i + k) % 150].classNumber),
    )
    const maximal = listing({ credits: 1, creditsMax: 6, sections, options })
    expect(JSON.stringify(maximal).length).toBeGreaterThan(150000)
    expect(validMessage({ type: 'choose', capture: maximal })).toBe(true)
  })
})

it('accepts commands only from the popup and top frames of supported pages', () => {
  const id = 'extension-id'
  const popup = 'chrome-extension://extension-id/popup.html'
  const page = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'
  expect(accepts({ id, url: popup }, id, popup)).toBe(true)
  expect(accepts({ id, url: page, frameId: 0 }, id, popup)).toBe(true)
  expect(accepts({ id: 'other', url: page, frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page, frameId: 3 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page.replace('CLSRCH_ES', 'ENROLL'), frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: 'chrome-extension://extension-id/index.html' }, id, popup)).toBe(false)
  expect(accepts({ id }, id, popup)).toBe(false)
})
