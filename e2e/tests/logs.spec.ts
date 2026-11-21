import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"

test("Logs: groups, streams, time range, filter patterns, event details, and follow mode picking up live events", async ({ app, stack, id }) => {
  const group = `/orca/e2e/${id}`
  const { logs } = emulatorClients(stack)
  const now = Date.now()
  const min = 60_000
  const put = (stream: string, events: { t: number; m: string }[]) =>
    logs.send(new PutLogEventsCommand({ logGroupName: group, logStreamName: stream, logEvents: events.map((e) => ({ timestamp: e.t, message: e.m })) }))
  await logs.send(new CreateLogGroupCommand({ logGroupName: group }))
  for (const s of ["web-1", "worker-1"]) await logs.send(new CreateLogStreamCommand({ logGroupName: group, logStreamName: s }))
  await put("web-1", [
    { t: now - 4 * min, m: "INFO started" },
    { t: now - 3 * min, m: "ERROR db timeout" },
    { t: now - 1.5 * min, m: '{"level":"info","msg":"request ok","ms":12}' },
    { t: now - 1 * min, m: "ERROR disk full" },
  ])
  await put("worker-1", [{ t: now - 2 * min, m: "WARN slow query" }])

  await nav(app, "CloudWatch Logs").click()
  await app.getByRole("button", { name: "Refresh log groups" }).click()
  await app.getByRole("link", { name: group }).click()
  await expect(app).toHaveURL(new RegExp(encodeURIComponent(group).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  const rows = app.getByRole("table", { name: /Events in/ }).getByRole("row")
  await expect(rows).toHaveCount(6) // header + 5, oldest first
  await expect(rows.nth(1)).toContainText("INFO started")
  await expect(rows.nth(5)).toContainText("ERROR disk full")

  // filter patterns run on the emulator
  const pattern = app.getByRole("textbox", { name: "Filter pattern" })
  await pattern.fill("ERROR")
  await app.getByRole("button", { name: "Search", exact: true }).click()
  await expect(rows).toHaveCount(3)
  await pattern.fill('?WARN "request ok"')
  await app.getByRole("button", { name: "Search", exact: true }).click()
  await expect(rows).toHaveCount(3)
  await pattern.fill("")
  await app.getByRole("button", { name: "Search", exact: true }).click()
  await expect(rows).toHaveCount(6)

  // one stream, and a time range
  await app.getByRole("combobox", { name: "Log stream" }).selectOption("worker-1")
  await expect(rows).toHaveCount(2)
  await expect(app.getByRole("columnheader", { name: "Stream" })).toHaveCount(0)
  await app.getByRole("combobox", { name: "Log stream" }).selectOption("")
  await app.getByRole("combobox", { name: "Time range" }).selectOption("all")
  await expect(rows).toHaveCount(6)

  // event details
  await app.getByText(/"msg":"request ok"/).click()
  await expect(app.getByLabel("Log message")).toContainText('"msg": "request ok"')
  await expect(app.getByRole("dialog")).toContainText("Ingestion time")
  await app.keyboard.press("Escape")

  // follow: events written while watching appear by themselves, without duplicates
  await app.getByRole("button", { name: "Follow" }).click()
  await expect(app.getByText(/Following, updated/)).toBeVisible()
  await put("web-1", [{ t: Date.now(), m: "INFO written while following" }])
  await expect(app.getByText("INFO written while following")).toBeVisible({ timeout: 15_000 })
  await put("web-1", [{ t: Date.now(), m: "ERROR second live event" }])
  await expect(app.getByText("ERROR second live event")).toBeVisible({ timeout: 15_000 })
  await expect(rows).toHaveCount(8)
  await app.getByRole("button", { name: "Following" }).click()
  await put("web-1", [{ t: Date.now(), m: "INFO after stop" }])
  await app.waitForTimeout(4500)
  await expect(app.getByText("INFO after stop")).toHaveCount(0)
})
