import type { Section } from '../shared/model'

export type CatalogTerm = {
  myunt: string
  label: string
  starts: string
  ends: string
  scope: string
  example?: { courses: string[]; pinned: string[] }
}
export type CourseRead = { code: string; collected: string } & (
  | { offered: false }
  | {
      offered: true
      title: string
      modes: string[]
      filtered?: Record<string, string[][]>
      sessions: { classes: string[]; session?: string }[]
      unread: number
      rest: { total: number } | null
      capture: {
        term: string
        course: {
          code: string
          credits: number | null
          creditsMax?: number | null
          sections: Section[]
          options: string[][]
        }
      } | null
    }
)
export function words(value: string): string
export function unsettledModes(modes: string[]): string[]
export function instructorId(name: string): string
export function snapshot(
  id: string,
  term: CatalogTerm,
  read: CourseRead[],
): { text: string; report: string }
