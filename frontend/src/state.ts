import type { Course, Preferences, Term } from '../../shared/model'

export type Workspace = {
  codes: string[]
  prefs: Preferences
  option: number
  sample: boolean
}

export function initial(term: Term, example = true): Workspace {
  const sample = example && term.kind === 'synthetic' && term.id === 'demo-2027'
  return {
    codes: sample ? ['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610'] : [],
    sample,
    option: 0,
    prefs: {
      travelMinutes: 20,
      earliest: 540,
      latest: 1020,
      openOnly: true,
      minimizeGaps: true,
      fewerDays: false,
      fewerTransfers: true,
      shorterDays: true,
      preferredInstructors: [],
      pinned: sample ? ['11002', '13002'] : [],
      excluded: [],
      blocked: [],
    },
  }
}

export function readWorkspace(term: Term): Workspace {
  try {
    const value = JSON.parse(localStorage.getItem('planner:v1:' + term.id) || 'null')
    if (
      value &&
      Array.isArray(value.codes) &&
      value.codes.length <= 10 &&
      value.codes.every((c: unknown) => typeof c === 'string') &&
      Number.isInteger(value.option) &&
      value.option >= 0 &&
      value.prefs &&
      ['pinned', 'excluded', 'blocked', 'preferredInstructors'].every((k) =>
        Array.isArray(value.prefs[k]),
      )
    ) {
      return {
        ...initial(term, false),
        ...value,
        prefs: { ...initial(term, false).prefs, ...value.prefs },
      }
    }
  } catch {
    /* Storage may be disabled in a private session. */
  }
  return initial(term)
}

export function saveWorkspace(term: Term, ws: Workspace) {
  try {
    localStorage.setItem('planner:v1:' + term.id, JSON.stringify(ws))
    localStorage.setItem('planner:term', term.id)
    return true
  } catch {
    return false
  }
}

export function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
}

export function toggleCourse(ws: Workspace, c: Course): Workspace {
  const removing = ws.codes.includes(c.code)
  const ids = new Set(c.sections.map((s) => s.classNumber))
  const prefs = removing
    ? {
        ...ws.prefs,
        pinned: ws.prefs.pinned.filter((x) => !ids.has(x)),
        excluded: ws.prefs.excluded.filter((x) => !ids.has(x)),
      }
    : ws.prefs
  return { ...ws, codes: toggle(ws.codes, c.code), option: 0, prefs, sample: false }
}

export function changeSection(
  ws: Workspace,
  course: Course,
  id: string,
  action: 'pinned' | 'excluded',
): Workspace {
  const prefs = { ...ws.prefs }
  const other = action === 'pinned' ? 'excluded' : 'pinned'
  prefs[other] = prefs[other].filter((x) => x !== id)
  if (action === 'pinned' && !prefs.pinned.includes(id)) {
    const local = new Set(course.sections.map((s) => s.classNumber))
    prefs.pinned = prefs.pinned.filter(
      (n) => !local.has(n) || course.options.some((o) => o.includes(id) && o.includes(n)),
    )
  }
  prefs[action] = toggle(prefs[action], id)
  return {
    codes: ws.codes.includes(course.code) ? ws.codes : [...ws.codes, course.code],
    prefs,
    option: 0,
    sample: false,
  }
}
