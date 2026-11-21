import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, nav, test } from "../support/fixtures"

test.describe("shell", () => {
  test("the launch URL becomes a session: cookie is HttpOnly and SameSite=Strict, token leaves the URL, an instance is selected", async ({ app, context }) => {
    expect(app.url()).not.toContain("token=")
    await expect.poll(() => app.url()).toMatch(/instance=\d+/)
    const cookie = (await context.cookies()).find((c) => c.name === "orca_session")
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/" })
    expect(await app.evaluate(() => document.cookie), "page scripts cannot read the session cookie").toBe("")
    await expect(app.getByRole("contentinfo", { name: "Status" })).toContainText("running")
    await expect(app.getByRole("contentinfo", { name: "Status" })).toContainText("000000000000")
  })

  test("the sidebar, the g-shortcuts and the command palette navigate, keeping the selected instance in the URL", async ({ app }) => {
    await app.keyboard.press("g")
    await app.keyboard.press("d")
    await expect(app).toHaveURL(/\/dynamodb\?.*instance=\d+/)
    await app.keyboard.press("g")
    await app.keyboard.press("q")
    await expect(app).toHaveURL(/\/sqs/)
    await nav(app, "S3").click()
    await expect(app).toHaveURL(/\/s3/)

    await app.keyboard.press("ControlOrMeta+K")
    await expect(app.locator("[cmdk-input]")).toBeVisible()
    await app.keyboard.type("Lambda")
    await app.keyboard.press("Enter")
    await expect(app).toHaveURL(/\/lambda/)
    await expect(app).toHaveURL(/instance=\d+/)
  })

  test("Escape closes the palette; ? shows the shortcut list", async ({ app }) => {
    await app.keyboard.press("ControlOrMeta+K")
    await expect(app.locator("[cmdk-input]")).toBeVisible()
    await app.keyboard.press("Escape")
    await expect(app.locator("[cmdk-input]")).toHaveCount(0)
    await app.keyboard.press("?")
    await expect(app.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible()
    await expect(app.getByRole("dialog")).toContainText("g s")
    await app.keyboard.press("Escape")
  })

  test("dark theme applies, survives a reload, and follows the OS again when set to system", async ({ app }) => {
    await app.keyboard.press("ControlOrMeta+K")
    await app.keyboard.type("dark")
    await app.keyboard.press("Enter")
    await expect(app.locator("html")).toHaveClass(/dark/)
    await app.reload()
    await expect(app.locator("html")).toHaveClass(/dark/)
    await app.keyboard.press("ControlOrMeta+K")
    await app.keyboard.type("follow system")
    await app.keyboard.press("Enter")
    await expect(app.locator("html")).not.toHaveClass(/dark/)
  })

  test("a saved dark theme is applied before the app loads, so there is no flash of the light theme", async ({ page, orca }) => {
    await page.goto(orca.url)
    await page.evaluate(() => localStorage.setItem("orca-theme", "dark"))
    // Hold the app bundle back: whatever is on screen now is what a user sees while it loads.
    await page.route("**/assets/index-*.js", async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      await route.continue()
    })
    await page.goto(orca.origin + "/s3", { waitUntil: "commit" })
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")), { timeout: 1200 }).toBe(true)
    await expect(page.locator('nav[aria-label="Services"]')).toHaveCount(0) // the app has not mounted yet
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(255, 255, 255)")
  })

  test("the activity drawer opens from the status bar and lists what Orca sent", async ({ app }) => {
    await app.getByRole("button", { name: /Activity/ }).click()
    const drawer = app.locator("section[aria-label=Activity]")
    await expect(drawer).toBeVisible()
    await app.getByRole("button", { name: "Refresh buckets" }).click()
    await expect(drawer).toContainText("ListBuckets")
    await app.getByRole("button", { name: "Close activity" }).click()
    await expect(drawer).toHaveCount(0)
  })

  test("the first Tab stop is the skip link, and it jumps to the main content", async ({ app }) => {
    await app.keyboard.press("Tab")
    await expect(app.getByRole("link", { name: "Skip to content" })).toBeFocused()
    await app.keyboard.press("Enter")
    await expect(app.locator("main#main")).toBeFocused()
  })
})

test.describe("without an emulator", () => {
  test("Orca explains how to start one, with the exact commands", async ({ page, stack }) => {
    const empty = mkdtempSync(path.join(os.tmpdir(), "orca-e2e-empty-"))
    const orca = await stack.orca({ dir: empty })
    await page.goto(orca.url)
    await expect(page.getByRole("heading", { name: "No AWS Emulator found" })).toBeVisible()
    const body = page.getByTestId("no-instance")
    await expect(body).toContainText("aws-emulator -t off")
    await expect(body).toContainText("docker build -t aws-emulator .")
    await expect(body).toContainText(empty)
    await expect(page.getByRole("contentinfo", { name: "Status" })).toContainText("No instance")
  })
})
