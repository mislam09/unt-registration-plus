import type { CourseGrades, History, InstructorGrades } from '../shared/model'

/**
 * Pages laid out like myUNT's class options and search results, for the parts of the extension that
 * depend on the layout: the ids, classes, cell sizes and equal line heights of its grid and list. The
 * colors, courses, people and numbers are invented.
 */
type Part = {
  number: string
  classNumber: number
  times: string
  room: string
  /** One line each. On the page all but the last end with a comma. */
  instructors: string[]
  seats: string
}
export type Option = { status?: string; parts: Part[] }

const part = (
  number: string,
  classNumber: number,
  times: string,
  room: string,
  instructors: string | string[],
  seats = 'Open Seats 12 of 60',
): Part => ({ number, classNumber, times, room, instructors: [instructors].flat(), seats })

const online = part('400', 90001, 'None', 'UNT Internet Course', 'Larkmoor,Ansel Reed')
const lecture = part('001', 90002, 'Tuesday Thursday\n9:30AM to 10:50AM', 'NTDP B142', 'Foxgrove,Linnea')
const team = part('002', 90003, 'Monday Wednesday\n1:00PM to 2:20PM', 'NTDP B155', [
  'Merrowby,Tobin',
  'Willowmere,Petra Anneliese',
])
const long = part(
  '003',
  90004,
  'Monday Wednesday Friday\n11:00AM to 11:50AM',
  'GAB 105',
  'Featherstonehaugh-Winterbourne,Maximiliana Theodora',
)
const lab = (number: string, classNumber: number, times: string, person: string, room = 'NTDP F218') =>
  part(number, classNumber, times, room, person, 'Open Seats 5 of 30')

/** Several instructors, one without grades, a team, a long name and a student who is enrolled. */
export const sampleOptions: Option[] = [
  {
    parts: [online, lab('301', 90011, 'Monday\n10:40AM to 1:30PM', 'Larkmoor,Ansel Reed')],
  },
  {
    status: 'Open / Enrolled',
    parts: [online, lab('302', 90012, 'Tuesday\n10:40AM to 1:30PM', 'Dunhollow,Maren')],
  },
  { parts: [lecture, lab('303', 90013, 'Friday\n10:00AM to 11:50AM', 'Dunhollow,Maren', 'GAB 317')] },
  { parts: [team, lab('304', 90014, 'Thursday\n2:30PM to 4:20PM', 'Brackwater,Odell')] },
  { parts: [long, lab('305', 90015, 'Friday\n1:00PM to 2:50PM', 'Brackwater,Odell')] },
]

/** A release and a record in it, with the numbers of A, B, C, D, F and W in this order. */
const release = {
  source: 'Synthetic release',
  url: 'https://records.example/',
  convention: 'Synthetic codes',
}
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)
export const record = (period: string, instructor: string, ...grades: number[]): History => {
  const counts = Object.fromEntries(['A', 'B', 'C', 'D', 'F', 'W'].map((g, i) => [g, grades[i] ?? 0]))
  return { ...release, period, instructor, counts, sample: sum(counts) }
}

/** The grade records of the sample course. */
export const sampleRecords: History[] = [
  record('2025 Fall', 'Ansel Reed Larkmoor', 48, 41, 22, 9, 21, 12),
  record('2025 Spring', 'Ansel Reed Larkmoor', 51, 39, 25, 11, 18, 15),
  record('2024 Fall', 'Ansel Reed Larkmoor', 44, 40, 29, 14, 25, 17),
  record('2025 Fall', 'Linnea Foxgrove', 30, 22, 11, 3, 5, 4),
  record('2024 Spring', 'Linnea Foxgrove', 27, 25, 9, 4, 7, 6),
  record('2025 Fall', 'Tobin Merrowby', 12, 21, 18, 9, 11, 8),
  record('2025 Summer', 'Petra Anneliese Willowmere', 19, 6, 2, 0, 1, 1),
  record('2023 Fall', 'Maximiliana Theodora Featherstonehaugh-Winterbourne', 33, 30, 21, 8, 9, 10),
  record('2025 Fall', 'Maren Dunhollow', 2, 1, 1),
]

/** The other courses of the instructor who has no grades in the sample course. */
export const sampleInstructors: InstructorGrades[] = [
  {
    name: 'Odell Brackwater',
    courses: [
      ['CSCE 2100', 'Foundations of Computing', '2025 Fall', 3, [30, 12, 4, 1, 1, 2]],
      ['CSCE 3110', 'Data Structures and Algorithms', '2025 Spring', 2, [22, 9, 3, 0, 2, 1]],
      ['CSCE 4430', 'Programming Languages', '2024 Fall', 1, [11, 3, 1, 0, 0, 0]],
    ].map(([code, title, latest, semesters, grades]) => {
      const { counts, sample } = record('', '', ...(grades as number[]))
      return { code, title, latest, semesters, counts, sample, ...release }
    }) as InstructorGrades['courses'],
  },
]

const span = (id: string, text: string, box = 'ps_box-value') =>
  `<span id="${id}" class="${box}">${text.replaceAll('\n', '<br>')}</span>`

/** One row of the grid with the ten cells that myUNT gives it. */
function optionRow({ status = 'Open', parts }: Option, index: number) {
  const id = 'SSR_CLSRCH_F_WK_SSR_'
  const cell = (name: string, body: string, top = false) =>
    `<td class="ps_grid-cell ${name}${top ? ' psc_valign-top' : ''}">` +
    `<div id="win4div${name || '$ICField121'}$${index}" class="ps_box-group psc_layout">${body}</div></td>`
  const lines = (name: string, value: (one: Part) => string) =>
    parts
      .map(
        (one, i) =>
          `<div class="ps_box-longedit psa_split" data-line="${i}">` +
          span(`${id}${name}_${i + 1}$${index}`, value(one), 'ps_box-value psc_display-block') +
          '</div>',
      )
      .join('')
  const links = parts
    .map(
      (one, i) =>
        `<div class="ps_box-link" data-line="${i}"><span class="ps-link-wrapper">` +
        `<a id="${id}CMPNT_DESCR_${i + 1}$294$$${index}" class="ps-link" href="#">` +
        `Section ${one.number} - Class Nbr ${one.classNumber}</a></span></div>`,
    )
    .join('')
  return (
    `<tr id="SSR_CLS_DTLS_VW$0_row_${index}" class="ps_grid-row psc_rowact">` +
    cell(
      'OPTION_NSFF',
      `<a id="${id}OPTION_DESCR$306$$${index}" class="ps-link">${index + 1}</a>`,
      true,
    ) +
    cell('', span('SSR_DER_CS_GRP_SSR_DESCR$' + index, status), true) +
    cell(
      'SESSION',
      span('SSR_DER_CS_GRP_SESSION_CODE$215$$' + index, 'Regular Academic Session'),
      true,
    ) +
    cell('CMPNT_CLASS_NBR', links) +
    cell('DATES', span(id + 'MTG_DT_LONG_1$88$$' + index, '01/11/2027&nbsp;- 05/07/2027'), true) +
    cell(
      'DAYS_TIMES',
      lines('MTG_SCHED_L', (one) => one.times),
    ) +
    cell(
      'ROOM',
      lines('MTG_LOC_LONG', (one) => one.room),
    ) +
    cell(
      'INSTRUCTOR',
      lines('INSTR_LONG', (one) => one.instructors.join(',\n')),
    ) +
    cell(
      'SEATS',
      lines('DESCR50', (one) => one.seats),
    ) +
    cell('CHEVRON', '') +
    '</tr>'
  )
}

const styles = `
  * { box-sizing: border-box }
  body { margin: 0; font: 14.6667px Arial, Helvetica, sans-serif; color: #161513; background: #fff }
  header { height: 52px; padding: 16px 14px; background: #4a5568; color: #fff; font-weight: 700 }
  h1 { margin: 0; padding: 10px 8px; font-size: 20px; background: #eef0f3; border-bottom: 1px solid #889 }
  .body { display: flex; height: calc(100vh - 96px) }
  .side { flex: none; width: 287px; padding: 14px; background: #f5f7f8; border-right: 1px solid #889 }
  .main { flex: 1; min-width: 0; overflow: auto; padding: 16px 15px 60px }
  .main p { margin: 0 }
  .ps-link { color: #0d6bb5; text-decoration: none }
  @media (max-width: 700px) { .side { display: none } }`

const document = (
  title: string,
  side: string,
  main: string,
  css: string,
  script = '',
) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${styles}${css}</style></head>
<body><header>Sample page with fictional classes, instructors and grades</header><h1>${title}</h1>
<div class="body"><div class="side">${side}</div><div class="main">${main}</div></div>
<script>${script}</script></body></html>`

const gridStyles = `
  h2 { margin: 18px 0 0; padding: 4px; font-size: 16px; color: #8a4b22; border-bottom: 1px solid #aaa }
  .above { display: flex; justify-content: space-between; padding: 13px 0 6px; font-size: 13px }
  .ps_box-grid-flex { display: inline-block; min-width: 100% }
  table { width: 100%; border-collapse: collapse; border: 1px solid #aaa }
  th { padding: 9px 6px; text-align: left; background: #f5f8f9; border-bottom: 1px solid #aaa }
  tr { border-bottom: 1px solid #aaa }
  td { padding: 5.86667px; vertical-align: middle }
  .psc_valign-top { vertical-align: top }
  .CMPNT_CLASS_NBR { white-space: nowrap }
  .SESSION { min-width: 76px }
  .CHEVRON { width: 12px }
  [data-line] { margin: 0 0 11px }
  [data-line] + [data-line] { margin-top: 2.93333px }
  .psc_display-block { display: block; padding-bottom: 7.33333px }`

// myUNT gives the lines of a lecture and of its lab the same height in every cell of a row.
const evenLines = `
  for (const row of document.querySelectorAll('tr[id^="SSR_CLS_DTLS_VW"]'))
    for (const line of [0, 1]) {
      const parts = [...row.querySelectorAll('[data-line="' + line + '"]')]
      const height = Math.max(...parts.map((part) => part.offsetHeight))
      for (const part of parts) part.style.height = height + 'px'
    }`

/** Of a long list, myUNT shows a part and a button for the rest. */
const above = (shown: number, total: number) =>
  total > shown
    ? `<span id="SSR_CLSRCH_F_WK_SSR_MSG_TEXT">1 - ${shown} of ${total} options</span>
       <a id="SSR_CLSRCH_F_WK_SSR_CHANGE_BTN" class="ps-button" role="button">Display ${total - shown} More</a>`
    : `<b>${shown} options</b>`

export const optionsPage = (
  options = sampleOptions,
  code = 'CSCE 1030',
  title = 'COMPUTER SCIENCE I',
  total = options.length,
) =>
  document(
    'Course Information',
    'Class Search and Enroll',
    `<b id="SSR_CRSE_INFO_V_SSS_SUBJ_CATLG">${code}</b> <span id="TERM_VAL_TBL_DESCR">2027 Spring</span>
     <p id="SSR_CRSE_INFO_V_COURSE_TITLE_LONG" style="margin: 14px 0 0">${title}</p>
     <div class="psc_collapsible"><h2 class="ps_header-group"><a role="button" aria-expanded="false"
       >Course Information</a></h2>
       <div hidden><span id="SSR_CRSE_INFO_V_DESCRLONG">1030. Sample course. 3 hours.</span>
       <span id="SSR_CLSRCH_F_WK_UNITS_RANGE">3.00</span></div></div>
     <h2>Class Selection</h2>
     <div class="ps_detail-group"><div class="above"><span>Select a class option</span>
       ${above(options.length, total)}</div>
     <div id="win4divSSR_CLS_DTLS_VW$0" class="ps_box-grid-flex"><table class="ps_grid-flex"><thead><tr>${[
       'Option',
       'Status',
       'Session',
       'Class',
       'Meeting Dates',
       'Days and Times',
       'Room',
       'Instructor',
       'Seats',
       '',
     ]
       .map((name) => `<th>${name}</th>`)
       .join('')}</tr></thead><tbody>${options.map(optionRow).join('')}</tbody></table></div></div>`,
    gridStyles,
    evenLines,
  )

const listStyles = `
  ul { margin: 14px 0 0; padding: 2px 0 0; list-style: none; border: 1px solid #aaa }
  li { position: relative; padding: 7.33333px 9px; border-bottom: 2px solid #ccc; cursor: pointer }
  li::after { content: '›'; position: absolute; top: 34px; right: 10px; font-size: 20px }
  .pts_pos-topleft { height: 4px }
  .psc_display-inlineblock { display: inline-block }
  .pts_srchrsltlink { height: 22px; overflow: hidden; font-size: 16.1333px }
  .pts_srchrsltsummary { overflow: hidden; font-size: 13.9333px }`

/** Search results that count the clicks which open a course. */
export const resultsPage = (courses: [code: string, title: string][]) =>
  document(
    'Class Search Results',
    'Class Status',
    `<b style="font-size: 19px">View Search Results</b><p>${courses.length} courses</p>
     <ul class="ps_grid-body">${courses
       .map(
         (
           [code, title],
           i,
         ) => `<li id="PTS_RSLTS_LIST$0_row_${i}" class="ps_grid-row psc_rowact" tabindex="0">
       <div id="win2divPTS_GROUPBOX1_L$${i}" class="pts_pos-topleft"></div>
       <div id="win2divPTS_RSLT_LIST_PTS_GROUPBOX3$${i}" class="ps_box-group psc_display-inlineblock">
       <div class="pts_srchrsltlink"><a id="PTS_LIST_TITLE$${i}" class="ps-link">${code.replace(/^\S+/, '<b>$&</b>')}</a></div>
       <div id="win2divPTS_LIST_SUMMARY$${i}" class="pts_srchrsltsummary">${title}<p>${(i % 9) + 1} Class Options Available</p><br></div></div></li>`,
       )
       .join('')}</ul>`,
    listStyles,
    `window.opened = []
     for (const row of document.querySelectorAll('li'))
       row.onclick = () => window.opened.push(row.querySelector('a').textContent)`,
  )

const titles = [
  'Discovering Computer Science',
  'Computing Tools and Techniques Laboratory',
  'Computer Science I',
  'Computer Science II',
  'Foundations of Computing: Vectors, Matrices and an Introduction to Numerical Methods for Engineers',
  'Foundations of Data Structures',
]
const people = [
  'Ansel Reed Larkmoor',
  'Linnea Foxgrove',
  'Tobin Merrowby',
  'Petra Anneliese Willowmere',
  'Maximiliana Theodora Featherstonehaugh-Winterbourne',
  'Maren Dunhollow',
  'Odell Brackwater',
]

/** Fifty listed courses, which is the most that myUNT lists. */
export const sampleCourses = Array.from({ length: 50 }, (_, i): [string, string] => [
  'CSCE ' + (1010 + i * 15),
  titles[i % titles.length],
])

const lastFall = new Date().getFullYear() - 1 + ' Fall'
/** More than two years ago throughout the year. */
const yearsAgo = new Date().getFullYear() - 3 + ' Fall'

/**
 * Their grades in short. Every seventh course has none, and the fourth only a few. The fifth was last
 * taught years ago, and the sixth has no letter grades. The first names only someone who taught it years
 * before the others, and the last instructors of the second and the fifth taught them before the first.
 */
export const sampleSummaries: CourseGrades[] = sampleCourses.flatMap(([code], i) => {
  if (i % 7 === 6) return []
  const latest = i === 4 ? '2018 Fall' : lastFall
  if (i === 5) {
    const own = { counts: { P: 434, NP: 4, W: 6 }, sample: 444 }
    const instructors = [{ name: people[5], latest, semesters: 6, ...own }]
    return [{ code, latest, semesters: 6, ...own, ...release, instructorCount: 1, instructors }]
  }
  const { counts, sample } =
    i === 3
      ? record('', '', 2, 1, 1)
      : record('', '', 40 + i * 9, 35 + i * 7, 22, 6 + (i % 5), 9 + i, 12)
  const instructors = Array.from({ length: i === 3 ? 1 : 1 + (i % 5) }, (_, k) => {
    const own =
      i === 3
        ? record('', '', 2, 1, 1)
        : record('', '', 20 + ((i * 7 + k * 5) % 30), 14, 9 + k * 3, 3, 4 + k)
    const earlier = i === 0 || (i === 1 && k > 0) ? yearsAgo : i === 4 && k > 1 ? '2017 Fall' : latest
    return {
      name: people[(i + k) % people.length],
      latest: earlier,
      semesters: 1 + k,
      counts: own.counts,
      sample: own.sample,
    }
  })
  return [
    {
      code,
      latest,
      semesters: 6,
      counts,
      sample,
      ...release,
      instructorCount: instructors.length + (i === 3 ? 0 : i % 4),
      instructors,
    },
  ]
})
