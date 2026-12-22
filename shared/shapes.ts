import type {
  Course,
  CourseGrades,
  Coverage,
  Exclusion,
  Grades,
  GradeSummaries,
  History,
  Instructor,
  InstructorGrades,
  Instructors,
  Meeting,
  Meta,
  Page,
  Plan,
  Results,
  Section,
  TaughtCourse,
  Term,
} from './model'
import { versionPattern } from './version'

type Check = (value: unknown) => boolean

/**
 * Whether an API answer holds the fields the planner reads, with the right types. The API may add
 * fields and codes, so unknown fields pass and text is not limited to the values known today.
 */
export type Shape<T> = (value: unknown) => value is T

const text = (value: unknown): value is string => typeof value === 'string'
const number = (value: unknown): value is number => typeof value === 'number'
const flag = (value: unknown): value is boolean => typeof value === 'boolean'
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** A value that may be null or left out. */
const maybe =
  (check: Check): Check =>
  (value) =>
    value == null || check(value)

export const list =
  <T>(check: Shape<T>) =>
  (value: unknown): value is T[] =>
    Array.isArray(value) && value.every(check)

const map =
  (check: Check): Check =>
  (value) =>
    object(value) && Object.values(value).every(check)

/** Every field of the type must be named, so a field added to the model needs a check here. */
const fields =
  <T>(checks: { [K in keyof T]-?: Check }) =>
  (value: unknown): value is T =>
    object(value) && Object.entries<Check>(checks).every(([key, check]) => check(value[key]))

export const term = fields<Term>({
  id: text,
  label: text,
  starts: text,
  ends: text,
  collected: text,
  kind: text,
  source: text,
  scope: maybe(text),
  example: maybe(fields<NonNullable<Term['example']>>({ codes: list(text), pinned: list(text) })),
})

const meeting = fields<Meeting>({
  day: number,
  start: number,
  end: number,
  campus: maybe(text),
  room: maybe(text),
  starts: maybe(text),
  ends: maybe(text),
})

const section = fields<Section>({
  classNumber: text,
  number: text,
  component: text,
  requirements: maybe(text),
  mode: text,
  status: text,
  seats: maybe(number),
  capacity: maybe(number),
  timing: text,
  starts: maybe(text),
  ends: maybe(text),
  detailDates: maybe(text),
  instructors: list(fields<Instructor>({ id: text, name: text })),
  meetings: list(meeting),
})

export const course = fields<Course>({
  code: text,
  title: text,
  credits: maybe(number),
  creditsMax: maybe(number),
  description: text,
  prerequisites: text,
  corequisites: text,
  sections: list(section),
  options: list(list(text)),
  matches: list(text),
})

export const page = fields<Page>({ items: list(course), hasMore: flag })

export const grades = fields<Grades>({
  records: list(
    fields<History>({
      period: text,
      instructor: text,
      source: text,
      url: maybe(text),
      convention: text,
      counts: map(number),
      sample: number,
    }),
  ),
  coverage: list(
    fields<Coverage>({
      period: text,
      source: text,
      url: maybe(text),
      convention: text,
      shown: number,
      excluded: list(fields<Exclusion>({ reason: text, sections: number, students: maybe(number) })),
    }),
  ),
  formerCode: maybe(text),
})

export const instructors = fields<Instructors>({
  instructors: list(
    fields<InstructorGrades>({
      name: text,
      courses: list(
        fields<TaughtCourse>({
          code: text,
          title: maybe(text),
          latest: text,
          semesters: number,
          counts: map(number),
          sample: number,
          source: text,
          url: maybe(text),
          convention: text,
        }),
      ),
    }),
  ),
})

export const summaries = fields<GradeSummaries>({
  courses: list(
    fields<CourseGrades>({
      code: text,
      latest: text,
      semesters: number,
      counts: map(number),
      sample: number,
      source: text,
      url: maybe(text),
      convention: text,
      instructorCount: number,
      instructors: list(
        fields<CourseGrades['instructors'][number]>({
          name: text,
          latest: text,
          semesters: number,
          counts: map(number),
          sample: number,
        }),
      ),
    }),
  ),
})

const plan = fields<Plan>({
  classes: map(list(text)),
  penalty: number,
  breakdown: fields<Plan['breakdown']>({
    outsideHours: number,
    gaps: number,
    instructors: number,
    days: number,
    transfers: number,
    longDays: number,
  }),
  days: number,
  gapMinutes: number,
  transfers: number,
  longestDay: number,
  outsideMinutes: number,
  omitted: maybe(list(text)),
})

export const results = fields<Results>({
  plans: list(plan),
  reasons: list(text),
  unavailable: maybe(map(text)),
  truncated: flag,
  busy: maybe(flag),
})

/** Only what version 1 of the API says about itself. Any other answer counts as none. */
export const meta = fields<Meta>({
  apiVersion: (value) => value === 1,
  minExtensionVersion: (value) => typeof value === 'string' && versionPattern.test(value),
  notice: maybe(text),
})
