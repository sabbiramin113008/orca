import { describe, expect, it } from "vitest"
import { bodyPreview, buildCreateQueue, buildSend, formatAttribute, prettyBody, queueNameFromUrl, queueNameOf, receiveProblem, sendProblem, toQueueRow, validateQueueName, type SendForm } from "./util"

describe("queue names", () => {
  it("extracts the name from a queue URL", () => {
    expect(queueNameFromUrl("https://127.0.0.1:9297/000000000000/orders.fifo")).toBe("orders.fifo")
    expect(queueNameFromUrl("http://x/q")).toBe("q")
  })
  it.each([["", false, null], ["ok-name_1", false, null], ["bad name", false, "Use only letters, digits, hyphens and underscores."], ["dots.not.allowed", false, "Use only letters, digits, hyphens and underscores."],
    ["a".repeat(80), false, null], ["a".repeat(81), false, "Use at most 80 characters."], ["a".repeat(75), true, null], ["a".repeat(76), true, "Use at most 75 characters (plus the .fifo suffix)."]])("%j fifo=%s", (n, fifo, out) => expect(validateQueueName(n, fifo)).toBe(out))
  it("adds the .fifo suffix for FIFO queues only", () => {
    expect(queueNameOf({ base: "q", fifo: false })).toBe("q")
    expect(queueNameOf({ base: "q", fifo: true })).toBe("q.fifo")
  })
  it("builds CreateQueue input", () => {
    expect(buildCreateQueue({ base: "q", fifo: false })).toEqual({ QueueName: "q" })
    expect(buildCreateQueue({ base: "q", fifo: true })).toEqual({ QueueName: "q.fifo", Attributes: { FifoQueue: "true" } })
    expect(buildCreateQueue({ base: "q", fifo: true, contentBasedDedup: true })).toEqual({ QueueName: "q.fifo", Attributes: { FifoQueue: "true", ContentBasedDeduplication: "true" } })
    expect(buildCreateQueue({ base: "q", fifo: false, contentBasedDedup: true })).toEqual({ QueueName: "q" }) // meaningless for standard queues
  })
})

describe("queue rows and attributes", () => {
  it("maps attributes to a row", () => {
    const r = toQueueRow("https://h/0/jobs.fifo", { ApproximateNumberOfMessages: "3", ApproximateNumberOfMessagesNotVisible: "1", ApproximateNumberOfMessagesDelayed: "0", CreatedTimestamp: "1700000000", FifoQueue: "true" })
    expect(r).toMatchObject({ name: "jobs.fifo", fifo: true, messages: 3, inFlight: 1, delayed: 0 })
    expect(r.created?.toISOString()).toBe("2023-11-14T22:13:20.000Z")
  })
  it("copes with missing attributes", () => {
    expect(toQueueRow("https://h/0/q", undefined)).toMatchObject({ name: "q", fifo: false, messages: undefined, created: undefined })
    expect(toQueueRow("https://h/0/q", { ApproximateNumberOfMessages: "abc" }).messages).toBeUndefined()
  })
  it("formats attribute values for reading", () => {
    expect(formatAttribute("VisibilityTimeout", "30")).toBe("30 s")
    expect(formatAttribute("MaximumMessageSize", "262144")).toBe("262144 bytes")
    expect(formatAttribute("CreatedTimestamp", "1700000000")).toMatch(/\(1700000000\)$/)
    expect(formatAttribute("QueueArn", "arn:aws:sqs:us-east-1:0:q")).toBe("arn:aws:sqs:us-east-1:0:q")
    expect(formatAttribute("VisibilityTimeout", "n/a")).toBe("n/a")
  })
})

describe("send form", () => {
  const base: SendForm = { body: "hello", attrs: [], fifo: false, contentBasedDedup: false, groupId: "", dedupId: "", delay: "" }
  it("accepts a plain message and rejects empty or oversized bodies", () => {
    expect(sendProblem(base)).toBeNull()
    expect(sendProblem({ ...base, body: "" })).toBe("Enter a message body.")
    expect(sendProblem({ ...base, body: "x".repeat(256 * 1024 + 1) })).toBe("The body is larger than 256 KB.")
    expect(sendProblem({ ...base, body: "é".repeat(140000) })).toBe("The body is larger than 256 KB.") // bytes, not characters
  })
  it("validates message attributes", () => {
    const a = (name: string, type: "String" | "Number", value: string) => ({ id: 1, name, type, value })
    expect(sendProblem({ ...base, attrs: [a("", "String", "x")] })).toMatch(/needs a name/)
    expect(sendProblem({ ...base, attrs: [a("k", "String", "")] })).toBe("The attribute “k” needs a value.")
    expect(sendProblem({ ...base, attrs: [a("k", "Number", "abc")] })).toBe("The attribute “k” must be a number.")
    expect(sendProblem({ ...base, attrs: [a("k", "Number", "-1.5")] })).toBeNull()
    expect(sendProblem({ ...base, attrs: [a("k", "String", "1"), a("k", "String", "2")] })).toBe("The attribute “k” appears twice.")
  })
  it("FIFO needs a group ID, and a dedup ID unless the queue deduplicates by content", () => {
    const f = { ...base, fifo: true }
    expect(sendProblem(f)).toBe("FIFO queues need a message group ID.")
    expect(sendProblem({ ...f, groupId: "g" })).toMatch(/deduplication ID is required/)
    expect(sendProblem({ ...f, groupId: "g", dedupId: "d" })).toBeNull()
    expect(sendProblem({ ...f, groupId: "g", contentBasedDedup: true })).toBeNull()
  })
  it("delay applies to standard queues only and must be 0 to 900", () => {
    expect(sendProblem({ ...base, delay: "900" })).toBeNull()
    expect(sendProblem({ ...base, delay: "901" })).toMatch(/0 to 900/)
    expect(sendProblem({ ...base, delay: "-1" })).toMatch(/0 to 900/)
    expect(sendProblem({ ...base, delay: "abc" })).toMatch(/0 to 900/)
  })
  it("builds SendMessage input", () => {
    expect(buildSend("U", base)).toEqual({ QueueUrl: "U", MessageBody: "hello" })
    expect(buildSend("U", { ...base, delay: "5" })).toMatchObject({ DelaySeconds: 5 })
    expect(buildSend("U", { ...base, delay: "0" })).not.toHaveProperty("DelaySeconds")
    expect(buildSend("U", { ...base, attrs: [{ id: 1, name: "k", type: "Number", value: "7" }] }).MessageAttributes).toEqual({ k: { DataType: "Number", StringValue: "7" } })
    expect(buildSend("U", { ...base, fifo: true, groupId: "g", dedupId: "d", delay: "5" })).toEqual({ QueueUrl: "U", MessageBody: "hello", MessageGroupId: "g", MessageDeduplicationId: "d" })
    expect(buildSend("U", { ...base, fifo: true, groupId: "g", contentBasedDedup: true })).not.toHaveProperty("MessageDeduplicationId")
  })
})

describe("receive form and bodies", () => {
  it("validates receive settings", () => {
    expect(receiveProblem({ max: "10", visibility: "30", wait: "1" })).toBeNull()
    expect(receiveProblem({ max: "0", visibility: "30", wait: "1" })).toMatch(/1 to 10/)
    expect(receiveProblem({ max: "11", visibility: "30", wait: "1" })).toMatch(/1 to 10/)
    expect(receiveProblem({ max: "5", visibility: "43201", wait: "1" })).toMatch(/0 to 43200/)
    expect(receiveProblem({ max: "5", visibility: "0", wait: "21" })).toMatch(/0 to 20/)
    expect(receiveProblem({ max: "5", visibility: "", wait: "1" })).toMatch(/0 to 43200/)
  })
  it("pretty-prints JSON objects and arrays only", () => {
    expect(prettyBody('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', json: true })
    expect(prettyBody("[1,2]").json).toBe(true)
    expect(prettyBody("hello")).toEqual({ text: "hello", json: false })
    expect(prettyBody("42")).toEqual({ text: "42", json: false })
    expect(prettyBody('"str"')).toEqual({ text: '"str"', json: false })
  })
  it("previews on one line", () => {
    expect(bodyPreview("a\n  b\tc")).toBe("a b c")
    expect(bodyPreview("x".repeat(200), 10)).toBe("xxxxxxxxxx…")
  })
})
