import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import page from '../frontend/index.html?raw'
import mark from '../frontend/public/mark.svg?raw'

// Vitest empties imported stylesheets, so the file is read directly.
const colors = readFileSync(new URL('./colors.css', import.meta.url), 'utf8')
const values = Object.fromEntries(
  [...colors.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex]),
)

/** WCAG relative luminance of a color such as "#00853e". */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

const white = '#ffffff'

it('keeps text at least 4.5:1 against every surface it is set on', () => {
  expect(contrast(white, '#000000')).toBeCloseTo(21)
  const { text, muted, soft, hover } = values
  for (const fill of [values.brand, values['brand-dark']])
    expect(contrast(white, fill), 'white on ' + fill).toBeGreaterThanOrEqual(4.5)
  for (const ink of [values['brand-text'], values['brand-dark'], text, muted])
    for (const surface of [white, soft, hover, values['brand-tint']])
      expect(contrast(ink, surface), ink + ' on ' + surface).toBeGreaterThanOrEqual(4.5)
})

it('keeps the letters in a grade bar at least 4.5:1 against its parts', () => {
  for (const grade of ['a', 'f'])
    expect(contrast(white, values['grade-' + grade])).toBeGreaterThanOrEqual(4.5)
  for (const grade of ['b', 'c', 'd'])
    expect(contrast(values.text, values['grade-' + grade])).toBeGreaterThanOrEqual(4.5)
})

it('keeps field borders at least 3:1 against panels and the page', () => {
  for (const surface of [white, values.soft])
    expect(contrast(values.field, surface)).toBeGreaterThanOrEqual(3)
})

it('keeps the lines and borders of the accent at least 3:1 against panels and the page', () => {
  for (const surface of [white, values.soft, values['brand-tint']])
    expect(contrast(values.brand, surface)).toBeGreaterThanOrEqual(3)
})

it('uses the accent where a stylesheet variable cannot reach', () => {
  expect(page).toContain(`<meta name="theme-color" content="${values.brand}" />`)
  expect(mark).toContain(`fill="${values.brand}"`)
})
