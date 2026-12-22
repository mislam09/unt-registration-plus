import { test, expect } from '@playwright/test'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { planMadeUpTerm } from './made-up-term'

// The development server sends no policy and injects styles inline, so this serves the
// production bundle from `npm run build` under the policy that the API sends with every response.
const bundle = resolve('dist/web')
const sources = ['frontend/index.html', 'frontend/public', 'frontend/src', 'shared']
const isFile = (path: string) =>
  stat(path).then(
    (s) => s.isFile(),
    () => false,
  )

/** The most recently modified file the bundle is built from, leaving out unit tests. */
async function newestSource() {
  let newest = { path: '', modified: 0 }
  for (const source of sources) {
    const paths = (await stat(source)).isDirectory()
      ? (await readdir(source, { recursive: true })).map((path) => join(source, path))
      : [source]
    for (const path of paths) {
      const s = await stat(path)
      if (s.isFile() && !/\.test\.tsx?$/.test(path) && s.mtimeMs > newest.modified)
        newest = { path, modified: s.mtimeMs }
    }
  }
  return newest
}

test('the production bundle runs without content security policy violations', async ({
  page,
  request,
}) => {
  expect(await isFile(join(bundle, 'index.html')), 'run npm run build first').toBe(true)
  const built = (await stat(join(bundle, 'index.html'))).mtimeMs
  const source = await newestSource()
  expect(
    source.modified,
    `${source.path} changed after dist/web was built; run npm run build`,
  ).toBeLessThanOrEqual(built)
  const policy = (await request.get('/api/v1/health')).headers()['content-security-policy']
  expect(policy).toContain("default-src 'self'")
  await page.route(
    (url) => !url.pathname.startsWith('/api/'),
    async (route) => {
      const { pathname } = new URL(route.request().url())
      const path = join(bundle, pathname === '/planner' ? 'index.html' : pathname)
      if (!(await isFile(path))) return route.fulfill({ status: 404 })
      return route.fulfill({ path, headers: { 'Content-Security-Policy': policy } })
    },
  )
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { violations: string[] }).violations = [])
    document.addEventListener('securitypolicyviolation', (e) =>
      seen.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`),
    )
  })
  const violations = () =>
    page.evaluate(() => (window as unknown as { violations: string[] }).violations)

  await planMadeUpTerm(page.context())
  await page.goto('/planner')
  await expect(page.getByRole('heading', { name: 'Example schedule' })).toBeVisible()
  await expect(page.locator('.event').first()).toBeVisible()
  expect(await violations()).toEqual([])
  // An inline style element shows that the policy is enforced and that violations are recorded.
  const applied = await page.evaluate(() => {
    const style = document.createElement('style')
    style.textContent = 'body { outline: 3px solid red }'
    document.head.append(style)
    return getComputedStyle(document.body).outlineStyle !== 'none'
  })
  expect(applied).toBe(false)
  await expect.poll(violations).toEqual([expect.stringMatching(/^style-src/)])
  await page.evaluate(() => ((window as unknown as { violations: string[] }).violations.length = 0))

  await page.getByLabel('Find courses').fill('CSCE')
  await page.getByRole('button', { name: /^CSCE 1030 Computer Science I / }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Pin section 001' }).click()
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByText(/ students · |No grade history/)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(page.locator('.agenda-row').first()).toBeVisible()
  for (const name of ['Compare schedules', 'Preferences']) {
    await page.getByRole('button', { name }).click()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'Registration list' }).click()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download calendar' }).click()
  expect((await download).suggestedFilename()).toMatch(/^UNT .+ schedule\.ics$/)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(page.getByLabel('Subject')).toBeVisible()
  expect(await violations()).toEqual([])
})
