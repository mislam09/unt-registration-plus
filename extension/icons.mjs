// Draws extension/icons from the mark in frontend/public/mark.svg. Run it with `npm run icons` after
// changing the mark or the accent color. It needs Playwright's Chromium.
import { chromium } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'

const [, brand] = /--brand: (#[0-9a-f]{6});/.exec(await readFile('shared/colors.css', 'utf8'))
const mark = await readFile('frontend/public/mark.svg', 'utf8')
// The mark's lines of text blur below 48 px. These draw the book alone, on whole pixels.
const small = (size, book) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${size / 4}" fill="${brand}"/>
    <path d="${book}" fill="none" stroke="white" stroke-width="${size / 16}" stroke-linejoin="round"/>
  </svg>`

const icons = [
  {
    size: 16,
    art: small(
      16,
      'M2.5 4.5H6A1.5 1.5 0 0 1 7.5 6v6.5a1 1 0 0 0-1-1h-4Z' +
        'M13.5 4.5H10A1.5 1.5 0 0 0 8.5 6v6.5a1 1 0 0 1 1-1h4Z',
    ),
  },
  {
    size: 32,
    art: small(32, 'M5 9h7a4 4 0 0 1 4 3 4 4 0 0 1 4-3h7v14h-7a4 4 0 0 0-4 3 4 4 0 0 0-4-3H5ZM16 12v14'),
  },
  { size: 48, art: mark },
  // The Chrome Web Store asks for 96 px artwork inside 16 px of transparent padding.
  { size: 128, art: mark, padding: 16 },
]

const browser = await chromium.launch()
for (const { size, art, padding = 0 } of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(
    `<style>body{margin:${padding}px}svg{display:block;width:${size - 2 * padding}px}</style>${art}`,
  )
  await writeFile(`extension/icons/${size}.png`, await page.screenshot({ omitBackground: true }))
  await page.close()
}
await browser.close()
