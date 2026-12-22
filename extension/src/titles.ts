const small = /^(a|an|and|as|at|but|by|for|from|in|nor|of|on|or|the|to|via|vs|with)$/
const roman = /^(?=[IVX])X{0,3}(IX|IV|V?I{0,3})$/

/**
 * A title in capitals, as the class page shortens it, in the case of a heading: "INTRO TO COMM" becomes
 * "Intro to Comm". Roman numerals stay, and so do one or two letters that are no small word, as in "U S FM
 * 1865". A title with any small letter stays as it is.
 */
export function readable(title: string) {
  if (/\p{Ll}/u.test(title)) return title
  return title.replace(/[\p{L}\d]+(?:['’]\p{L}+)*/gu, (word, at: number) => {
    const lower = word.toLowerCase()
    if (/\d/.test(word)) return /^\d+(st|nd|rd|th|s)$/.test(lower) ? lower : word
    // Small words are capital at the start and after a colon. The "A" of "PART A" ends its title.
    const inside = /[^\s:]\s*$/.test(title.slice(0, at)) && (word !== 'A' || at + 1 < title.length)
    if (small.test(lower)) return inside ? lower : word[0] + lower.slice(1)
    return word.length <= 2 || roman.test(word) ? word : word[0] + lower.slice(1)
  })
}

const keyOf = (code: string) => 'title:' + code

/**
 * Keeps full titles from the search results for the class pages that the student opens from there. They
 * lie in memory, where only the extension's own pages can read them, and go when Chrome closes. Saving a
 * course works without them.
 */
export async function keepTitles(titles: Record<string, string> = {}) {
  const entries = Object.entries(titles).map(([code, title]) => [keyOf(code), title])
  if (entries.length) await chrome.storage.session.set(Object.fromEntries(entries)).catch(() => {})
}

/** The full title of a course, if its search results were shown since Chrome started. */
export async function keptTitle(code: string) {
  const key = keyOf(code)
  return (await chrome.storage.session.get<Record<string, string | undefined>>(key))[key]
}
