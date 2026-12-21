import type { Page } from '@playwright/test'

/** The text spacing that WCAG 1.4.12 asks content to tolerate. */
const textSpacing =
  '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }'

/**
 * Applies the text spacing as a same-origin stylesheet. The packaged app's Content Security
 * Policy blocks inline styles, so an injected <style> works only against the dev server.
 */
export async function spaceText(page: Page) {
  await page.route('**/text-spacing.test.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: textSpacing }),
  )
  await page.addStyleTag({ url: '/text-spacing.test.css' })
}
