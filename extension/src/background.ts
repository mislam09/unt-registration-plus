import { api } from '../../shared/api'
import { listingKey, storageKey, termId, validCapture } from '../../shared/public'
import { accepts, gradeDetails, listingLimit, savedListing, validMessage } from './messages'
import type { Message, Reply } from './messages'
import { welcomeOnInstall } from './setup'

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
welcomeOnInstall()

// Reusing one planner tab avoids two tabs of the same term saving over each other. The tab
// reloads to read new listings; its selections are already stored on every change.
async function openPlanner(term?: string, code?: string) {
  const page = chrome.runtime.getURL('index.html')
  const url = new URL(page)
  if (term) url.searchParams.set('term', termId(term))
  if (code) url.searchParams.set('add', code)
  const [tab] = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] })).filter(
    (c) => c.frameId === 0 && c.documentUrl?.split(/[?#]/)[0] === page,
  )
  if (!tab) return void (await chrome.tabs.create({ url: url.href }))
  await chrome.tabs.update(tab.tabId, term || code ? { url: url.href, active: true } : { active: true })
  await chrome.windows.update(tab.windowId, { focused: true })
}

async function handle(message: Message): Promise<Reply> {
  switch (message.type) {
    case 'save': {
      const key = storageKey(message.capture)
      const listing = savedListing(message.capture, (await chrome.storage.local.get(key))[key])
      if (JSON.stringify(listing).length > listingLimit)
        return { ok: false, error: 'This listing is too large to save.' }
      await chrome.storage.local.set({ [key]: listing })
      return { ok: true }
    }
    case 'open':
      await openPlanner(message.term, message.code)
      return { ok: true }
    case 'history':
      return { ok: true, grades: gradeDetails(await api.grades(message.code)) }
    case 'saved': {
      const key = listingKey(message.term, message.code)
      const entry: unknown = (await chrome.storage.local.get(key))[key]
      return { ok: true, saved: validCapture(entry) ? entry.collected : null }
    }
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (!accepts(sender, chrome.runtime.id, chrome.runtime.getURL('popup.html'))) return false
  if (!validMessage(message)) {
    reply({ ok: false, error: 'This listing is incomplete or too large.' })
    return false
  }
  handle(message)
    .then(reply)
    .catch(() =>
      reply({
        ok: false,
        error:
          message.type === 'history'
            ? 'Grade history unavailable. You can still use myUNT.'
            : 'Could not complete this action. Check extension storage.',
      }),
    )
  return true
})
