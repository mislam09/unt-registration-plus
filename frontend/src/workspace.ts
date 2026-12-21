import { useEffect, useEffectEvent, useState } from 'react'
import { api } from '../../shared/api'
import { preview } from '../../shared/public'
import type { Block, Course, Results, Term } from '../../shared/model'
import { parseWorkspace, readWorkspace, reconcile, saveWorkspace, storageKey } from './state'
import type { Workspace } from './state'
import { useResource } from './ui'

/**
 * The stored workspace for a term with saved listings, keeping only courses and sections still
 * captured. An `add` parameter in the address saves one more captured course.
 */
function startingWorkspace(term: Term, local?: Course[]): Workspace {
  const prior = readWorkspace(term)
  if (!local) return prior
  const add = new URLSearchParams(location.search).get('add')
  const codes = prior.codes.filter((code) => local.some((c) => c.code === code))
  if (add && !codes.includes(add) && codes.length < 10 && local.some((c) => c.code === add))
    codes.push(add)
  const ids = new Set(
    local.filter((c) => codes.includes(c.code)).flatMap((c) => c.sections.map((s) => s.classNumber)),
  )
  const instructorIds = new Set(
    local.flatMap((course) => course.sections.flatMap((s) => s.instructors.map((i) => i.id))),
  )
  const prefs = {
    ...prior.prefs,
    preferredInstructors: prior.prefs.preferredInstructors.filter((id) => instructorIds.has(id)),
    pinned: prior.prefs.pinned.filter((id) => ids.has(id)),
    excluded: prior.prefs.excluded.filter((id) => ids.has(id)),
  }
  return {
    ...prior,
    codes,
    optional: prior.optional.filter((code) => codes.includes(code)),
    prefs,
    option: codes.length === prior.codes.length ? prior.option : 0,
  }
}

/**
 * The planner's workspace for one term: read from and saved to this browser, kept in step with
 * other planner tabs, with the saved courses and the schedules generated for them. Saved courses
 * the term no longer lists are dropped with a notice.
 */
export function usePlannerWorkspace(term: Term, local?: Course[]) {
  const [ws, update] = useState<Workspace>(() => startingWorkspace(term, local))
  const [persisted, setPersisted] = useState(true)
  const [notice, setNotice] = useState('')
  const { codes, prefs } = ws
  const optional = codes.filter((code) => ws.optional.includes(code))
  const key = JSON.stringify([term.id, codes])
  const selectedLocal = local ? codes.flatMap((code) => local.filter((c) => c.code === code)) : []
  const saved = useResource(key, (signal) =>
    local
      ? Promise.resolve(selectedLocal)
      : codes.length
        ? api.batch(term.id, codes, signal)
        : Promise.resolve([]),
  )
  const loaded = saved.data ?? saved.previous ?? []
  const courses = codes.flatMap((code) => loaded.filter((c) => c.code === code))
  // Solve only once the saved courses are known to exist with their pinned sections.
  const consistent = !!local || (!!saved.data && reconcile(ws, saved.data).ws === ws)
  // A previous schedule must use the same course sections and blocked times it was solved with.
  const result = useResource<Results & { courses: Course[]; blocked: Block[] }>(
    JSON.stringify([key, optional, prefs]),
    async (signal) => {
      const schedules = !codes.length
        ? { plans: [], reasons: [], truncated: false }
        : local
          ? await preview(selectedLocal, prefs, signal, optional)
          : await api.solve(term.id, codes, optional, prefs, signal)
      return { ...schedules, courses: local ? selectedLocal : courses, blocked: prefs.blocked }
    },
    80,
    consistent || !codes.length,
  )
  const reconcileSaved = useEffectEvent((offered: Course[]) => {
    const next = reconcile(ws, offered)
    if (next.ws === ws) return
    update(next.ws)
    setNotice(
      [
        next.missing.length &&
          'Removed ' + next.missing.join(', ') + ' because ' + term.label + ' no longer lists it.',
        next.stale && 'Cleared pinned or excluded sections that are no longer listed.',
      ]
        .filter(Boolean)
        .join(' '),
    )
  })
  useEffect(() => {
    if (!local && saved.data) reconcileSaved(saved.data)
  }, [local, saved.data])
  // Keep planner tabs for the same term in step instead of letting the last write win.
  const adopt = useEffectEvent((stored: string | null) => {
    const next = parseWorkspace(term, stored)
    if (next && JSON.stringify(next) !== JSON.stringify(ws)) update(next)
  })
  useEffect(() => {
    const listener = (e: StorageEvent) => {
      if (e.key === storageKey(term)) adopt(e.newValue)
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  }, [term])
  useEffect(() => {
    setPersisted(saveWorkspace(term, ws))
    if (local && location.search) history.replaceState(null, '', location.pathname)
  }, [term, ws])
  return { ws, update, persisted, notice, setNotice, optional, saved, courses, result }
}
