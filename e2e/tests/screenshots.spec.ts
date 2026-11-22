import path from "node:path"
import { fileURLToPath } from "node:url"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateTableCommand, DescribeTableCommand, PutItemCommand } from "@aws-sdk/client-dynamodb"
import { CreateQueueCommand, SendMessageCommand } from "@aws-sdk/client-sqs"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"
import { zip } from "../support/zip"

// Regenerates the README screenshots: ORCA_SCREENSHOTS=1 pnpm exec playwright test tests/screenshots.spec.ts
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "screenshots")
test.skip(!process.env["ORCA_SCREENSHOTS"], "only when regenerating the README screenshots")

test("README screenshots", async ({ page, stack }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1360, height: 820 })
  const orca = await stack.orca()
  const c = emulatorClients(stack)
  const shot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) })

  await c.s3.send(new CreateBucketCommand({ Bucket: "product-images" }))
  for (const [key, type, body] of [
    ["logo.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#2563eb"/></svg>'],
    ["catalog/2026-spring.json", "application/json", '{"season":"spring","items":42}'],
    ["catalog/2026-summer.json", "application/json", '{"season":"summer","items":57}'],
    ["README.txt", "text/plain", "Assets for the storefront."],
  ] as const) await c.s3.send(new PutObjectCommand({ Bucket: "product-images", Key: key, Body: body, ContentType: type }))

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
    { timestamp: now - 3000, message: "GET /orders 200 12ms" }, { timestamp: now - 2000, message: "ERROR payment gateway timeout order=o-1003" }, { timestamp: now - 1000, message: "GET /orders/o-1001 200 8ms" } ] }))
  for (let i = 0; i < 100; i++) {
    if ((await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: "price-calculator" }))).State === "Active") break
    await new Promise((r) => setTimeout(r, 400))
  }

  await page.goto(orca.url)
  await page.waitForSelector('nav[aria-label="Services"]')
  await nav(page, "S3").click()
  await page.getByRole("link", { name: "product-images" }).click()
  await expect(page.getByText("README.txt", { exact: true })).toBeVisible()
  await shot("s3")
  await nav(page, "DynamoDB").click()
  await page.getByRole("link", { name: "orders" }).click()
  await expect(page.getByText("o-1002", { exact: true })).toBeVisible()
  await shot("dynamodb")
  await nav(page, "SQS").click()
  await page.getByRole("link", { name: "order-events" }).click()
  await page.getByRole("button", { name: "Receive messages" }).click()
  await expect(page.getByText("order.paid")).toBeVisible()
  await shot("sqs")
  await nav(page, "Lambda").click()
  await page.getByRole("link", { name: "price-calculator" }).click()
  await page.getByRole("button", { name: /^Invoke/ }).click()
  await expect(page.getByRole("region", { name: "Invocation result" })).toContainText("HTTP 200")
  await page.setViewportSize({ width: 1360, height: 1180 }) // the result sits below the editor
  await page.getByRole("region", { name: "Invocation result" }).scrollIntoViewIfNeeded()
  await shot("lambda")
  await page.setViewportSize({ width: 1360, height: 820 })
  await nav(page, "CloudWatch Logs").click()
  await page.getByRole("link", { name: "/shop/api" }).click()
  await expect(page.getByText("payment gateway timeout")).toBeVisible()
  await shot("logs")
  await page.keyboard.press("ControlOrMeta+K")
  await page.keyboard.type("dark")
  await page.keyboard.press("Enter")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await expect(page.locator("[cmdk-input]")).toHaveCount(0)
  await page.waitForTimeout(400) // let the palette's exit animation and the theme transition finish
  await shot("logs-dark")
})
