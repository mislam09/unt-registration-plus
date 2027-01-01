// Draws extension/icons from the mark in frontend/public/mark.svg. Run it with `npm run icons` after
// changing the mark or the accent color. It needs Playwright's Chromium.
import { chromium } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'

const [, brand] = /--brand: (#[0-9a-f]{6});/.exec(await readFile('shared/colors.css', 'utf8'))
const mark = await readFile('frontend/public/mark.svg', 'utf8')
const [, shade] = /--brand-dark: (#[0-9a-f]{6});/.exec(await readFile('shared/colors.css', 'utf8'))
// The tower's details blur below 48 px. These have fewer of them, on whole pixels.
const small = (size, tower, clock) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${size / 4.5}" fill="${brand}"/>
    <path d="${tower}" fill="white"/>${clock}
  </svg>`

const icons = [
  {
    size: 16,
    art: small(
      16,
      'M7 1h2v1.5c2 .3 3 1.5 3 3.5H4c0-2 1-3.200 3-3.5ZM3 7h10v1H3ZM4 9h8v7H4Z',
      `<circle cx="8" cy="12.5" r="2.5" fill="${shade}"/>`,
    ),
  },
  {
    size: 32,
    art: small(
      32,
      'M15 2h2v3c4 .5 6 2.5 6 6H9c0-3.5 2-5.5 6-6ZM7 13h18v2H7ZM9 17h14v11h3v4H6v-4h3Z',
      `<circle cx="16" cy="23" r="5" fill="${shade}"/>
       <path d="M16 20v3l2 1.5" fill="none" stroke="white" stroke-width="1.6" stroke-linecap="square"/>`,
    ),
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
