import { CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs"
import { CreateTableCommand, DescribeTableCommand, PutItemCommand } from "@aws-sdk/client-dynamodb"
import { CreateFunctionCommand, GetFunctionConfigurationCommand } from "@aws-sdk/client-lambda"
import { CreateBucketCommand, ListBucketsCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { CreateQueueCommand, SendMessageCommand } from "@aws-sdk/client-sqs"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"
import { zip } from "../support/zip"

async function until(fn: () => Promise<boolean>, what: string, ms = 40_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await fn())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 400))
  }
}

test("read-only mode: every write control is gone, reading still works, and the server refuses writes even if the page tries", async ({ readOnlyApp: app, stack, id }) => {
  const c = emulatorClients(stack)
  const bucket = `orca-ro-${id}`
  const table = `orca_ro_${id}`
  const queue = `orca-ro-${id}`
  const fn = `orca-ro-${id}`
  const group = `/orca/ro/${id}`

  // seed one of everything directly on the emulator
  await c.s3.send(new CreateBucketCommand({ Bucket: bucket }))
  await c.s3.send(new PutObjectCommand({ Bucket: bucket, Key: "readme.txt", Body: "read me" }))
  await c.dynamodb.send(new CreateTableCommand({ TableName: table, BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] }))
  const { QueueUrl } = await c.sqs.send(new CreateQueueCommand({ QueueName: queue }))
  await c.sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "a queued message" }))
  await c.lambda.send(new CreateFunctionCommand({ FunctionName: fn, Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/r", Handler: "index.handler", Code: { ZipFile: zip({ "index.py": "def handler(e, c):\n    return 1\n" }) } }))
  await c.logs.send(new CreateLogGroupCommand({ logGroupName: group }))
  await c.logs.send(new CreateLogStreamCommand({ logGroupName: group, logStreamName: "s" }))
  await c.logs.send(new PutLogEventsCommand({ logGroupName: group, logStreamName: "s", logEvents: [{ timestamp: Date.now(), message: "a log line" }] }))
  await until(async () => (await c.dynamodb.send(new DescribeTableCommand({ TableName: table }))).Table?.TableStatus === "ACTIVE", "the table to be ACTIVE")
  await c.dynamodb.send(new PutItemCommand({ TableName: table, Item: { id: { S: "item-1" }, note: { S: "hello" } } }))
  await until(async () => (await c.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fn }))).State === "Active", "the function to be Active")

  await expect(app.getByRole("contentinfo", { name: "Status" })).toContainText("read-only")
  expect(await app.evaluate(async () => (await (await fetch("/api/meta")).json()).readOnly)).toBe(true)

  // S3
  await nav(app, "S3").click()
  await app.getByRole("button", { name: "Refresh buckets" }).click()
  await expect(app.getByRole("link", { name: bucket })).toBeVisible()
  await expect(app.getByRole("button", { name: /create bucket|delete bucket/i })).toHaveCount(0)
  await app.getByRole("link", { name: bucket }).click()
  await expect(app.getByText("readme.txt", { exact: true })).toBeVisible()
  await expect(app.getByRole("button", { name: /upload/i })).toHaveCount(0)
  await expect(app.getByRole("checkbox")).toHaveCount(0)
  await app.getByText("readme.txt", { exact: true }).click()
  await expect(app.getByLabel("Text preview")).toContainText("read me")
  await expect(app.getByRole("dialog").getByRole("button", { name: "Download" })).toBeVisible()
  await expect(app.getByRole("dialog").getByRole("button", { name: "Delete" })).toHaveCount(0)
  await app.keyboard.press("Escape")

  // DynamoDB
  await nav(app, "DynamoDB").click()
  await expect(app.getByRole("link", { name: table })).toBeVisible()
  await expect(app.getByRole("button", { name: /create table|delete table/i })).toHaveCount(0)
  await app.getByRole("link", { name: table }).click()
  await app.getByText("item-1", { exact: true }).click()
  await expect(app.getByRole("textbox", { name: /Item as/ })).toHaveAttribute("contenteditable", "false")
  await expect(app.getByRole("dialog").getByRole("button", { name: /save|delete/i })).toHaveCount(0)
  await app.keyboard.press("Escape")
  await expect(app.getByRole("button", { name: /create item/i })).toHaveCount(0)

  // SQS: viewing messages is a receive, which is allowed; deleting is not offered
  await nav(app, "SQS").click()
  await expect(app.getByRole("link", { name: queue, exact: true })).toBeVisible()
  await expect(app.getByRole("button", { name: /create queue|purge queue|delete queue/i })).toHaveCount(0)
  await app.getByRole("link", { name: queue, exact: true }).click()
  await expect(app.getByRole("button", { name: /send message|purge|delete queue/i })).toHaveCount(0)
  await expect(app.getByRole("checkbox", { name: "Delete after viewing" })).toHaveCount(0)
  await app.getByRole("button", { name: "Receive messages" }).click()
  await expect(app.getByText("a queued message")).toBeVisible()
  await app.getByText("a queued message").click()
  await expect(app.getByRole("dialog").getByRole("button", { name: "Delete message" })).toHaveCount(0)
  await app.keyboard.press("Escape")

  // Lambda: configuration yes, invoking no (it runs code)
  await nav(app, "Lambda").click()
  await app.getByRole("link", { name: fn }).click()
  await expect(app.getByRole("region", { name: "Configuration" })).toContainText("python3.12")
  await expect(app.getByRole("region", { name: "Invoke" })).toHaveCount(0)
  await expect(app.getByRole("note")).toContainText("cannot be invoked here")

  // Logs
  await nav(app, "CloudWatch Logs").click()
  await app.getByRole("button", { name: "Refresh log groups" }).click()
  await app.getByRole("link", { name: group }).click()
  await expect(app.getByText("a log line")).toBeVisible()

  // The server enforces it, not just the UI: a write the page crafts by hand is refused with an AWS-shaped error.
  const attempt = (init: { service: string; method: string; path: string; headers?: Record<string, string>; body?: string }) =>
    app.evaluate(
      async ({ init, port }) => {
        const r = await fetch(`/aws${init.path}`, {
          method: init.method,
          headers: { "x-console-instance": String(port), authorization: `AWS4-HMAC-SHA256 Credential=console/20261121/us-east-1/${init.service}/aws4_request, SignedHeaders=host, Signature=00`, ...init.headers },
          ...(init.body !== undefined ? { body: init.body } : {}),
        })
        return { status: r.status, text: await r.text(), orca: r.headers.get("x-orca-error") }
      },
      { init, port: stack.port },
    )
  const s3Write = await attempt({ service: "s3", method: "PUT", path: `/blocked-${id}`, headers: { "x-amz-content-sha256": "UNSIGNED-PAYLOAD" } })
  expect(s3Write).toMatchObject({ status: 403, orca: "read-only" })
  expect(s3Write.text).toContain("<Code>AccessDenied</Code>")
  const ddbWrite = await attempt({ service: "dynamodb", method: "POST", path: "/", headers: { "x-amz-target": "DynamoDB_20120810.DeleteTable", "content-type": "application/x-amz-json-1.0" }, body: JSON.stringify({ TableName: table }) })
  expect(ddbWrite.status).toBe(400)
  expect(ddbWrite.text).toContain("AccessDeniedException")
  const invoke = await attempt({ service: "lambda", method: "POST", path: `/2015-03-31/functions/${fn}/invocations`, headers: { "content-type": "application/json" }, body: "{}" })
  expect(invoke).toMatchObject({ status: 403, orca: "read-only" })
  // a write smuggled through a read-only service by a mismatched target header is refused too
  const smuggled = await attempt({ service: "s3", method: "GET", path: "/", headers: { "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-target": "DynamoDB_20120810.DeleteTable" }, })
  expect(smuggled.orca).toBe("read-only")

  // and nothing changed on the emulator
  expect((await c.s3.send(new ListBucketsCommand({}))).Buckets?.map((b) => b.Name)).not.toContain(`blocked-${id}`)
  expect((await c.dynamodb.send(new DescribeTableCommand({ TableName: table }))).Table?.TableStatus).toBe("ACTIVE")
})
