import { api } from '../../shared/api'
import { storageKey, termId } from '../../shared/public'
import { supported, validMessage } from './messages'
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
    case 'history': {
      const history = await api.grades(message.code)
      if (!history.length) return { ok: true, summary: 'No verified grade history.' }
      const period = history[0].period
      const latest = history.filter((h) => h.period === period && h.convention === history[0].convention)
      const n = latest.reduce((total, r) => total + r.sample, 0)
      const a = latest.reduce((total, r) => total + (r.counts.A || 0), 0)
      return {
        ok: true,
        summary:
          period +
          ' · A grades ' +
          ((100 * a) / n).toFixed(1) +
          '% of ' +
          n +
          ' outcomes · ' +
          latest[0].source,
      }
    }
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  const popup = sender.url === chrome.runtime.getURL('popup.html')
  if (
    sender.id !== chrome.runtime.id ||
    (!popup && (!supported(sender.url || '') || sender.frameId !== 0))
  )
    return false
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
