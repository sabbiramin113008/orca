// Static guard for PROJECT.md §7.6: the browser app may only talk to its own origin (the Orca server).
// The runtime check is e2e/tests/no-outbound.spec.ts, which watches every request in a real browser.
import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { createClients } from "./aws"
import { FetchHttpHandler } from "@smithy/fetch-http-handler"
import { afterEach, beforeEach, vi } from "vitest"

const SRC = path.resolve(__dirname, "..")
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}
const sources = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.|fake-|\/test\/|routeTree\.gen/.test(f))
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
const rel = (f: string) => path.relative(SRC, f)

describe("the web app only talks to its own origin", () => {
  it("uses no WebSocket, XMLHttpRequest, beacon or service worker", () => {
    for (const f of sources) {
      expect(strip(readFileSync(f, "utf8")), rel(f)).not.toMatch(/new WebSocket|XMLHttpRequest|sendBeacon|serviceWorker|navigator\.connection|new Image\(|importScripts/)
    }
  })

  it("every fetch and EventSource uses a relative, same-origin URL", () => {
    const calls: string[] = []
    for (const f of sources) {
      const src = strip(readFileSync(f, "utf8"))
      for (const m of src.matchAll(/\bfetch\(\s*([^,)]+)/g)) calls.push(`${rel(f)}: fetch(${m[1]})`)
      for (const m of src.matchAll(/new EventSource\(\s*([^,)]+)/g)) calls.push(`${rel(f)}: EventSource(${m[1]})`)
    }
    // `fetch(path)` in api.ts takes only "/api/..." strings from this file; EventSource is a literal "/api/..." path.
    expect(calls.sort()).toEqual(["lib/activity.tsx: EventSource(\"/api/activity/stream\")", "lib/api.ts: fetch(path)"])
    const api = readFileSync(path.join(SRC, "lib/api.ts"), "utf8")
    for (const m of api.matchAll(/getJson<[^>]*>\(\s*"([^"]+)"/g)) expect(m[1]).toMatch(/^\/api\//)
  })

  it("external URLs appear only as text shown to the user (setup instructions), never as something loaded", () => {
    const external = /https?:\/\/(?!127\.0\.0\.1|localhost)[^\s"'`)]+/g
    const found = sources.flatMap((f) => [...strip(readFileSync(f, "utf8")).matchAll(external)].map((m) => `${rel(f)}: ${m[0]}`))
    // Only NoInstance.tsx, whose commands for installing the emulator are displayed, never fetched.
    expect(found.filter((x) => !x.startsWith("components/shell/NoInstance.tsx"))).toEqual([])
    expect(found.every((x) => x.includes("downloads.aws.com"))).toBe(true)
  })

  it("loads no external stylesheet, font, script or image from index.html or the CSS", () => {
    const html = readFileSync(path.resolve(SRC, "../index.html"), "utf8")
    expect(html).not.toMatch(/(src|href)=["']https?:/i)
    const css = readFileSync(path.join(SRC, "index.css"), "utf8")
    expect(css).not.toMatch(/url\(\s*["']?https?:|@import\s+(url\()?["']https?:/i)
  })
})

describe("every AWS SDK client is pinned to the Orca proxy", () => {
  // The SDK bundles endpoint rules for real *.amazonaws.com hosts. They must never be used: each client is given
  // an explicit endpoint, and nothing is sent anywhere else, whatever the service.
  let seen: string[]
  beforeEach(() => {
    seen = []
    vi.stubGlobal("fetch", async (input: Request) => {
      seen.push(input.url)
      return new Response("{}", { status: 200, headers: { "content-type": "application/x-amz-json-1.0" } })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it("S3, DynamoDB, SQS, Lambda and CloudWatch Logs all send to <origin>/aws", async () => {
    const c = createClients(9297, { requestHandler: new FetchHttpHandler() })
    const { ListBucketsCommand } = await import("@aws-sdk/client-s3")
    const { ListTablesCommand } = await import("@aws-sdk/client-dynamodb")
    const { ListQueuesCommand } = await import("@aws-sdk/client-sqs")
    const { ListFunctionsCommand } = await import("@aws-sdk/client-lambda")
    const { DescribeLogGroupsCommand } = await import("@aws-sdk/client-cloudwatch-logs")
    const calls: Promise<unknown>[] = [
      c.s3.send(new ListBucketsCommand({})),
      c.dynamodb.send(new ListTablesCommand({})),
      c.sqs.send(new ListQueuesCommand({})),
      c.lambda.send(new ListFunctionsCommand({})),
      c.logs.send(new DescribeLogGroupsCommand({})),
    ]
    await Promise.allSettled(calls) // the fake responses need not parse; only where requests go matters
    expect(seen).toHaveLength(5)
    for (const url of seen) {
      const u = new URL(url)
      expect(u.origin, url).toBe(window.location.origin)
      expect(u.pathname.startsWith("/aws"), url).toBe(true)
      expect(u.hostname, url).not.toMatch(/amazonaws|\.aws\b/)
    }
  })
})
