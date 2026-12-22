export type Term = {
  id: string
  label: string
  starts: string
  ends: string
  collected: string
  kind: 'synthetic' | 'official' | 'external' | 'public'
  source: string
  /** What the classes of a catalog cover, such as "UNT’s most-taken undergraduate courses". */
  scope?: string | null
  /** The schedule that a catalog opens with: its courses, and the class numbers pinned in them. */
  example?: { codes: string[]; pinned: string[] } | null
}
export type Block = { day: number; start: number; end: number }
/** Inclusive ISO `starts` and `ends` dates limit a meeting to part of the term; null means all of it. */
export type Meeting = Block & {
  campus: string | null
  room: string | null
  starts: string | null
  ends: string | null
}
export type Instructor = { id: string; name: string }
/**
 * How a section is held: at the times of its meetings, online without set times, or as arranged with
 * its instructor, as lessons and research are. The times of an 'unknown' one are not confirmed.
 */
export type Timing = 'scheduled' | 'async' | 'arranged' | 'unknown'
export type Section = {
  classNumber: string
  number: string
  component: string
  requirements?: string
  mode: string
  status: 'Open' | 'Closed' | 'Waitlist' | 'Unknown'
  seats: number | null
  capacity: number | null
  timing: Timing
  /**
   * The inclusive ISO dates of a section saved from myUNT, or of one in a catalog that does not run the
   * whole term. One without set times has them as well.
   */
  starts?: string | null
  ends?: string | null
  /**
   * For a section that meets on dates of its own, which only its class detail on myUNT shows, whether
   * they have been read. Until then its meetings are those of every week between its dates.
   */
  detailDates?: 'unread' | 'read'
  instructors: Instructor[]
  meetings: Meeting[]
}
export type Course = {
  code: string
  title: string
  credits: number | null
  /** The highest credit count of a variable-credit course, whose lowest is `credits`. Missing or null when fixed. */
  creditsMax?: number | null
  description: string
  prerequisites: string
  corequisites: string
  sections: Section[]
  options: string[][]
  matches: string[]
}
export type History = {
  period: string
  instructor: string
  source: string
  url: string
  convention: string
  /** Outcomes by grade code as released, including codes outside UNT's grading system. */
  counts: Record<string, number>
  sample: number
}
/**
 * Why the grade import left a section of five or more students out, in the order it checks.
 * Sections under five are in no count.
 */
export type ExclusionReason =
  | 'no_grades'
  | 'missing_instructor'
  | 'ambiguous_instructor'
  | 'blank_grade'
  | 'zero_count'
  | 'duplicate_grade'
  | 'enrollment_mismatch'
export type Exclusion = {
  reason: ExclusionReason
  sections: number
  /** Enrollment of those sections as released, or null for sections without grades. */
  students: number | null
}
/** For one course, semester and grade source, the sections shown and the sections left out. */
export type Coverage = {
  period: string
  source: string
  url: string
  convention: string
  shown: number
  excluded: Exclusion[]
}
/** Coverage lists only the semesters imported since the import began recording it. */
export type Grades = {
  records: History[]
  coverage: Coverage[]
  /** The code that the course had when some of the records were made, if UNT has changed it since. */
  formerCode?: string | null
}
/** An instructor's grades in one course, summed over the newest grade release. */
export type TaughtCourse = Pick<History, 'counts' | 'sample' | 'source' | 'url' | 'convention'> & {
  code: string
  title: string | null
  /** The newest period with these grades, such as "2025 Fall", and how many periods have some. */
  latest: string
  semesters: number
}
/** Courses are newest first. A name without grade records has none. */
export type InstructorGrades = { name: string; courses: TaughtCourse[] }
export type Instructors = { instructors: InstructorGrades[] }
/**
 * A course's grades summed over the newest grade release, with its instructors: those of
 * the latest semester first, then the ones with the most students. `instructorCount` counts them all.
 */
export type CourseGrades = Omit<TaughtCourse, 'title'> & {
  instructorCount: number
  instructors: (Pick<TaughtCourse, 'latest' | 'semesters' | 'counts' | 'sample'> & { name: string })[]
}
/** Listed courses without grades are left out. */
export type GradeSummaries = { courses: CourseGrades[] }
export type Preferences = {
  earliest: number
  latest: number
  travelMinutes: number
  openOnly: boolean
  minimizeGaps: boolean
  shorterDays: boolean
  fewerDays: boolean
  fewerTransfers: boolean
  preferredInstructors: string[]
  pinned: string[]
  excluded: string[]
  blocked: Block[]
}
export type Plan = {
  classes: Record<string, string[]>
  penalty: number
  breakdown: Record<'outsideHours' | 'gaps' | 'instructors' | 'days' | 'transfers' | 'longDays', number>
  days: number
  gapMinutes: number
  transfers: number
  longestDay: number
  outsideMinutes: number
  /** Optional courses this plan leaves out, present when the request had optional courses. */
  omitted?: string[]
}
export type Results = {
  plans: Plan[]
  reasons: string[]
  /**
   * Why each optional course without a section that can be used is left out of every plan, by course
   * code, present when the request had optional courses.
   */
  unavailable?: Record<string, string>
  truncated: boolean
  /** Present and true when the shorter time limit of a busy server stopped the search. */
  busy?: boolean
}
export type Page = { items: Course[]; hasMore: boolean }
export type Filters = Partial<
  Record<
    'q' | 'subject' | 'credits' | 'status' | 'mode' | 'campus' | 'day' | 'from' | 'to' | 'instructor',
    string
  >
>
/**
 * What the service says to every release. An extension older than `minExtensionVersion` has to be
 * updated, and `notice` is a plain sentence for students, such as a planned outage.
 */
export type Meta = { apiVersion: number; minExtensionVersion: string; notice: string | null }
