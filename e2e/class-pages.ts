import type { CourseGrades, Grades, History, InstructorGrades } from '../shared/model'
import { record } from './extension-pages'

/**
 * Pages for the store images: the class options of four courses that a student might plan together, and
 * search results that list one of them. The course codes and titles are UNT's. The sections, class
 * numbers, seats, instructors and grades are invented.
 */
type Section = {
  classNumber: number
  /** As myUNT writes it, or "None" for a class without meeting times. */
  times: string
  room: string
  instructor: string
  /** Open seats and capacity. */
  seats: [number, number]
}

export type ClassPage = {
  code: string
  title: string
  units: number
  description: string
  components: string
  sections: Record<string, Section>
  /** The section numbers of each option, such as a lecture and its lab. */
  options: string[][]
  grades: History[]
}

const section = (
  classNumber: number,
  times: string,
  room: string,
  instructor: string,
  ...seats: [number, number]
): Section => ({ classNumber, times, room, instructor, seats })

export const classPages: ClassPage[] = [
  {
    code: 'CSCE 1030',
    title: 'COMPUTER SCIENCE I',
    units: 3,
    description:
      '1030. Computer Science I. 3 hours. Design and test small programs using functions, control ' +
      'flow, arrays and files.',
    components: 'Lecture, Laboratory',
    sections: {
      '001': section(90114, 'Tuesday Thursday 9:30AM to 10:50AM', 'NTDP B142', 'Merrowby,Tobin', 14, 90),
      '002': section(90115, 'Monday Wednesday 1:00PM to 2:20PM', 'NTDP B155', 'Foxgrove,Linnea', 22, 90),
      '301': section(90121, 'Monday 11:00AM to 12:50PM', 'NTDP F218', 'Larkmoor,Ansel', 5, 30),
      '302': section(90122, 'Friday 1:00PM to 2:50PM', 'NTDP F218', 'Larkmoor,Ansel', 9, 30),
      '303': section(90123, 'Friday 10:00AM to 11:50AM', 'NTDP F204', 'Dunhollow,Maren', 3, 30),
      '304': section(90124, 'Thursday 2:30PM to 4:20PM', 'NTDP F204', 'Dunhollow,Maren', 11, 30),
    },
    options: [
      ['001', '301'],
      ['001', '302'],
      ['002', '303'],
      ['002', '304'],
    ],
    grades: [
      record('2025 Fall', 'Linnea Foxgrove', 71, 58, 31, 9, 14, 12),
      record('2025 Spring', 'Linnea Foxgrove', 64, 61, 28, 11, 17, 15),
      record('2024 Fall', 'Linnea Foxgrove', 60, 55, 33, 12, 18, 14),
      record('2025 Fall', 'Tobin Merrowby', 48, 52, 39, 16, 27, 21),
      record('2024 Fall', 'Tobin Merrowby', 51, 49, 37, 18, 24, 19),
      record('2025 Fall', 'Ansel Larkmoor', 22, 17, 8, 2, 4, 3),
    ],
  },
  {
    code: 'MATH 1710',
    title: 'CALCULUS I',
    units: 4,
    description:
      '1710. Calculus I. 4 hours. Limits, derivatives, integrals and their uses in one variable.',
    components: 'Lecture, Recitation',
    sections: {
      '110': section(
        90236,
        'Monday Wednesday Friday 10:00AM to 10:50AM',
        'GAB 105',
        'Willowmere,Petra',
        18,
        75,
      ),
      '201': section(90241, 'Tuesday 2:00PM to 2:50PM', 'GAB 317', 'Thornquist,Iris', 6, 25),
      '120': section(90237, 'Monday Wednesday 9:00AM to 10:20AM', 'GAB 105', 'Brackwater,Odell', 7, 75),
      '202': section(90242, 'Thursday 11:30AM to 12:20PM', 'GAB 317', 'Thornquist,Iris', 8, 25),
    },
    options: [
      ['110', '201'],
      ['120', '202'],
    ],
    grades: [
      record('2025 Fall', 'Petra Willowmere', 34, 29, 21, 9, 13, 11),
      record('2025 Spring', 'Petra Willowmere', 31, 33, 19, 10, 12, 9),
      record('2025 Fall', 'Odell Brackwater', 22, 28, 24, 12, 16, 14),
      record('2025 Fall', 'Iris Thornquist', 14, 9, 5, 1, 2, 2),
    ],
  },
  {
    code: 'ENGL 1310',
    title: 'COLLEGE WRITING I',
    units: 3,
    description: '1310. College Writing I. 3 hours. Practice in drafting, revising and using sources.',
    components: 'Lecture',
    sections: {
      '004': section(
        90352,
        'Monday Wednesday Friday 11:00AM to 11:50AM',
        'LANG 209',
        'Pennrose,Jules',
        4,
        25,
      ),
      '011': section(90359, 'Tuesday Thursday 2:00PM to 3:20PM', 'LANG 311', 'Ashgrove,Cora', 9, 25),
    },
    options: [['004'], ['011']],
    grades: [
      record('2025 Fall', 'Jules Pennrose', 24, 15, 5, 1, 3, 2),
      record('2025 Fall', 'Cora Ashgrove', 29, 13, 4, 1, 2, 1),
      record('2025 Spring', 'Cora Ashgrove', 27, 14, 3, 2, 2, 2),
    ],
  },
  {
    code: 'HIST 2610',
    title: 'UNITED STATES HISTORY TO 1865',
    units: 3,
    description:
      '2610. United States History to 1865. 3 hours. From the first peoples to the Civil War.',
    components: 'Lecture',
    sections: {
      '002': section(90417, 'Tuesday Thursday 12:30PM to 1:50PM', 'WH 121', 'Wetherlane,Amos', 31, 120),
      '005': section(90420, 'Monday Wednesday 3:30PM to 4:50PM', 'WH 122', 'Quillfeather,Nadia', 12, 60),
    },
    options: [['002'], ['005']],
    grades: [
      record('2025 Fall', 'Amos Wetherlane', 38, 36, 21, 8, 11, 9),
      record('2024 Fall', 'Amos Wetherlane', 35, 39, 20, 9, 12, 10),
      record('2025 Fall', 'Nadia Quillfeather', 26, 17, 8, 2, 4, 3),
    ],
  },
]

/** The service's answer about the grades of a course. */
export const gradesOf = (code: string): Grades => ({
  records: classPages.find((page) => page.code === code)?.grades ?? [],
  coverage: [],
})

/** The other courses of the instructor who is new to the first course. */
export const classInstructors: InstructorGrades[] = [
  {
    name: 'Maren Dunhollow',
    courses: [
      listedAs('CSCE 1040', 'Computer Science II', [record('2025 Fall', '', 25, 14, 5, 1, 2, 2)]),
      listedAs('CSCE 2100', 'Foundations of Computing', [record('2025 Spring', '', 19, 9, 4, 0, 1, 1)]),
    ],
  },
]

/** Adds up records as the service does for one course. */
function added(records: History[]) {
  const counts: Record<string, number> = {}
  for (const [grade, n] of records.flatMap((one) => Object.entries(one.counts)))
    counts[grade] = (counts[grade] ?? 0) + n
  const [{ period: latest, source, url, convention }] = records
  const sample = records.reduce((total, one) => total + one.sample, 0)
  const semesters = new Set(records.map((one) => one.period)).size
  return { latest, semesters, counts, sample, source, url, convention }
}

function listedAs(code: string, title: string, records: History[]) {
  return { code, title, ...added(records) }
}

/** The courses of the search results: how many options each has and its grades, the newest first. */
const results: [code: string, title: string, options: number, grades: History[]][] = [
  [
    'CSCE 1010',
    'Discovering Computer Science',
    11,
    [
      record('2025 Fall', 'Ansel Larkmoor', 61, 33, 12, 3, 8, 6),
      record('2025 Fall', 'Hollis Fennimore', 38, 19, 9, 4, 6, 5),
    ],
  ],
  [
    'CSCE 1015',
    'Computing Tools and Techniques Laboratory',
    3,
    [record('2025 Fall', 'Hollis Fennimore', 27, 9, 3, 0, 2, 1)],
  ],
  ['CSCE 1030', 'Computer Science I', 4, classPages[0].grades],
  [
    'CSCE 1040',
    'Computer Science II',
    5,
    [
      record('2025 Fall', 'Tobin Merrowby', 41, 46, 30, 12, 19, 17),
      record('2025 Fall', 'Maren Dunhollow', 25, 14, 5, 1, 2, 2),
      record('2025 Spring', 'Odette Stonebridge', 33, 31, 20, 9, 11, 10),
      record('2024 Fall', 'Linnea Foxgrove', 28, 24, 13, 4, 7, 6),
    ],
  ],
  [
    'CSCE 2100',
    'Foundations of Computing',
    6,
    [
      record('2025 Fall', 'Odette Stonebridge', 36, 34, 22, 7, 12, 9),
      record('2025 Spring', 'Maren Dunhollow', 19, 9, 4, 0, 1, 1),
    ],
  ],
  [
    'CSCE 2110',
    'Foundations of Data Structures',
    7,
    [
      record('2025 Fall', 'Linnea Foxgrove', 30, 27, 17, 6, 8, 7),
      record('2025 Fall', 'Percy Hollowell', 21, 26, 19, 8, 11, 9),
      record('2024 Fall', 'Odette Stonebridge', 24, 21, 12, 5, 6, 5),
    ],
  ],
  ['CSCE 2120', 'Foundations of Computing: Vectors and Matrices', 2, []],
]

/** The service's answer about the grades of the listed courses. */
export const searchGrades: CourseGrades[] = results.flatMap(([code, , , records]) => {
  if (!records.length) return []
  const names = [...new Set(records.map((one) => one.instructor))]
  const instructors = names.map((name) => {
    const { latest, semesters, counts, sample } = added(records.filter((r) => r.instructor === name))
    return { name, latest, semesters, counts, sample }
  })
  return [{ code, ...added(records), instructorCount: names.length, instructors }]
})

const field = (id: string, value: string) => `<span id="${id}">${value}</span>`
const fact = (label: string, id: string, value: string) =>
  `<dt>${label}</dt><dd>${field(id, value)}</dd>`

/** One row of the class options, with the ids that myUNT gives the parts of its grid. */
function row({ sections }: ClassPage, option: string[], index: number) {
  const parts = option.map((number) => ({ number, ...sections[number] }))
  const open = parts.every(({ seats }) => seats[0] > 0)
  const lines = (name: string, value: (part: (typeof parts)[number]) => string) =>
    parts
      .map(
        (part, i) => `<div>${field(`SSR_CLSRCH_F_WK_SSR_${name}_${i + 1}$${index}`, value(part))}</div>`,
      )
      .join('')
  const links = parts.map(
    ({ number, classNumber }, i) =>
      `<div><a id="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_${i + 1}$${index}">` +
      `Section ${number} - Class Nbr ${classNumber}</a></div>`,
  )
  const cells = [
    `<a id="SSR_CLSRCH_F_WK_SSR_OPTION_DESCR$${index}">${index + 1}</a>`,
    field(`SSR_DER_CS_GRP_SSR_DESCR$${index}`, open ? 'Open' : 'Closed'),
    links.join(''),
    lines('MTG_DT_LONG', () => '01/11/2027 - 05/07/2027'),
    lines('MTG_SCHED_L', (part) => part.times),
    lines('MTG_LOC_LONG', (part) => part.room),
    lines('INSTR_LONG', (part) => part.instructor),
    lines('DESCR50', ({ seats }) => `Open Seats ${seats[0]} of ${seats[1]}`),
  ]
  return `<tr id="SSR_CLS_DTLS_VW$0_row_${index}">${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`
}

const headings = ['Option', 'Status', 'Class', 'Meeting Dates', 'Days and Times', 'Room', 'Instructor']

// These pages have myUNT's fields and none of its design, so each is named as a sample.
const frame = `
      body { margin: 0; padding: 18px 32px; font: 14px/1.45 sans-serif; color: #222 }
      header { display: flex; align-items: baseline; gap: 12px; font-size: 21px; font-weight: 600 }
      header p { margin: 0 0 0 auto; font-size: 13px; font-weight: 400; color: #666 }`

/** Class options as the extension reads them, with Course Information expanded. */
export const classPage = (page: ClassPage) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>${frame}
      h2 { margin: 10px 0 6px; font-size: 16px }
      dl { display: grid; grid-template-columns: 90px 1fr 70px 1fr 100px 2fr; gap: 4px 0; margin: 0 0 10px }
      dd:first-of-type { grid-column: 2 / -1 }
      dt { color: #666 }
      dd { margin: 0 }
      table { width: 100%; margin-top: 6px; border-collapse: collapse; font-size: 13px }
      th { padding: 6px 12px 6px 0; text-align: left; color: #666; font-weight: 600 }
      td { padding: 11px 12px 11px 0; border-top: 1px solid #ddd; vertical-align: top; white-space: nowrap }
      td div + div { margin-top: 6px }
      td:nth-child(7) { min-width: 150px }
    </style>
  </head>
  <body>
    <header>
      ${field('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG', page.code)}
      ${field('SSR_CRSE_INFO_V_COURSE_TITLE_LONG', page.title)}
      <p>Sample class page with fictional instructors and grades</p>
    </header>
    <div>${field('TERM_VAL_TBL_DESCR', '2027 Spring')}</div>
    <div class="psc_collapsible">
      <h2 class="ps_header-group"><a role="button" aria-expanded="true">Course Information</a></h2>
      <dl>
        ${fact('Description', 'SSR_CRSE_INFO_V_DESCRLONG', page.description)}
        ${fact('Units', 'SSR_CLSRCH_F_WK_UNITS_RANGE', page.units.toFixed(2))}
        ${fact('Grading', 'SSR_CLSRCH_F_WK_SSR_GRAD_BASIS_LNG', 'Graded')}
        ${fact('Components', 'SSR_CLSRCH_F_WK_SSR_COMPONENT_LONG', page.components)}
      </dl>
    </div>
    <table>
      <thead><tr>${[...headings, 'Seats'].map((name) => `<th>${name}</th>`).join('')}</tr></thead>
      <tbody>${page.options.map((option, i) => row(page, option, i)).join('')}</tbody>
    </table>
  </body>
</html>`

/** Search results as the extension reads them. */
export const searchPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>${frame}
      ul { margin: 12px 0 0; padding: 0; list-style: none; border-top: 1px solid #ddd }
      li { position: relative; padding: 13px 0; border-bottom: 1px solid #ddd }
      li::after { content: '›'; position: absolute; top: 26px; right: 6px; font-size: 20px; color: #666 }
      li a { font-size: 16px; font-weight: 600; color: #0d5f9e }
    </style>
  </head>
  <body>
    <header>
      Class search results
      <p>Sample search page with fictional instructors and grades</p>
    </header>
    <div>${results.length} courses with keyword CSCE</div>
    <ul>${results
      .map(
        ([code, title, options], i) => `<li id="PTS_RSLTS_LIST$0_row_${i}">
      <div id="win2divPTS_RSLT_LIST_PTS_GROUPBOX3$${i}">
        <a id="PTS_LIST_TITLE$${i}">${code}</a>
        <div id="win2divPTS_LIST_SUMMARY$${i}">${title}<br />${options} Class Options Available</div>
      </div></li>`,
      )
      .join('')}</ul>
  </body>
</html>`
