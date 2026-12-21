import { api } from '../../shared/api'
import { readConsent } from '../../shared/consent'
import { listingKey, storageKey, termId, validCapture } from '../../shared/public'
import { accepts, gradeDetails, listingLimit, savedListing, validMessage } from './messages'
import type { Command, Consent, Message, Reply } from './messages'

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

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

const failed = (error: string): Reply => ({ ok: false, error })
const unsaved = 'This listing is incomplete or too large to save.'

async function handle(message: Command): Promise<Reply> {
  switch (message.type) {
    case 'save': {
      const key = storageKey(message.capture)
      const listing = savedListing(message.capture, (await chrome.storage.local.get(key))[key])
      if (JSON.stringify(listing).length > listingLimit) return failed(unsaved)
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

/** Nothing but the question itself is answered before the student agrees to the data notice. */
async function answer(message: Message): Promise<Reply | Consent> {
  const agreed = await readConsent()
  if (message.type === 'consent') return { agreed }
  if (!agreed) return failed('To turn on UNT Registration Plus, select its icon in the Chrome toolbar.')
  try {
    return await handle(message)
  } catch {
    return failed(
      message.type === 'save'
        ? 'Chrome could not save this course. Try again.'
        : message.type === 'open'
          ? 'Chrome could not open the planner. Try again.'
          : 'Grade history unavailable. You can still use myUNT.',
    )
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (!accepts(sender, chrome.runtime.id, chrome.runtime.getURL('popup.html'))) return false
  if (!validMessage(message)) {
    reply(failed(unsaved))
    return false
  }
  void answer(message).then(reply)
  return true
})
