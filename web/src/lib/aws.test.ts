import { ListBucketsCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { ListTablesCommand } from "@aws-sdk/client-dynamodb"
import { SendMessageCommand } from "@aws-sdk/client-sqs"
import { FetchHttpHandler } from "@smithy/fetch-http-handler"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClients } from "./aws"

let seen: { url: string; headers: Headers; method: string }[]

beforeEach(() => {
  seen = []
  vi.stubGlobal("fetch", async (input: Request | string) => {
    const req = input as Request
    seen.push({ url: req.url, headers: req.headers, method: req.method })
    return new Response("<ListAllMyBucketsResult><Buckets/></ListAllMyBucketsResult>", { status: 200, headers: { "content-type": "application/xml" } })
  })
})
afterEach(() => vi.unstubAllGlobals())

const send = async (p: Promise<unknown>) => {
  try {
    await p
  } catch {
    /* the fake response need not parse: only the request matters */
  }
  return seen.at(-1)!
}

describe("createClients", () => {
  // In a browser the SDK uses the fetch handler; under Node it would pick the Node one, so inject it.
  const handler = () => ({ requestHandler: new FetchHttpHandler() })
  const c = createClients(9297, handler())

  it("points at the Orca proxy with dummy credentials and names the instance", async () => {
    const r = await send(c.s3.send(new ListBucketsCommand({})))
    expect(new URL(r.url).origin).toBe(window.location.origin)
    expect(new URL(r.url).pathname).toBe("/aws/")
    expect(r.headers.get("x-console-instance")).toBe("9297")
    expect(r.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=console\/\d{8}\/us-east-1\/s3\/aws4_request/)
  })

  it("S3 is path-style and uploads without flexible-checksum or chunked bodies", async () => {
    const r = await send(c.s3.send(new PutObjectCommand({ Bucket: "my-bucket", Key: "dir/a b.txt", Body: new Uint8Array([1, 2, 3]) })))
    expect(new URL(r.url).pathname).toBe("/aws/my-bucket/dir/a%20b.txt")
    expect(r.headers.get("x-amz-content-sha256")).toMatch(/^[0-9a-f]{64}$/)
    expect(r.headers.get("content-encoding")).toBeNull()
    expect([...r.headers.keys()].filter((h) => h.startsWith("x-amz-checksum") || h === "x-amz-sdk-checksum-algorithm")).toEqual([])
  })

  it("DynamoDB signs for its own service and sets the target header", async () => {
    const r = await send(c.dynamodb.send(new ListTablesCommand({})))
    expect(r.headers.get("x-amz-target")).toBe("DynamoDB_20120810.ListTables")
    expect(r.headers.get("authorization")).toContain("/us-east-1/dynamodb/aws4_request")
    expect(r.headers.get("x-console-instance")).toBe("9297")
  })

  it("SQS never sends queue calls straight to the queue URL (that would bypass Orca)", async () => {
    const r = await send(c.sqs.send(new SendMessageCommand({ QueueUrl: "https://127.0.0.1:9297/000000000000/q", MessageBody: "x" })))
    expect(new URL(r.url).origin).toBe(window.location.origin)
    expect(new URL(r.url).pathname.startsWith("/aws")).toBe(true)
  })

  it("each client carries the port it was made for", async () => {
    const other = createClients(9300, handler())
    const r = await send(other.dynamodb.send(new ListTablesCommand({})))
    expect(r.headers.get("x-console-instance")).toBe("9300")
  })
})
