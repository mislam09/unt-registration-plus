import { chromium, expect } from '@playwright/test'
import { extensionArgs } from './launch'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BrowserContext, CDPSession, Page } from '@playwright/test'
import { noticeKey, noticeVersion } from '../shared/consent'
import type { Capture } from '../shared/public'

/** What the browser tests of the extension share. */
export const directory = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/'
export const detail = directory + 'SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
export const search = directory + 'SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'

export const workerOf = async (context: BrowserContext) =>
  context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))

/** Records the agreement to the data notice as the extension's own pages do. */
export async function agree(context: BrowserContext) {
  await (
    await workerOf(context)
  ).evaluate((entry) => chrome.storage.local.set(entry), { [noticeKey]: { version: noticeVersion } })
}

/** Starts a fresh profile with the extension, by default after the student agreed to its notice. */
export async function launch(options: { locale?: string; timezoneId?: string } = {}, agreed = true) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    ...options,
    args: extensionArgs(resolve('dist/extension')),
  })
  if (agreed) await agree(context)
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  return { context, page }
}

/** Answers an address of myUNT with this page and opens it. */
export async function serve(target: Page, url: string, body: string) {
  await target.unroute(url)
  await target.route(url, (route) => route.fulfill({ contentType: 'text/html', body }))
  await target.goto(url)
}

/** Opens a page made of one of the extension's fixtures, with a change to it if there is one. */
export async function fixture(target: Page, url: string, file: string, edit = (body: string) => body) {
  const body = edit(await readFile('extension/fixtures/' + file + '.html', 'utf8'))
  await serve(target, url, `<!doctype html><html lang="en"><body><main>${body}</main></body></html>`)
}

/** Everything the extension stores but the student's answer to the data notice. */
export async function stored(context: BrowserContext): Promise<Record<string, Capture>> {
  const all = await (await workerOf(context)).evaluate(() => chrome.storage.local.get(null))
  const { [noticeKey]: _, ...entries } = all as Record<string, Capture>
  return entries
}

/** The note of the panel while a course's credits are neither on the page nor saved. */
export const askForCredits = 'Open Course Information above to save the credits too.'

/** The note of the panel while nothing of a course is saved. */
export const howToSave = 'In the list below, select Save beside each option you want.'

/** Saves all options on the page and waits until this many are stored. */
export async function saveAll(target: Page, count: number, key: string) {
  await injected(target).click('Save all')
  await expect.poll(async () => (await stored(target.context()))[key]?.course.options.length).toBe(count)
}

type DomNode = {
  nodeName: string
  backendNodeId: number
  shadowRootType?: string
  children?: DomNode[]
  shadowRoots?: DomNode[]
}
type Control = {
  name: string
  description: string
  focused: boolean
  expanded?: boolean
  pressed?: boolean
  disabled?: boolean
  node: number
}
/** A text with its spaces and line breaks as single spaces. */
export const words = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Everything that the extension adds to a page sits in closed shadow roots, whose hosts are named `unt-planner-` and a random
 * suffix that changes with every host. Locators cannot enter them. The DevTools protocol can: roles,
 * names, descriptions and states come from the browser's accessibility tree, and clicks are real
 * input events. Names match whole, so a spoken glyph would not match.
 */
export function injected(target: Page) {
  let session: Promise<CDPSession> | undefined
  const cdp = () => (session ??= target.context().newCDPSession(target))
  async function scan() {
    const { root } = await (await cdp()).send('DOM.getDocument', { depth: -1, pierce: true })
    const panels: { root: DomNode; nodes: Set<number> }[] = []
    const below = (node: DomNode) => [...(node.children ?? []), ...(node.shadowRoots ?? [])]
    const collect = (node: DomNode, nodes: Set<number>) => {
      nodes.add(node.backendNodeId)
      for (const child of below(node)) collect(child, nodes)
    }
    const walk = (node: DomNode) => {
      if (node.nodeName.startsWith('UNT-PLANNER-'))
        for (const shadow of node.shadowRoots ?? []) {
          const nodes = new Set<number>()
          collect(shadow, nodes)
          panels.push({ root: shadow, nodes })
        }
      for (const child of below(node)) walk(child)
    }
    walk(root)
    return { document: root.backendNodeId, panels }
  }
  // An accessibility query from a shadow root finds nothing, so query the document for panel nodes.
  async function roles(role: string): Promise<Control[]> {
    const { document, panels } = await scan()
    const inside = (id?: number) => id !== undefined && panels.some((p) => p.nodes.has(id))
    const query = { backendNodeId: document, role }
    const { nodes } = await (await cdp()).send('Accessibility.queryAXTree', query)
    return nodes
      .filter((n) => !n.ignored && inside(n.backendDOMNodeId))
      .map((n) => {
        const state = (name: string) => n.properties?.find((p) => p.name === name)?.value.value
        return {
          name: words(n.name?.value),
          description: words(n.description?.value),
          focused: state('focused') === true,
          expanded: state('expanded'),
          pressed: state('pressed') === undefined ? undefined : state('pressed') === 'true',
          disabled: state('disabled') === true,
          node: n.backendDOMNodeId!,
        }
      })
  }
  const buttons = async (name: string | RegExp) =>
    (await roles('button')).filter((b) =>
      typeof name === 'string' ? b.name === name : name.test(b.name),
    )
  // Runs in the page's main world on each panel root, as a page script holding the root could.
  async function each<T>(declaration: string, argument?: string) {
    const results: T[] = []
    for (const { root } of (await scan()).panels) {
      const { object } = await (
        await cdp()
      ).send('DOM.resolveNode', { backendNodeId: root.backendNodeId })
      const { result } = await (
        await cdp()
      ).send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: declaration,
        arguments: [{ value: argument }],
        returnByValue: true,
      })
      results.push(...(result.value as T[]))
    }
    return results
  }
  /** Text the accessibility tree exposes in each panel, CSS generated content included. */
  async function spoken() {
    const texts: string[] = []
    for (const { root } of (await scan()).panels)
      for (const child of root.children ?? [])
        if (child.nodeName === 'DIV') {
          const query = { backendNodeId: child.backendNodeId, role: 'StaticText' }
          const { nodes } = await (await cdp()).send('Accessibility.queryAXTree', query)
          texts.push(...nodes.filter((n) => !n.ignored).map((n) => words(n.name?.value)))
        }
    return texts.filter(Boolean)
  }
  const read = (selector: string) =>
    each<{ text: string; visible: boolean }>(
      'function (s) { return [...this.querySelectorAll(s)].map((e) => ({ text: e.innerText, visible: e.checkVisibility() })) }',
      selector,
    )
  return {
    roles,
    buttons,
    count: async (name: string | RegExp) => (await buttons(name)).length,
    /** The only button with this name, or undefined while there is not exactly one. */
    state: async (name: string | RegExp) => {
      const found = await buttons(name)
      return found.length === 1 ? found[0] : undefined
    },
    async click(name: string | RegExp, options: { timeout?: number; clickCount?: number } = {}) {
      await expect.poll(async () => (await buttons(name)).length, options).toBe(1)
      const [{ node }] = await buttons(name)
      const devtools = await cdp()
      await devtools.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
      const { quads } = await devtools.send('DOM.getContentQuads', { backendNodeId: node })
      const [x1, y1, , , x3, y3] = quads[0]
      const { clickCount } = options
      await target.mouse.click((x1 + x3) / 2, (y1 + y3) / 2, { clickCount })
    },
    /** Runs a function on each closed root as `this` and returns all that it gives. */
    each,
    /** Text and visibility of each element that matches the selector in any panel. */
    read,
    spoken,
    /** Each link in any panel with the attributes that decide where and how it opens. */
    links: () =>
      each<{ text: string; href: string | null; rel: string; target: string }>(
        'function () { return [...this.querySelectorAll("a")].map((a) => ({ text: a.innerText, href: a.getAttribute("href"), rel: a.rel, target: a.target })) }',
      ),
    status: async () =>
      (await read('[role=status]'))
        .map((s) => s.text)
        .filter(Boolean)
        .join('\n'),
    modes: async () => (await scan()).panels.map((p) => p.root.shadowRootType),
    /** Calls click() on every panel button, which the browser marks as a synthetic click. */
    scriptClicks: () =>
      each('function () { for (const b of this.querySelectorAll("button")) b.click(); return [] }'),
  }
}
