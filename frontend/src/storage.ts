/**
 * What the planner keeps between visits, by key. Values are read from memory, so that a plan is on
 * screen in the first render.
 */
export type Store = {
  read: (key: string) => unknown
  /** Resolves to false when the browser refuses to keep the value. */
  write: (key: string, value: unknown) => Promise<boolean>
  /** Reports each value written in another planner tab. Returns a function that stops it. */
  subscribe: (listener: (key: string, value: unknown) => void) => () => void
}

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

/** The website's store. The browser clears it together with the browsing history. */
export const webStore: Store = {
  read(key) {
    try {
      return parse(localStorage.getItem(key))
    } catch {
      // Storage may be disabled in a private session.
      return undefined
    }
  },
  async write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      return true
    } catch {
      return false
    }
  },
  subscribe(listener) {
    const changed = (e: StorageEvent) => {
      if (e.key) listener(e.key, parse(e.newValue))
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  },
}

/**
 * Moves plans for saved listings that earlier versions kept in localStorage. Each stays there until
 * its copy is stored, and a plan already in extension storage is newer than the one left behind. The
 * extension plans only saved courses, so the plan of its former demo term goes, as does the old form
 * of the last chosen term.
 */
async function adoptOldPlans(kept: Record<string, unknown>) {
  // The extension's worker has none. It leaves the plans there to the next page that opens.
  if (typeof localStorage === 'undefined') return
  const old: Record<string, unknown> = {}
  for (const key of Object.keys(localStorage)) {
    if (key === 'planner:term' || key.startsWith('planner:v1:demo')) localStorage.removeItem(key)
    if (!key.startsWith('planner:v1:public-') || key in kept) continue
    const plan = parse(localStorage.getItem(key))
    if (plan) old[key] = plan
  }
  if (!Object.keys(old).length) return
  Object.assign(kept, old)
  try {
    await chrome.storage.local.set(old)
    for (const key of Object.keys(old)) localStorage.removeItem(key)
  } catch {
    // The plans still open from where they were. The next write reports that storage refuses them.
  }
}

/**
 * The extension's store. Unlike localStorage, `chrome.storage.local` outlives a cleared browsing
 * history. It reports a tab's own writes back to it, possibly after newer ones, so the tabs tell each
 * other about changes through a channel instead.
 */
export async function openExtensionStore(): Promise<Store> {
  const kept = await chrome.storage.local.get<Record<string, unknown>>(null)
  await adoptOldPlans(kept)
  const channel = new BroadcastChannel('planner')
  const listeners = new Set<(key: string, value: unknown) => void>()
  channel.onmessage = ({ data: { key, value } }: MessageEvent<{ key: string; value: unknown }>) => {
    kept[key] = value
    for (const listener of listeners) listener(key, value)
  }
  return {
    read: (key) => kept[key],
    async write(key, value) {
      kept[key] = value
      try {
        await chrome.storage.local.set({ [key]: value })
        channel.postMessage({ key, value })
        return true
      } catch {
        return false
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
