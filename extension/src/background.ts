import { readConsent } from '../../shared/consent'
import { termId } from '../../shared/public'
import { fitsOf } from './fit'
import { lookups } from './lookup'
import { accepts, validMessage } from './messages'
import type { Command, Consent, Message, Notification, Reply } from './messages'
import { choose, chosen, creditsOf, detailed, drop, othersOf, Refusal } from './saving'
import { welcomeOnInstall } from './setup'
import { keepTitles } from './titles'

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
welcomeOnInstall()

const grades = lookups()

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

/**
 * Tells the class options pages in every tab that something was saved or removed, so that each asks
 * again about its own course. They cannot follow storage, which is closed to them. Chrome gives no
 * addresses with the tabs, and those without such a page do not answer.
 */
async function announce() {
  const changed: Notification = { type: 'changed' }
  for (const { id } of await chrome.tabs.query({}))
    if (id !== undefined) chrome.tabs.sendMessage(id, changed, { frameId: 0 }).catch(() => {})
}
chrome.storage.local.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => key.startsWith('listing:'))) void announce()
})

const failed = (error: string): Reply => ({ ok: false, error })

async function handle(message: Command): Promise<Reply> {
  switch (message.type) {
    case 'summaries':
      void keepTitles(message.titles)
      return grades.summaries(message.codes, message.again)
    case 'records':
      return grades.records(message.code, message.names, message.others, message.again)
    case 'chosen':
      return {
        ok: true,
        chosen: await chosen(message.term, message.code),
        credits: await creditsOf(message.term, message.code),
      }
    case 'choose':
      return { ok: true, chosen: await choose(message.capture) }
    case 'refresh':
      return { ok: true, chosen: await choose(message.capture, message.changed) }
    case 'drop':
      return { ok: true, chosen: await drop(message.term, message.code, message.options) }
    case 'fits':
      return {
        ok: true,
        fits: fitsOf(await detailed(message.capture), await othersOf(message.capture)),
      }
    case 'open':
      await openPlanner(message.term, message.code)
      return { ok: true }
  }
}

const failures: Partial<Record<Command['type'], string>> = {
  choose: 'Could not save this. Try again.',
  drop: 'Could not remove this. Try again.',
  open: 'Could not open the planner. Try again.',
}

/** Nothing but the question itself is answered before the student agrees to the data notice. */
async function answer(message: Message): Promise<Reply | Consent> {
  const agreed = await readConsent()
  if (message.type === 'consent') return { agreed }
  if (!agreed) return failed('To turn on UNT Registration Plus, select its icon in the Chrome toolbar.')
  try {
    return await handle(message)
  } catch (error) {
    if (error instanceof Refusal) return failed(error.message)
    return failed(failures[message.type] ?? 'This did not work. Try again.')
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (!accepts(sender, chrome.runtime.id, chrome.runtime.getURL('popup.html'))) return false
  if (!validMessage(message)) {
    reply(failed('Could not save this. Reload the page or save fewer options.'))
    return false
  }
  void answer(message).then(reply)
  return true
})
