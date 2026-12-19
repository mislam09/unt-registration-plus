import { api } from '../../shared/api'
import { storageKey, termId } from '../../shared/public'
import { accepts, gradeSummary, validMessage } from './messages'
import type { Message, Reply } from './messages'

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

async function handle(message: Message): Promise<Reply> {
  switch (message.type) {
    case 'save':
      await chrome.storage.local.set({ [storageKey(message.capture)]: message.capture })
      return { ok: true }
    case 'open': {
      const url = new URL(chrome.runtime.getURL('index.html'))
      if (message.term) url.searchParams.set('term', termId(message.term))
      if (message.code) url.searchParams.set('add', message.code)
      await chrome.tabs.create({ url: url.href })
      return { ok: true }
    }
    case 'history':
      return { ok: true, summary: gradeSummary(await api.grades(message.code)) }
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
