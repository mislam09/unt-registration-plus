export type Term = {
  id: string
  label: string
  starts: string
  ends: string
  collected: string
  kind: 'synthetic' | 'official' | 'external' | 'public'
  source: string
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
export type Section = {
  classNumber: string
  number: string
  component: string
  requirements?: string
  mode: string
  status: 'Open' | 'Closed' | 'Waitlist' | 'Unknown'
  seats: number | null
  capacity: number | null
  timing: 'scheduled' | 'async' | 'unknown'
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
  counts: Record<string, number>
  sample: number
}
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
   * Why each optional course without an eligible section is left out of every plan, by course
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
