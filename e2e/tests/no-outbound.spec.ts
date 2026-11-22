import { execFileSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { CreateQueueCommand } from "@aws-sdk/client-sqs"
import { emulatorClients } from "../support/seed"
import { NET_GUARD, readNetLog } from "../support/stack"
import { expect, nav, test, typeJson } from "../support/fixtures"
import { zip } from "../support/zip"

// PROJECT.md §7.6: "Zero outbound network except to emulator instances on loopback. No telemetry, no update
// checks, no CDN fonts, no analytics." These tests watch it from three sides while the console is really used.

test.describe("the network guard itself (a guard that can't fail proves nothing)", () => {
  test("it records and refuses connections, lookups and datagrams that leave loopback, and allows loopback", async () => {
    const log = path.join(mkdtempSync(path.join(os.tmpdir(), "orca-guard-")), "control.jsonl")
    const script = `
      const net = require("net"), https = require("https"), dns = require("dns"), dgram = require("dgram"), cp = require("child_process");
      net.connect({ host: "203.0.113.7", port: 443 }).on("error", () => {});
      https.get("https://example.com/").on("error", () => {});
      dns.lookup("example.net", () => {});
      fetch("https://example.org/").catch(() => {});
      dgram.createSocket("udp4").send(Buffer.from("x"), 53, "8.8.8.8", () => {});
      cp.spawnSync("echo", ["hi"]);
      net.connect({ host: "127.0.0.1", port: 1 }).on("error", () => {});
      setTimeout(() => {}, 400);`
    execFileSync("node", ["--require", NET_GUARD, "-e", script], { env: { ...process.env, ORCA_NET_LOG: log }, stdio: "ignore" })
    const events = readNetLog(log)
    const violations = events.filter((e) => e.kind === "violation").map((e) => `${e.what}:${e.host ?? e.name ?? e.address}`)
    for (const expected of ["connect:203.0.113.7", "example.com", "example.net", "example.org", "udp:8.8.8.8"]) {
      expect(violations.some((v) => v.includes(expected)), `refused ${expected}\n${violations.join("\n")}`).toBe(true)
    }
    expect(events.some((e) => e.kind === "spawn" && e.cmd === "echo")).toBe(true)
    expect(events.some((e) => e.kind === "connect" && e.host === "127.0.0.1")).toBe(true)
    expect(violations.some((v) => v.includes("127.0.0.1"))).toBe(false)
  })

  test("the browser-side recorder catches an external request", async ({ page, orca }) => {
    const external: string[] = []
    await page.context().route(/.*/, async (route) => {
      const u = new URL(route.request().url())
      if (u.origin === orca.origin) return route.continue()
      external.push(u.host)
      await route.abort()
    })
    await page.goto("https://example.invalid/").catch(() => {})
    expect(external).toContain("example.invalid")
  })
})

test("a full tour of every service sends nothing anywhere except the emulator on loopback (server side and browser side)", async ({ page, stack, id }) => {
  test.setTimeout(240_000)
  const orca = await stack.orca({ guard: true })
  const c = emulatorClients(stack)

  // ---- seed data the console should display
  const bucket = `orca-net-${id}`
  await c.s3.send(new CreateBucketCommand({ Bucket: bucket }))
  await c.s3.send(new PutObjectCommand({ Bucket: bucket, Key: "readme.txt", Body: "read me", ContentType: "text/plain" }))
  const queue = `orca-net-${id}`
  await c.sqs.send(new CreateQueueCommand({ QueueName: queue }))
  const fn = `orca-net-${id}`
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: fn, Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/r", Handler: "index.handler", Code: { ZipFile: zip({ "index.py": 'def handler(e, c):\n    print("hi")\n    return {"ok": True}\n' }) } }))
  const group = `/orca/net/${id}`
  await c.logs.send(new CreateLogGroupCommand({ logGroupName: group }))
  await c.logs.send(new CreateLogStreamCommand({ logGroupName: group, logStreamName: "s" }))
  await c.logs.send(new PutLogEventsCommand({ logGroupName: group, logStreamName: "s", logEvents: [{ timestamp: Date.now(), message: "a log line" }] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fn }))).State === "Active") break
    await new Promise((r) => setTimeout(r, 400))
  }

  // ---- watch the browser: record every request, refuse any that leaves this origin
  const all: string[] = []
  const external: string[] = []
  const sockets: string[] = []
  page.on("websocket", (ws) => sockets.push(ws.url()))
  await page.context().route(/.*/, async (route) => {
    const u = new URL(route.request().url())
    all.push(u.href)
    if (u.origin === orca.origin) return route.continue()
    external.push(u.href)
    await route.abort()
  })

  // ---- the tour
  await page.goto(orca.url)
  await page.waitForSelector('nav[aria-label="Services"]')

  await nav(page, "S3").click()
  await page.getByRole("button", { name: "Refresh buckets" }).click()
  await page.getByRole("link", { name: bucket }).click()
  await page.getByTestId("page-file-input").setInputFiles({ name: "up.txt", mimeType: "text/plain", buffer: Buffer.from("uploaded") })
  await page.getByRole("dialog").getByRole("button", { name: "Upload 1 file" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click()
  await page.getByText("readme.txt", { exact: true }).click()
  await expect(page.getByLabel("Text preview")).toContainText("read me")
  await page.keyboard.press("Escape")

  await nav(page, "DynamoDB").click()
  await page.getByRole("button", { name: "Create table" }).first().click()
  await page.getByRole("dialog").getByRole("textbox", { name: "Table name" }).fill(`orca_net_${id}`)
  await page.getByRole("dialog").getByRole("textbox", { name: "Partition key name" }).fill("id")
  await page.getByRole("dialog").getByRole("button", { name: "Create table" }).click()
  await expect(page.getByRole("row", { name: new RegExp(`orca_net_${id}`) })).toContainText("ACTIVE", { timeout: 40_000 })
  await page.getByRole("link", { name: `orca_net_${id}` }).click()
  await page.getByRole("button", { name: "Create item" }).first().click()
  await page.locator(".cm-editor").waitFor() // loads the lazy code-editor chunk
  await typeJson(page, { id: "item-1", note: "hello" })
  await page.getByRole("dialog").getByRole("button", { name: "Create item" }).click()
  await expect(page.getByText("item-1", { exact: true })).toBeVisible()

  await nav(page, "SQS").click()
  await page.getByRole("button", { name: "Refresh queues" }).click()
  await page.getByRole("link", { name: queue, exact: true }).click()
  await page.getByRole("button", { name: "Send message" }).first().click()
  await page.getByRole("dialog").getByRole("textbox", { name: "Message body" }).fill("hello queue")
  await page.getByRole("dialog").getByRole("button", { name: "Send message" }).click()
  await page.getByRole("button", { name: "Receive messages" }).click()
  await expect(page.getByText("hello queue")).toBeVisible()

  await nav(page, "Lambda").click()
  await expect(page.getByRole("row", { name: new RegExp(fn) })).toContainText("Active", { timeout: 40_000 })
  await page.getByRole("link", { name: fn }).click()
  await page.locator(".cm-editor").waitFor()
  await page.getByRole("button", { name: /^Invoke/ }).click()
  await expect(page.getByRole("region", { name: "Invocation result" })).toContainText("HTTP 200")

  await nav(page, "CloudWatch Logs").click()
  await page.getByRole("button", { name: "Refresh log groups" }).click()
  await page.getByRole("link", { name: group }).click()
  await expect(page.getByText("a log line")).toBeVisible()
  await page.getByRole("button", { name: "Follow" }).click()
  await expect(page.getByText(/Following, updated/)).toBeVisible()
  await page.waitForTimeout(4500) // two follow polls
  await page.getByRole("button", { name: "Following" }).click()

  await page.keyboard.press("ControlOrMeta+K")
  await page.keyboard.type("dark")
  await page.keyboard.press("Enter")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await page.keyboard.press("?")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: /Activity/ }).click()
  await page.goto(`${orca.origin}/s3/does-not-exist-${id}?instance=${stack.port}`)
  await expect(page.getByRole("alert").first()).toContainText("NoSuchBucket")

  // ---- verdict, browser side
  expect(all.length, "the recorder saw the tour").toBeGreaterThan(60)
  expect(external, "requests the page tried to send to another origin").toEqual([])
  expect(sockets, "WebSocket connections").toEqual([])
  const outsideRefs = await page.evaluate(() =>
    Array.from(document.querySelectorAll("[src],[href],[action],[poster],[data]"))
      .map((e) => e.getAttribute("src") ?? e.getAttribute("href") ?? e.getAttribute("action") ?? e.getAttribute("poster") ?? e.getAttribute("data") ?? "")
      .filter((u) => /^(https?:)?\/\//i.test(u) && new URL(u, location.href).origin !== location.origin),
  )
  expect(outsideRefs, "elements pointing at another origin").toEqual([])
  expect(await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations())?.length ?? 0), "service workers").toBe(0)

  // ---- verdict, server side: the real Orca process, watched from the inside
  const events = readNetLog(orca.netLog!)
  const connects = events.filter((e) => e.kind === "connect")
  expect(connects.length, "the guard saw the server working").toBeGreaterThan(30)
  const destinations = [...new Set(connects.map((e) => (e.unix ? `unix:${e.unix}` : `${e.host}:${e.port}`)))]
  expect(destinations, "every outbound connection the server made").toEqual([`127.0.0.1:${stack.port}`])
  expect(events.filter((e) => e.kind === "violation"), "refused attempts to leave loopback").toEqual([])
  // Node resolves literal addresses through lookup() too; only a real host name would be a finding.
  expect(events.filter((e) => e.kind === "dns" && !/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]+)$/i.test(String(e.name))), "name lookups (Orca uses literal addresses)").toEqual([])
  expect(events.filter((e) => e.kind === "udp"), "datagrams").toEqual([])
  expect(events.filter((e) => e.kind === "spawn"), "child processes (the browser is not opened with --no-open)").toEqual([])
})
