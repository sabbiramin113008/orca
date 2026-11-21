import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { CreateTableCommand, DescribeTableCommand, PutItemCommand } from "@aws-sdk/client-dynamodb"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateQueueCommand, SendMessageCommand } from "@aws-sdk/client-sqs"
import type { Page } from "@playwright/test"
import { audit, format, type Finding } from "../support/audit"
import { emulatorClients } from "../support/seed"
import { expect, test } from "../support/fixtures"
import { zip } from "../support/zip"

// 1x1 transparent PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")
const names = { bucket: "a11y-bucket", table: "a11y_table", queue: "a11y-queue", ok: "a11y-ok", bad: "a11y-fail", group: "/a11y/app" }

async function until(fn: () => Promise<boolean>, what: string, ms = 40_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await fn())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 400))
  }
}

test.describe.configure({ mode: "serial" })
test.setTimeout(400_000) // one test scans ~35 views; each axe scan takes a few seconds

test.beforeAll(async ({ stack }) => {
  const c = emulatorClients(stack)
  await c.s3.send(new CreateBucketCommand({ Bucket: names.bucket }))
  for (const [Key, Body, ContentType] of [["readme.txt", "hello accessibility", "text/plain"], ["data.json", '{"a":1,"b":[1,2]}', "application/json"], ["pic.png", PNG, "image/png"], ["docs/guide/inner.txt", "nested", "text/plain"]] as const)
    await c.s3.send(new PutObjectCommand({ Bucket: names.bucket, Key, Body, ContentType }))
  await c.dynamodb.send(new CreateTableCommand({ TableName: names.table, BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }, { AttributeName: "ts", AttributeType: "N" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }, { AttributeName: "ts", KeyType: "RANGE" }] }))
  const { QueueUrl } = await c.sqs.send(new CreateQueueCommand({ QueueName: names.queue }))
  await c.sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: '{"task":"resize","id":7}', MessageAttributes: { trace: { DataType: "String", StringValue: "abc" } } }))
  await c.sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "plain text message" }))
  const code = (body: string) => zip({ "index.py": body })
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: names.ok, Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/r", Handler: "index.handler", Environment: { Variables: { STAGE: "audit" } }, Tags: { team: "core" }, Code: { ZipFile: code('def handler(e, c):\n    print("hi")\n    return {"ok": True}\n') } }))
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: names.bad, Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/r", Handler: "index.handler", Code: { ZipFile: code('def handler(e, c):\n    raise ValueError("boom")\n') } }))
  await c.logs.send(new CreateLogGroupCommand({ logGroupName: names.group }))
  await c.logs.send(new CreateLogStreamCommand({ logGroupName: names.group, logStreamName: "web-1" }))
  const now = Date.now()
  await c.logs.send(new PutLogEventsCommand({ logGroupName: names.group, logStreamName: "web-1", logEvents: [{ timestamp: now - 3000, message: "INFO started" }, { timestamp: now - 2000, message: "ERROR something failed" }, { timestamp: now - 1000, message: '{"level":"info","msg":"ok"}' }] }))
  await until(async () => (await c.dynamodb.send(new DescribeTableCommand({ TableName: names.table }))).Table?.TableStatus === "ACTIVE", "the table")
  for (const [id, ts, note] of [["a", 1, "first"], ["a", 2, "second"], ["b", 1, "third"]] as const)
    await c.dynamodb.send(new PutItemCommand({ TableName: names.table, Item: { id: { S: id }, ts: { N: String(ts) }, note: { S: note } } }))
  for (const f of [names.ok, names.bad]) await until(async () => (await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: f }))).State === "Active", f)
})

for (const theme of ["light", "dark"] as const) {
  test(`axe audit of every view and dialog (${theme} theme): no WCAG 2.2 A/AA violations`, async ({ app, orca }) => {
    const instance = new URL(app.url()).searchParams.get("instance")
    const findings: Finding[] = []
    const go = async (path: string, ready: string | RegExp) => {
      const sep = path.includes("?") ? "&" : "?"
      await app.goto(`${orca.origin}${path}${sep}instance=${instance}`)
      await app.getByText(ready, { exact: false }).first().waitFor()
    }
    const scan = async (view: string) => {
      await app.waitForTimeout(120) // let the last frame of any colour change land before axe samples colours
      findings.push(...(await audit(app, `${theme}: ${view}`)))
    }
    // Honour prefers-reduced-motion (the app shortens every animation to ~0): otherwise axe samples colours
    // mid-fade and reports contrast failures that no user ever sees.
    await app.emulateMedia({ reducedMotion: "reduce" })
    await app.evaluate((t) => localStorage.setItem("orca-theme", t), theme)
    await app.reload()
    await app.waitForSelector('nav[aria-label="Services"]')
    if (theme === "dark") await expect(app.locator("html")).toHaveClass(/dark/)

    // ---- S3
    await go("/s3", names.bucket)
    await scan("S3 buckets")
    await app.getByRole("button", { name: "Create bucket" }).first().click()
    await app.getByRole("dialog").getByRole("textbox").fill("Bad_Name")
    await scan("S3 create bucket dialog (with a validation message)")
    await app.keyboard.press("Escape")
    await go(`/s3/${names.bucket}`, "readme.txt")
    await scan("S3 objects")
    await app.getByText("readme.txt", { exact: true }).click()
    await app.getByLabel("Text preview").waitFor()
    await scan("S3 object details with text preview")
    await app.keyboard.press("Escape")
    await app.getByText("pic.png", { exact: true }).click()
    await app.getByRole("img", { name: "pic.png" }).waitFor()
    await scan("S3 object details with image preview")
    await app.keyboard.press("Escape")
    await app.getByTestId("page-file-input").setInputFiles({ name: "up.txt", mimeType: "text/plain", buffer: Buffer.from("x") })
    await scan("S3 upload dialog")
    await app.keyboard.press("Escape")
    await app.getByRole("row", { name: /readme\.txt/ }).getByRole("checkbox").check()
    await scan("S3 objects with a row selected")

    // ---- DynamoDB
    await go("/dynamodb", names.table)
    await scan("DynamoDB tables")
    await app.getByRole("button", { name: "Create table" }).first().click()
    await scan("DynamoDB create table dialog")
    await app.keyboard.press("Escape")
    await go(`/dynamodb/${names.table}`, "second")
    await scan("DynamoDB items (scan)")
    await app.getByRole("row", { name: /second/ }).click()
    await app.locator(".cm-editor").waitFor()
    await scan("DynamoDB item editor")
    await app.keyboard.press("Escape")
    await go(`/dynamodb/${names.table}?mode=query&pk=a`, "second")
    await scan("DynamoDB items (query form)")

    // ---- SQS
    await go("/sqs", names.queue)
    await scan("SQS queues")
    await app.getByRole("button", { name: "Create queue" }).first().click()
    await scan("SQS create queue dialog")
    await app.keyboard.press("Escape")
    await go(`/sqs/${names.queue}`, "QueueArn")
    await scan("SQS queue page (before receiving)")
    // Visibility 0 keeps the messages available for the other theme's run (receiving otherwise hides them for 30 s).
    await app.getByRole("textbox", { name: "Visibility timeout in seconds" }).fill("0")
    await app.getByRole("button", { name: "Receive messages" }).click()
    await app.getByText("plain text message").waitFor({ timeout: 15_000 })
    await scan("SQS queue page with received messages")
    await app.getByText("plain text message").click()
    await scan("SQS message dialog")
    await app.keyboard.press("Escape")
    await app.getByRole("button", { name: "Send message" }).first().click()
    await app.getByRole("dialog").getByRole("button", { name: "Add attribute" }).click()
    await scan("SQS send message dialog")
    await app.keyboard.press("Escape")

    // ---- Lambda
    await go("/lambda", names.ok)
    await scan("Lambda functions")
    await go(`/lambda/${names.ok}`, "Configuration")
    await app.locator(".cm-editor").waitFor()
    await scan("Lambda function page")
    await app.getByRole("button", { name: /^Invoke/ }).click()
    await app.getByRole("region", { name: "Invocation result" }).waitFor()
    await scan("Lambda invocation result")
    await go(`/lambda/${names.bad}`, "Configuration")
    await app.locator(".cm-editor").waitFor()
    await app.getByRole("button", { name: /^Invoke/ }).click()
    await app.getByTestId("function-error").waitFor()
    await scan("Lambda function error result")

    // ---- Logs
    await go("/logs", names.group)
    await scan("Log groups")
    await go(`/logs/${encodeURIComponent(names.group)}`, "INFO started")
    await scan("Log events")
    await app.getByText("INFO started").click()
    await scan("Log event dialog")
    await app.keyboard.press("Escape")
    await app.getByRole("button", { name: "Follow" }).click()
    await app.getByText(/Following, updated/).waitFor()
    await scan("Log events while following")
    await app.getByRole("combobox", { name: "Time range" }).selectOption("custom")
    await scan("Log events with a custom range")

    // ---- interaction states: hover and keyboard focus must keep AA contrast and a visible indicator
    await go("/s3", names.bucket)
    await app.getByRole("button", { name: "Create bucket" }).first().hover()
    await scan("hover: primary button")
    await app.getByRole("button", { name: "Refresh buckets" }).hover()
    await scan("hover: outline button")
    await app.getByRole("link", { name: names.bucket }).hover()
    await scan("hover: link")
    await app.getByRole("row", { name: new RegExp(names.bucket) }).hover()
    await scan("hover: table row")
    await app.keyboard.press("/")
    await expect(app.getByRole("textbox", { name: "Filter rows" })).toBeFocused()
    await scan("focus: filter input")
    await app.keyboard.press("Escape")
    await go(`/s3/${names.bucket}`, "readme.txt")
    await app.getByRole("button", { name: "Delete readme.txt" }).hover()
    await scan("hover: ghost destructive icon button")
    await app.getByRole("button", { name: "Delete readme.txt" }).click()
    await app.getByRole("dialog").getByRole("button", { name: "Delete object" }).hover()
    await scan("hover: solid destructive confirm button")
    await app.getByRole("dialog").getByRole("button", { name: "Cancel" }).focus()
    await scan("focus: dialog cancel button")
    await app.keyboard.press("Escape")
    await app.getByRole("row", { name: /readme\.txt/ }).focus()
    await scan("focus: table row")
    await go(`/dynamodb/${names.table}?mode=query&pk=a`, "second")
    await app.getByLabel(/condition/).focus()
    await scan("focus: select control")
    await go("/s3", names.bucket)
    await app.getByRole("button", { name: /Create bucket/ }).first().click()
    await app.getByRole("dialog").getByRole("textbox").fill("valid-bucket-name")
    await app.getByRole("dialog").getByRole("button", { name: "Create bucket" }).hover()
    await scan("hover: enabled primary button in a dialog")
    await app.keyboard.press("Escape")

    // ---- shell
    await go("/s3", names.bucket)
    await app.keyboard.press("ControlOrMeta+K")
    await app.locator("[cmdk-input]").waitFor()
    await scan("Command palette")
    await app.keyboard.press("Escape")
    await expect(app.locator("[cmdk-input]")).toHaveCount(0) // single-key shortcuts are ignored while the closing palette still holds focus
    await app.keyboard.press("?")
    await app.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor()
    await scan("Keyboard shortcuts dialog")
    await app.keyboard.press("Escape")
    await app.getByRole("button", { name: /Activity/ }).click()
    await scan("Activity drawer")
    await go("/s3/does-not-exist", "NoSuchBucket")
    await scan("Error state (AWS error shown verbatim)")

    // de-duplicate identical findings so the report is readable
    const unique = [...new Map(findings.map((f) => [`${f.rule}|${f.nodes[0]}`, f])).values()]
    expect(unique, `\n${format(unique)}\n`).toEqual([])
  })
}

export type { Page }
