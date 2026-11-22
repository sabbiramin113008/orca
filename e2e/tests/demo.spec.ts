import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateTableCommand, DescribeTableCommand, PutItemCommand } from "@aws-sdk/client-dynamodb"
import { CreateQueueCommand, SendMessageCommand } from "@aws-sdk/client-sqs"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"
import { zip } from "../support/zip"

// Records the frames for the README animation: ORCA_DEMO_DIR=/some/dir pnpm exec playwright test tests/demo.spec.ts
// (assets/make-demo.py turns the frames and captions.json into assets/orca-demo.gif).
const DIR = process.env["ORCA_DEMO_DIR"]
test.skip(!DIR, "only when recording the README animation")

test("record the README demo", async ({ page, stack }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1200, height: 760 })
  const orca = await stack.orca()
  const c = emulatorClients(stack)
  rmSync(DIR!, { recursive: true, force: true })
  mkdirSync(DIR!, { recursive: true })
  const frames: { file: string; caption: string; ms: number }[] = []
  const snap = async (caption: string, ms = 1800) => {
    await page.waitForTimeout(250)
    const file = `${String(frames.length).padStart(2, "0")}.png`
    await page.screenshot({ path: path.join(DIR!, file) })
    frames.push({ file, caption, ms })
  }

  // --- seed
  await c.s3.send(new CreateBucketCommand({ Bucket: "product-images" }))
  for (const [key, type, body] of [
    ["logo.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#2563eb"/></svg>'],
    ["catalog/2026-spring.json", "application/json", '{"season":"spring","items":42}'],
    ["catalog/2026-summer.json", "application/json", '{"season":"summer","items":57}'],
    ["README.txt", "text/plain", "Assets for the storefront."],
  ] as const) await c.s3.send(new PutObjectCommand({ Bucket: "product-images", Key: key, Body: body, ContentType: type }))
  await c.s3.send(new CreateBucketCommand({ Bucket: "invoices" }))
  await c.s3.send(new CreateBucketCommand({ Bucket: "build-artifacts" }))
  await c.dynamodb.send(new CreateTableCommand({ TableName: "orders", BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.dynamodb.send(new DescribeTableCommand({ TableName: "orders" }))).Table?.TableStatus === "ACTIVE") break
    await new Promise((r) => setTimeout(r, 400))
  }
  for (const [id, who, total] of [["o-1001", "Ada", "42.50"], ["o-1002", "Grace", "19.99"], ["o-1003", "Linus", "7.00"]] as const)
    await c.dynamodb.send(new PutItemCommand({ TableName: "orders", Item: { id: { S: id }, customer: { S: who }, total: { N: total }, paid: { BOOL: true } } }))
  const q = (await c.sqs.send(new CreateQueueCommand({ QueueName: "order-events" }))).QueueUrl!
  for (const m of ['{"event":"order.created","id":"o-1001"}', '{"event":"order.paid","id":"o-1001"}']) await c.sqs.send(new SendMessageCommand({ QueueUrl: q, MessageBody: m }))
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: "price-calculator", Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/demo", Handler: "index.handler", Code: { ZipFile: zip({ "index.py": 'def handler(event, ctx):\n    print("pricing", event)\n    return {"total": event.get("qty", 1) * 9.5}\n' }) } }))
  await c.logs.send(new CreateLogGroupCommand({ logGroupName: "/shop/api" }))
  await c.logs.send(new CreateLogStreamCommand({ logGroupName: "/shop/api", logStreamName: "web-1" }))
  const now = Date.now()
  await c.logs.send(new PutLogEventsCommand({ logGroupName: "/shop/api", logStreamName: "web-1", logEvents: [
    { timestamp: now - 5000, message: "GET /orders 200 12ms" }, { timestamp: now - 4000, message: "POST /orders 201 31ms" },
    { timestamp: now - 3000, message: "ERROR payment gateway timeout order=o-1003" }, { timestamp: now - 2000, message: "GET /orders/o-1001 200 8ms" },
    { timestamp: now - 1000, message: "ERROR card declined order=o-1002" } ] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: "price-calculator" }))).State === "Active") break
    await new Promise((r) => setTimeout(r, 400))
  }

  // --- the tour
  await page.goto(orca.url)
  await page.waitForSelector('nav[aria-label="Services"]')
  await nav(page, "S3").click()
  await expect(page.getByRole("link", { name: "product-images" })).toBeVisible()
  await snap("S3: every bucket in your emulator", 2000)
  await page.getByRole("link", { name: "product-images" }).click()
  await expect(page.getByText("README.txt", { exact: true })).toBeVisible()
  await snap("Browse folders, upload, download, preview", 1800)
  await page.getByText("README.txt", { exact: true }).click()
  await expect(page.getByLabel("Text preview")).toContainText("Assets for the storefront")
  await snap("Preview objects without leaving the page", 2000)
  await page.keyboard.press("Escape")

  await nav(page, "DynamoDB").click()
  await page.getByRole("link", { name: "orders" }).click()
  await expect(page.getByText("o-1002", { exact: true })).toBeVisible()
  await snap("DynamoDB: scan and query tables", 2000)
  await page.getByRole("row", { name: /o-1001/ }).click()
  await page.locator(".cm-editor").waitFor()
  await snap("Edit items as JSON (or DynamoDB JSON)", 2200)
  await page.keyboard.press("Escape")

  await nav(page, "SQS").click()
  await page.getByRole("link", { name: "order-events" }).click()
  await page.getByRole("button", { name: "Receive messages" }).click()
  await expect(page.getByText("order.paid")).toBeVisible()
  await snap("SQS: send and receive, see what's in flight", 2200)

  await nav(page, "Lambda").click()
  await page.getByRole("link", { name: "price-calculator" }).click()
  await page.getByRole("button", { name: /^Invoke/ }).click()
  await expect(page.getByRole("region", { name: "Invocation result" })).toContainText("HTTP 200")
  await page.getByRole("region", { name: "Invocation result" }).scrollIntoViewIfNeeded()
  await snap("Lambda: invoke, see the response and the log tail", 2600)

  await nav(page, "CloudWatch Logs").click()
  await page.getByRole("link", { name: "/shop/api" }).click()
  await expect(page.getByText("card declined")).toBeVisible()
  await snap("CloudWatch Logs: groups, streams, events", 1800)
  await page.getByRole("textbox", { name: "Filter pattern" }).fill("ERROR")
  await page.getByRole("button", { name: "Search", exact: true }).click()
  await expect(page.getByText("GET /orders 200 12ms")).toHaveCount(0)
  await snap("Filter patterns work like the real thing", 2200)

  await page.keyboard.press("ControlOrMeta+K")
  await page.keyboard.type("dark")
  await snap("Command palette, keyboard shortcuts", 1600)
  await page.keyboard.press("Enter")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await snap("Light and dark themes", 2000)

  writeFileSync(path.join(DIR!, "captions.json"), JSON.stringify(frames, null, 2))
})
