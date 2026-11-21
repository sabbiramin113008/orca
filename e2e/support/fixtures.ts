import { test as base, expect, type Page } from "@playwright/test"
import { Stack, type OrcaInstance } from "./stack"

interface Worker {
  stack: Stack
  /** Orca in normal mode, pointed at the emulator. */
  orca: OrcaInstance
  /** Orca started with --read-only, pointed at the same emulator. */
  readOnlyOrca: OrcaInstance
}

interface Fixtures {
  /** Same as `app`, but against an Orca started with --read-only. */
  readOnlyApp: Page
  /** Opens Orca through its launch URL, so the session cookie is set like for a real user. */
  app: Page
  /** A fresh id so tests can create resources without clashing. */
  id: string
}

/**
 * Every test gets a page that fails the test if the app logs a CSP violation or throws an uncaught error
 * (the strict CSP of PROJECT.md §7.5 must hold on every screen).
 */
export const test = base.extend<Fixtures, Worker>({
  stack: [
    async ({}, use) => {
      const stack = await Stack.start()
      await use(stack)
      await stack.dispose()
    },
    { scope: "worker", timeout: 120_000 },
  ],
  orca: [async ({ stack }, use) => void (await use(await stack.orca())), { scope: "worker" }],
  readOnlyOrca: [async ({ stack }, use) => void (await use(await stack.orca({ readOnly: true }))), { scope: "worker" }],

  app: async ({ page, orca }, use) => void (await guarded(page, orca.url, use)),
  readOnlyApp: async ({ page, readOnlyOrca }, use) => void (await guarded(page, readOnlyOrca.url, use)),

  id: async ({}, use) => void (await use(Date.now().toString(36) + Math.random().toString(36).slice(2, 5))),
})

async function guarded(page: Page, url: string, use: (p: Page) => Promise<void>): Promise<void> {
  const csp: string[] = []
  const errors: string[] = []
  await page.exposeFunction("__cspReport", (x: string) => csp.push(x))
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __cspReport: (s: string) => void }).__cspReport(`${e.violatedDirective} ${e.blockedURI}`)),
  )
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto(url)
  await page.waitForSelector('nav[aria-label="Services"]')
  await use(page)
  expect(csp, "CSP violations").toEqual([])
  expect(errors, "uncaught page errors").toEqual([])
}

export { expect }

/** Type into the (CodeMirror) JSON editor that is currently on screen, replacing its content. */
export async function typeJson(page: Page, value: unknown, nth = -1): Promise<void> {
  const ed = page.locator(".cm-content").nth(nth)
  await ed.click()
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.insertText(typeof value === "string" ? value : JSON.stringify(value))
}

/** A link in the sidebar's service list (the breadcrumb can have a link with the same name). */
export const nav = (page: Page, name: string) => page.getByRole("navigation", { name: "Services" }).getByRole("link", { name })
