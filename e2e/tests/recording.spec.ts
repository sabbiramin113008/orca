import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateTableCommand, DescribeTableCommand, PutItemCommand } from "@aws-sdk/client-dynamodb"
import { CreateQueueCommand, SendMessageCommand } from "@aws-sdk/client-sqs"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { emulatorClients } from "../support/seed"
import { expect, nav, test, typeJson } from "../support/fixtures"
import { zip } from "../support/zip"

// Records a real screen recording of Orca for the README: a scripted tour with a visible cursor and captions.
//   ORCA_REC_DIR=/tmp/orca-rec pnpm exec playwright test tests/recording.spec.ts
//   python3 assets/encode-recording.py /tmp/orca-rec --gif assets/orca-demo.gif --webm assets/orca-demo.webm
// Frames come from Chrome's screencast (lossless-ish JPEG at the page's real pixels), not Playwright's low-bitrate video.
const DIR = process.env["ORCA_REC_DIR"]
test.skip(!DIR, "only when recording the README video")

const CURSOR = () => {
  const make = () => {
    if (document.getElementById("__cursor")) return
    const c = document.createElement("div")
    c.id = "__cursor"
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", width: "26px", height: "26px", borderRadius: "50%", background: "rgba(37,99,235,.28)",
      border: "2.5px solid #2563eb", pointerEvents: "none", zIndex: "2147483647", transform: "translate(-100px,-100px)", transition: "background .12s, scale .12s" })
    document.documentElement.appendChild(c)
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX - 13}px, ${e.clientY - 13}px)` }, true)
    addEventListener("mousedown", () => { c.style.background = "rgba(37,99,235,.75)"; c.style.scale = ".72" }, true)
    addEventListener("mouseup", () => { c.style.background = "rgba(37,99,235,.28)"; c.style.scale = "1" }, true)
    const cap = document.createElement("div")
    cap.id = "__caption"
    Object.assign(cap.style, { position: "fixed", left: "50%", bottom: "46px", transform: "translateX(-50%)", padding: "11px 26px", borderRadius: "999px",
      background: "rgba(15,23,42,.92)", color: "#fff", font: "600 22px -apple-system, Segoe UI, Helvetica, Arial, sans-serif", letterSpacing: "-.2px",
      pointerEvents: "none", zIndex: "2147483646", opacity: "0", transition: "opacity .25s", whiteSpace: "nowrap" })
    document.documentElement.appendChild(cap)
  }
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", make)
  else make()
}

test("record the README screen recording", async ({ browser, stack }) => {
  test.setTimeout(300_000)
  const orca = await stack.orca()
  const c = emulatorClients(stack)

  // ---- seed
  await c.s3.send(new CreateBucketCommand({ Bucket: "product-images" }))
  await c.s3.send(new CreateBucketCommand({ Bucket: "invoices" }))
  for (const [key, type, body] of [
    ["logo.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#2563eb"/></svg>'],
    ["catalog/2026-spring.json", "application/json", '{"season":"spring","items":42}'],
    ["catalog/2026-summer.json", "application/json", '{"season":"summer","items":57}'],
    ["README.txt", "text/plain", "Assets for the storefront.\nUploaded by the nightly job."],
  ] as const) await c.s3.send(new PutObjectCommand({ Bucket: "product-images", Key: key, Body: body, ContentType: type }))
  await c.dynamodb.send(new CreateTableCommand({ TableName: "orders", BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.dynamodb.send(new DescribeTableCommand({ TableName: "orders" }))).Table?.TableStatus === "ACTIVE") break
    await new Promise((r) => setTimeout(r, 400))
  }
  for (const [id, who, total] of [["o-1001", "Ada", "42.50"], ["o-1002", "Grace", "19.99"], ["o-1003", "Linus", "7.00"]] as const)
    await c.dynamodb.send(new PutItemCommand({ TableName: "orders", Item: { id: { S: id }, customer: { S: who }, total: { N: total }, paid: { BOOL: true } } }))
  const q = (await c.sqs.send(new CreateQueueCommand({ QueueName: "order-events" }))).QueueUrl!
  await c.sqs.send(new SendMessageCommand({ QueueUrl: q, MessageBody: '{"event":"order.created","id":"o-1001"}' }))
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: "price-calculator", Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/demo", Handler: "index.handler", Code: { ZipFile: zip({ "index.py": 'def handler(event, ctx):\n    print("pricing", event)\n    return {"qty": event.get("qty", 1), "total": event.get("qty", 1) * 9.5}\n' }) } }))
  await c.logs.send(new CreateLogGroupCommand({ logGroupName: "/shop/api" }))
  await c.logs.send(new CreateLogStreamCommand({ logGroupName: "/shop/api", logStreamName: "web-1" }))
  const now = Date.now()
  await c.logs.send(new PutLogEventsCommand({ logGroupName: "/shop/api", logStreamName: "web-1", logEvents: [
    { timestamp: now - 6000, message: "GET /orders 200 12ms" }, { timestamp: now - 5000, message: "POST /orders 201 31ms" },
    { timestamp: now - 4000, message: "ERROR payment gateway timeout order=o-1003" }, { timestamp: now - 3000, message: "GET /orders/o-1001 200 8ms" },
    { timestamp: now - 2000, message: "ERROR card declined order=o-1002" } ] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: "price-calculator" }))).State === "Active") break
    await new Promise((r) => setTimeout(r, 400))
  }

  // ---- recording plumbing
  rmSync(DIR!, { recursive: true, force: true })
  mkdirSync(DIR!, { recursive: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
  await context.addInitScript(CURSOR)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const frames: { t: number; file: string }[] = []
  cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    const file = `${String(frames.length).padStart(5, "0")}.jpg`
    writeFileSync(path.join(DIR!, file), Buffer.from(f.data, "base64"))
    frames.push({ t: f.metadata.timestamp ?? Date.now() / 1000, file })
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {})
  })

  const pause = (ms: number) => page.waitForTimeout(ms)
  const caption = async (text: string) => {
    await page.evaluate((t) => {
      const el = document.getElementById("__caption")
      if (!el) return
      el.textContent = t
      el.style.opacity = t ? "1" : "0"
    }, text)
  }
  const moveTo = async (loc: Locator) => {
    await loc.scrollIntoViewIfNeeded()
    const b = (await loc.boundingBox())!
    await page.mouse.move(b.x + Math.min(b.width / 2, 120), b.y + b.height / 2, { steps: 22 })
    await pause(180)
  }
  const click = async (loc: Locator) => { await moveTo(loc); await loc.click(); await pause(450) }
  const typeSlow = async (loc: Locator, text: string) => { await click(loc); await page.keyboard.type(text, { delay: 70 }); await pause(300) }

  await page.goto(orca.url)
  await page.waitForSelector('nav[aria-label="Services"]')
  await page.waitForTimeout(500)
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 })
  const start = Date.now() / 1000
  await page.mouse.move(640, 360)

  await caption("Orca: a local console for AWS Emulator")
  await pause(1800)

  // S3
  await click(nav(page, "S3"))
  await caption("S3: browse buckets, folders and objects")
  await click(page.getByRole("link", { name: "product-images" }))
  await expect(page.getByText("README.txt", { exact: true })).toBeVisible()
  await pause(900)
  await click(page.getByText("README.txt", { exact: true }))
  await expect(page.getByLabel("Text preview")).toContainText("Assets for the storefront")
  await caption("Preview any object without leaving the page")
  await pause(1700)
  await page.keyboard.press("Escape")

  // DynamoDB
  await click(nav(page, "DynamoDB"))
  await caption("DynamoDB: scan, query and edit items as JSON")
  await click(page.getByRole("link", { name: "orders" }))
  await expect(page.getByText("o-1002", { exact: true })).toBeVisible()
  await pause(900)
  await click(page.getByRole("row", { name: /o-1002/ }))
  await page.locator(".cm-editor").waitFor()
  await pause(700)
  await typeJson(page, { id: "o-1002", customer: "Grace", total: 24.99, paid: true, note: "price corrected" })
  await pause(800)
  await click(page.getByRole("dialog").getByRole("button", { name: "Save item" }))
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await pause(1500)

  // SQS
  await click(nav(page, "SQS"))
  await caption("SQS: send a message, receive it")
  await click(page.getByRole("link", { name: "order-events" }))
  await click(page.getByRole("button", { name: "Send message" }).first())
  await typeSlow(page.getByRole("dialog").getByRole("textbox", { name: "Message body" }), '{"event":"order.shipped","id":"o-1002"}')
  await click(page.getByRole("dialog").getByRole("button", { name: "Send message" }))
  await click(page.getByRole("button", { name: "Receive messages" }))
  await expect(page.getByText("order.shipped")).toBeVisible()
  await pause(1800)

  // Lambda
  await click(nav(page, "Lambda"))
  await caption("Lambda: invoke with a payload, read the response and logs")
  await click(page.getByRole("link", { name: "price-calculator" }))
  await page.locator(".cm-editor").waitFor()
  await moveTo(page.locator(".cm-content").last())
  await typeJson(page, { qty: 4 })
  await pause(600)
  await click(page.getByRole("button", { name: /^Invoke/ }))
  await expect(page.getByRole("region", { name: "Invocation result" })).toContainText("HTTP 200")
  await page.getByRole("region", { name: "Invocation result" }).scrollIntoViewIfNeeded()
  await pause(2400)

  // Logs
  await click(nav(page, "CloudWatch Logs"))
  await caption("CloudWatch Logs: filter patterns and live follow")
  await click(page.getByRole("link", { name: "/shop/api" }))
  await expect(page.getByText("card declined")).toBeVisible()
  await pause(700)
  await typeSlow(page.getByRole("textbox", { name: "Filter pattern" }), "ERROR")
  await click(page.getByRole("button", { name: "Search", exact: true }))
  await expect(page.getByText("GET /orders 200 12ms")).toHaveCount(0)
  await pause(1200)
  await page.getByRole("textbox", { name: "Filter pattern" }).fill("")
  await click(page.getByRole("button", { name: "Search", exact: true }))
  await click(page.getByRole("button", { name: "Follow" }))
  await pause(900)
  await c.logs.send(new PutLogEventsCommand({ logGroupName: "/shop/api", logStreamName: "web-1", logEvents: [{ timestamp: Date.now(), message: "ERROR refund failed order=o-1004 (new, arrived while following)" }] }))
  await expect(page.getByText("arrived while following")).toBeVisible({ timeout: 15_000 })
  await pause(1800)
  await click(page.getByRole("button", { name: "Following" }))

  // theme
  await caption("Light and dark themes, command palette, keyboard shortcuts")
  await page.keyboard.press("ControlOrMeta+K")
  await pause(600)
  await page.keyboard.type("dark", { delay: 110 })
  await pause(500)
  await page.keyboard.press("Enter")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await pause(2200)
  await caption("npx orca-console")
  await pause(2200)

  await cdp.send("Page.stopScreencast")
  const end = Date.now() / 1000
  await context.close()
  writeFileSync(path.join(DIR!, "timeline.json"), JSON.stringify({ start, end, frames }, null, 1))
  console.log(`recorded ${frames.length} frames over ${(end - start).toFixed(1)}s`)
})
