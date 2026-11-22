import type { Page } from "@playwright/test"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"

/** What a screen reader would announce for the focused element: its aria-label, visible text, placeholder or title. */
async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return "(body)"
    const labelled = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? el.labels?.[0]?.textContent : null
    const label = el.getAttribute("aria-label") || labelled
    return (label || el.textContent || el.getAttribute("placeholder") || el.getAttribute("title") || el.tagName).replace(/\s+/g, " ").trim().slice(0, 80)
  })
}

/** Press Tab until the focused element's name matches (a user reaching a control without a mouse). */
async function tabTo(page: Page, name: RegExp | string, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab")
    const n = await focusedName(page)
    if (typeof name === "string" ? n === name : name.test(n)) return
  }
  throw new Error(`Tab never reached "${name}" within ${max} presses`)
}

async function tabStops(page: Page, max = 120): Promise<string[]> {
  const stops: string[] = []
  await page.reload() // a fresh page: sequential focus navigation starts at the top, like a user's first Tab
  await page.waitForSelector('nav[aria-label="Services"]')
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab")
    const n = await focusedName(page)
    if (stops.length > 2 && n === stops[0]) break // the focus ring came back to the start: no trap
    if (n.startsWith("Skip to content") && n.length > 30) break // focus left the page content (the browser's own UI is next)
    stops.push(n)
  }
  return stops
}

test.describe("keyboard-only use", () => {
  test("every control on the S3 screen is reachable by Tab in a sensible order, and focus never gets trapped", async ({ app, stack, id }) => {
    const bucket = `orca-kb-${id}`
    await emulatorClients(stack).s3.send(new CreateBucketCommand({ Bucket: bucket }))
    await nav(app, "S3").click()
    await app.getByRole("button", { name: "Refresh buckets" }).click()
    await expect(app.getByRole("link", { name: bucket })).toBeVisible()
    await expect(app.getByRole("button", { name: "Delete bucket " + bucket })).toBeVisible()

    const stops = await tabStops(app)
    expect(stops.length, "focus came back to the start: no keyboard trap").toBeLessThan(120)
    const at = (re: RegExp | string) => stops.findIndex((s) => (typeof re === "string" ? s === re : re.test(s)))
    const expected: [string, RegExp | string][] = [
      ["skip link", "Skip to content"],
      ["instance switcher", /^127\.0\.0\.1:\d+, switch emulator instance/],
      ["S3 link", /^S3/],
      ["DynamoDB link", /^DynamoDB/],
      ["SQS link", /^SQS/],
      ["Lambda link", /^Lambda/],
      ["Logs link", /^CloudWatch Logs/],
      ["palette button", /^Search ⌘K/],
      ["filter box", "Filter rows"],
      ["bucket link", bucket],
      ["copy button", "Copy queue URL".replace("queue URL", "bucket name")],
      ["delete button", `Delete bucket ${bucket}`],
      ["refresh", "Refresh buckets"],
      ["create button", "Create bucket"],
      ["activity", /^Activity/],
    ]
    let previous = -1
    for (const [what, re] of expected) {
      const i = at(re)
      expect(i, `Tab reaches the ${what}`).toBeGreaterThanOrEqual(0)
      if (["skip link", "instance switcher", "S3 link", "palette button", "filter box", "activity"].includes(what)) {
        expect(i, `the ${what} comes after the previous landmark in reading order`).toBeGreaterThan(previous)
        previous = i
      }
    }
    expect(at("Skip to content")).toBe(0)
  })

  test("every focused control shows a visible focus indicator", async ({ app, stack, id }) => {
    await emulatorClients(stack).s3.send(new CreateBucketCommand({ Bucket: `orca-focus-${id}` }))
    await nav(app, "S3").click()
    await app.getByRole("button", { name: "Refresh buckets" }).click()
    await expect(app.getByRole("link", { name: `orca-focus-${id}` })).toBeVisible()
    await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const missing: string[] = []
    for (let i = 0; i < 40; i++) {
      await app.keyboard.press("Tab")
      const r = await app.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el || el === document.body) return null
        const cs = getComputedStyle(el)
        const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1.5
        const ring = cs.boxShadow !== "none" && cs.boxShadow !== ""
        const border = el.matches(":focus-visible") && el.tagName === "INPUT" // inputs also change their border colour
        return { name: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40), ok: outline || ring || border, outline: `${cs.outlineStyle} ${cs.outlineWidth}`, shadow: cs.boxShadow.slice(0, 40) }
      })
      if (r && !r.ok) missing.push(`${r.name} (outline ${r.outline}, shadow ${r.shadow})`)
    }
    expect(missing, "controls with no visible focus indicator").toEqual([])
  })

  test("create a bucket and delete it (with the typed-name confirm) without touching the mouse", async ({ app, id }) => {
    const bucket = `orca-kb-flow-${id}`
    await app.keyboard.press("g")
    await app.keyboard.press("s")
    await expect(app.getByRole("heading", { name: "S3 buckets" })).toBeVisible()
    await tabTo(app, "Create bucket")
    await app.keyboard.press("Enter")
    await expect(app.getByRole("dialog")).toBeVisible()
    expect(await focusedName(app), "the name field is focused when the dialog opens").toContain("Bucket name")
    await app.keyboard.type(bucket)
    await app.keyboard.press("Enter")
    await expect(app.getByRole("link", { name: bucket })).toBeVisible()
    await expect(app.getByRole("dialog")).toHaveCount(0)

    await tabTo(app, `Delete bucket ${bucket}`)
    await app.keyboard.press("Enter")
    // The dialog first checks that the bucket is empty, then shows the confirmation field with focus already in it.
    await expect(app.getByRole("dialog").getByRole("textbox")).toBeFocused()
    await app.keyboard.type(bucket)
    await tabTo(app, "Delete bucket")
    await app.keyboard.press("Enter")
    await expect(app.getByRole("link", { name: bucket })).toHaveCount(0)
  })

  test("dialogs trap focus while open, close on Escape, and give focus back to what opened them", async ({ app }) => {
    await nav(app, "S3").click()
    await app.getByRole("button", { name: "Create bucket" }).first().focus()
    await app.keyboard.press("Enter")
    const dialog = app.getByRole("dialog")
    await expect(dialog).toBeVisible()
    for (let i = 0; i < 14; i++) {
      await app.keyboard.press("Tab")
      expect(await app.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), `Tab ${i + 1} stays inside the dialog`).toBe(true)
    }
    for (let i = 0; i < 6; i++) {
      await app.keyboard.press("Shift+Tab")
      expect(await app.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), `Shift+Tab ${i + 1} stays inside the dialog`).toBe(true)
    }
    await app.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    // Radix hands focus back one task after the dialog unmounts, so wait for it rather than sampling at once.
    await expect.poll(() => focusedName(app), { message: "focus returns to the button that opened the dialog" }).toBe("Create bucket")
  })

  test("the command palette is fully keyboard driven: arrows choose, Enter runs, Escape returns focus", async ({ app }) => {
    await nav(app, "S3").click()
    await app.getByRole("button", { name: "Refresh buckets" }).focus()
    await app.keyboard.press("ControlOrMeta+K")
    await expect(app.locator("[cmdk-input]")).toBeFocused()
    await app.keyboard.press("ArrowDown")
    await app.keyboard.press("ArrowDown")
    await app.keyboard.press("Enter")
    await expect(app).toHaveURL(/\/sqs/)
    await app.keyboard.press("ControlOrMeta+K")
    await app.keyboard.press("Escape")
    await expect(app.locator("[cmdk-input]")).toHaveCount(0)
    await expect.poll(() => focusedName(app), { message: "focus is not lost to the page body" }).not.toBe("(body)")
  })

  test("tables: `/` focuses the filter, arrows move between rows, Enter opens a row, Escape returns to it", async ({ app, stack, id }) => {
    const bucket = `orca-rows-${id}`
    const { s3 } = emulatorClients(stack)
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    for (const k of ["a.txt", "b.txt", "c.txt"]) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: k, Body: `file ${k}` }))
    await nav(app, "S3").click()
    await app.getByRole("button", { name: "Refresh buckets" }).click()
    await app.getByRole("link", { name: bucket }).click()
    await expect(app.getByText("c.txt", { exact: true })).toBeVisible()

    await app.keyboard.press("/")
    await expect(app.getByRole("textbox", { name: "Filter rows" })).toBeFocused()
    await app.keyboard.type("b.t")
    await expect(app.getByRole("row")).toHaveCount(2)
    await app.keyboard.press("Escape")
    await expect(app.getByRole("textbox", { name: "Filter rows" })).toHaveValue("")
    await expect(app.getByRole("row")).toHaveCount(4)

    const rows = app.getByRole("row")
    await rows.nth(1).focus()
    await app.keyboard.press("ArrowDown")
    await expect(rows.nth(2)).toBeFocused()
    await app.keyboard.press("ArrowUp")
    await expect(rows.nth(1)).toBeFocused()
    await app.keyboard.press("ArrowDown")
    await app.keyboard.press("Enter")
    await expect(app.getByRole("dialog")).toContainText("b.txt")
    await app.keyboard.press("Escape")
    await expect(app.getByRole("dialog")).toHaveCount(0)
    await expect(rows.nth(2)).toBeFocused()
  })

  test("the code editor does not trap the keyboard: Tab leaves it", async ({ app, id }) => {
    const table = `orca_kb_${id}`
    await nav(app, "DynamoDB").click()
    await app.getByRole("button", { name: "Create table" }).first().click()
    const dlg = app.getByRole("dialog")
    await dlg.getByRole("textbox", { name: "Table name" }).fill(table)
    await dlg.getByRole("textbox", { name: "Partition key name" }).fill("id")
    await dlg.getByRole("button", { name: "Create table" }).click()
    await expect(app.getByRole("row", { name: new RegExp(table) })).toContainText("ACTIVE", { timeout: 40_000 })
    await app.getByRole("link", { name: table }).click()
    await app.getByRole("button", { name: "Create item" }).first().click()
    await app.locator(".cm-editor").waitFor()
    await app.locator(".cm-content").click()
    expect(await app.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true)
    await app.keyboard.press("Tab")
    expect(await app.evaluate(() => !!document.activeElement?.closest(".cm-editor")), "Tab moved focus out of the editor").toBe(false)
  })
})

test.describe("navigation announcements", () => {
  test("each screen has its own title, and navigating moves focus to the content", async ({ app }) => {
    await nav(app, "DynamoDB").click()
    await expect(app).toHaveTitle("DynamoDB · Orca")
    await expect(app.locator("main#main")).toBeFocused()
    await app.keyboard.press("g")
    await app.keyboard.press("l")
    await expect(app).toHaveTitle("Lambda · Orca")
    await app.getByRole("button", { name: "Refresh functions" }).focus()
    await app.keyboard.press("g")
    await app.keyboard.press("c")
    await expect(app).toHaveTitle("CloudWatch Logs · Orca")
    await expect(app.locator("main#main")).toBeFocused()
  })

  test("typing in a filter (a search-param change) does not steal focus", async ({ app }) => {
    await nav(app, "S3").click()
    await app.keyboard.press("/")
    await app.keyboard.type("abc")
    await expect(app.getByRole("textbox", { name: "Filter rows" })).toBeFocused()
    await expect(app.getByRole("textbox", { name: "Filter rows" })).toHaveValue("abc")
  })
})

test.describe("user preferences", () => {
  test("prefers-reduced-motion removes animations and transitions", async ({ app }) => {
    await app.emulateMedia({ reducedMotion: "reduce" })
    await nav(app, "S3").click()
    const d = await app.evaluate(() => {
      const b = document.querySelector("button")!
      return { transition: parseFloat(getComputedStyle(b).transitionDuration), animation: parseFloat(getComputedStyle(b).animationDuration) }
    })
    expect(d.transition).toBeLessThan(0.001)
    expect(d.animation).toBeLessThan(0.001)
  })

  test("at 200% zoom (a 640 px wide window) no screen scrolls sideways", async ({ app }) => {
    await app.setViewportSize({ width: 640, height: 450 })
    for (const [name, heading] of [["S3", "S3 buckets"], ["DynamoDB", "DynamoDB tables"], ["SQS", "SQS queues"], ["Lambda", "Lambda functions"], ["CloudWatch Logs", "CloudWatch log groups"]] as const) {
      await nav(app, name).click()
      await expect(app.getByRole("heading", { name: heading })).toBeVisible()
      const overflow = await app.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, `${name} page overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(1)
    }
  })
})
