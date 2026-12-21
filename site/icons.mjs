// Writes the website's icons to site/public. Run `node site/icons.mjs` after `npm run icons`, whose
// PNGs the favicon holds. It needs Playwright's Chromium.
import { chromium } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'

const sizes = [16, 32, 48]
const images = await Promise.all(sizes.map((size) => readFile(`extension/icons/${size}.png`)))
// An ICO file is a directory of images, here PNGs, followed by the images themselves.
const directory = Buffer.alloc(6 + 16 * images.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(images.length, 4)
let offset = directory.length
images.forEach((image, i) => {
  const entry = 6 + 16 * i
  directory.writeUInt8(sizes[i], entry)
  directory.writeUInt8(sizes[i], entry + 1)
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(image.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += image.length
})
await writeFile('site/public/favicon.ico', Buffer.concat([directory, ...images]))

// iOS rounds the corners itself, so this one fills its square.
const mark = (await readFile('frontend/public/mark.svg', 'utf8')).replace(' rx="9"', '')
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 180, height: 180 } })
await page.setContent(`<style>body{margin:0}svg{display:block;width:180px}</style>${mark}`)
await page.screenshot({ path: 'site/public/apple-touch-icon.png' })
await browser.close()
