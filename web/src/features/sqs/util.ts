import type { MessageAttributeValue } from "@aws-sdk/client-sqs"

/** `https://host/000000000000/my-queue` -> `my-queue`. */
export function queueNameFromUrl(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1)
}

export const isFifoName = (name: string): boolean => name.endsWith(".fifo")

const BASE_RE = /^[A-Za-z0-9_-]+$/

/**
 * Hint for a queue name. For FIFO queues the form edits the part before `.fifo` (80 characters in all,
 * including the suffix). Only a hint: the emulator has the final say and its error is shown verbatim.
 */
export function validateQueueName(base: string, fifo: boolean): string | null {
  if (base.length === 0) return null
  if (!BASE_RE.test(base)) return "Use only letters, digits, hyphens and underscores."
  const max = fifo ? 75 : 80
  if (base.length > max) return `Use at most ${max} characters${fifo ? " (plus the .fifo suffix)" : ""}.`
  return null
}

export interface NewQueue {
  /** Without the `.fifo` suffix; it is added for FIFO queues. */
  base: string
  fifo: boolean
  contentBasedDedup?: boolean
}

export function queueNameOf(q: NewQueue): string {
  return q.fifo ? `${q.base}.fifo` : q.base
}

export function buildCreateQueue(q: NewQueue): { QueueName: string; Attributes?: Record<string, string> } {
  const attrs: Record<string, string> = {}
  if (q.fifo) {
    attrs["FifoQueue"] = "true"
    if (q.contentBasedDedup) attrs["ContentBasedDeduplication"] = "true"
  }
  return { QueueName: queueNameOf(q), ...(Object.keys(attrs).length ? { Attributes: attrs } : {}) }
}

export interface QueueRow {
  name: string
  url: string
  fifo: boolean
  messages: number | undefined
  inFlight: number | undefined
  delayed: number | undefined
  created: Date | undefined
  /** GetQueueAttributes failed for this queue (e.g. it was just deleted). */
  attrError?: unknown
}

const num = (v: string | undefined): number | undefined => (v === undefined || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v))

export function toQueueRow(url: string, attrs: Record<string, string> | undefined, attrError?: unknown): QueueRow {
  const name = queueNameFromUrl(url)
  const created = num(attrs?.["CreatedTimestamp"])
  return {
    name,
    url,
    fifo: attrs?.["FifoQueue"] === "true" || isFifoName(name),
    messages: num(attrs?.["ApproximateNumberOfMessages"]),
    inFlight: num(attrs?.["ApproximateNumberOfMessagesNotVisible"]),
    delayed: num(attrs?.["ApproximateNumberOfMessagesDelayed"]),
    created: created === undefined ? undefined : new Date(created * 1000),
    ...(attrError ? { attrError } : {}),
  }
}

const TIMESTAMPS = new Set(["CreatedTimestamp", "LastModifiedTimestamp"])
const SECONDS = new Set(["VisibilityTimeout", "DelaySeconds", "MessageRetentionPeriod", "ReceiveMessageWaitTimeSeconds"])

/** Human-friendly rendering of a queue attribute value; the raw value is always available to copy. */
export function formatAttribute(name: string, value: string): string {
  if (TIMESTAMPS.has(name) && /^\d+$/.test(value)) return `${new Date(Number(value) * 1000).toLocaleString()}  (${value})`
  if (SECONDS.has(name) && /^\d+$/.test(value)) return `${value} s`
  if (name === "MaximumMessageSize" && /^\d+$/.test(value)) return `${value} bytes`
  return value
}

// ---------------------------------------------------------------- sending

export interface AttrRow {
  id: number
  name: string
  type: "String" | "Number"
  value: string
}

export interface SendForm {
  body: string
  attrs: AttrRow[]
  fifo: boolean
  contentBasedDedup: boolean
  groupId: string
  dedupId: string
  delay: string
}

const MAX_BODY_BYTES = 256 * 1024

/** What is wrong with the send form, if anything. */
export function sendProblem(f: SendForm): string | null {
  if (f.body === "") return "Enter a message body."
  if (new TextEncoder().encode(f.body).length > MAX_BODY_BYTES) return "The body is larger than 256 KB."
  const seen = new Set<string>()
  for (const a of f.attrs) {
    if (a.name === "") return "Every attribute needs a name (or remove it)."
    if (seen.has(a.name)) return `The attribute “${a.name}” appears twice.`
    seen.add(a.name)
    if (a.value === "") return `The attribute “${a.name}” needs a value.`
    if (a.type === "Number" && !/^-?\d+(\.\d+)?$/.test(a.value)) return `The attribute “${a.name}” must be a number.`
  }
  if (f.fifo) {
    if (f.groupId === "") return "FIFO queues need a message group ID."
    if (!f.contentBasedDedup && f.dedupId === "") return "This FIFO queue has no content-based deduplication, so a deduplication ID is required."
  } else if (f.delay !== "") {
    if (!/^\d+$/.test(f.delay) || Number(f.delay) > 900) return "Delay must be a whole number of seconds from 0 to 900."
  }
  return null
}

export function buildSend(queueUrl: string, f: SendForm) {
  return {
    QueueUrl: queueUrl,
    MessageBody: f.body,
    ...(f.attrs.length
      ? { MessageAttributes: Object.fromEntries(f.attrs.map((a): [string, MessageAttributeValue] => [a.name, { DataType: a.type, StringValue: a.value }])) }
      : {}),
    ...(f.fifo
      ? { MessageGroupId: f.groupId, ...(f.dedupId ? { MessageDeduplicationId: f.dedupId } : {}) }
      : f.delay !== "" && Number(f.delay) > 0 ? { DelaySeconds: Number(f.delay) } : {}),
  }
}

// ---------------------------------------------------------------- receiving

export interface ReceiveForm {
  max: string
  visibility: string
  wait: string
}

export const DEFAULT_RECEIVE: ReceiveForm = { max: "10", visibility: "30", wait: "1" }

export function receiveProblem(f: ReceiveForm): string | null {
  if (!/^\d+$/.test(f.max) || Number(f.max) < 1 || Number(f.max) > 10) return "Receive 1 to 10 messages at a time."
  if (!/^\d+$/.test(f.visibility) || Number(f.visibility) > 43200) return "Visibility timeout must be 0 to 43200 seconds."
  if (!/^\d+$/.test(f.wait) || Number(f.wait) > 20) return "Wait time must be 0 to 20 seconds."
  return null
}

/** Pretty-print a message body when it is JSON; otherwise leave it exactly as sent. */
export function prettyBody(body: string): { text: string; json: boolean } {
  try {
    const v = JSON.parse(body) as unknown
    if (v !== null && typeof v === "object") return { text: JSON.stringify(v, null, 2), json: true }
  } catch {
    /* plain text */
  }
  return { text: body, json: false }
}

export function bodyPreview(body: string, max = 120): string {
  const oneLine = body.replace(/\s+/g, " ").trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}
