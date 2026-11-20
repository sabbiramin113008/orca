export interface FakeMsg {
  id: string
  body: string
  attrs?: Record<string, { DataType: string; StringValue: string }>
  group?: string
  receiveCount: number
  inFlight: boolean
  receipt?: string
  sent: number
}
export interface FakeQueue {
  fifo: boolean
  attrs: Record<string, string>
  messages: FakeMsg[]
}

/** In-memory SQS: received messages go in flight, FIFO needs a group id, queue URLs look like the emulator's. */
export const sqs = {
  queues: new Map<string, FakeQueue>(),
  calls: [] as { name: string; input: Record<string, any> }[], // eslint-disable-line @typescript-eslint/no-explicit-any
  listPage: 1000,
  failList: false,
  failCreate: false,
  receiptSeq: 0,
  idSeq: 0,
}
export const calls = (n: string) => sqs.calls.filter((c) => c.name === n)
export const URL_BASE = "https://127.0.0.1:9297/000000000000/"
const err = (name: string, message: string, status = 400) => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, requestId: "R" } })
const byUrl = (url: string): [string, FakeQueue] => {
  const name = url.slice(url.lastIndexOf("/") + 1)
  const q = sqs.queues.get(name)
  if (!q) throw err("QueueDoesNotExist", "The specified queue does not exist.")
  return [name, q]
}

export function reset() {
  sqs.queues = new Map()
  sqs.calls = []
  sqs.listPage = 1000
  sqs.failList = false
  sqs.failCreate = false
  sqs.receiptSeq = 0
  sqs.idSeq = 0
}

export function addQueue(name: string, o: { attrs?: Record<string, string>; messages?: Partial<FakeMsg>[] } = {}) {
  const q: FakeQueue = { fifo: name.endsWith(".fifo"), attrs: { VisibilityTimeout: "30", DelaySeconds: "0", MessageRetentionPeriod: "345600", MaximumMessageSize: "262144", CreatedTimestamp: "1700000000", ...(name.endsWith(".fifo") ? { FifoQueue: "true" } : {}), ...o.attrs }, messages: [] }
  sqs.queues.set(name, q)
  for (const m of o.messages ?? []) q.messages.push({ id: `m-${++sqs.idSeq}`, body: "", receiveCount: 0, inFlight: false, sent: 1700000000000 + sqs.idSeq * 1000, ...m })
  return q
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function send(cmd: { constructor: { name: string }; input: Record<string, any> }): Promise<unknown> {
  const name = cmd.constructor.name
  const i = cmd.input
  sqs.calls.push({ name, input: i })
  switch (name) {
    case "ListQueuesCommand": {
      if (sqs.failList) throw err("InternalError", "Something went wrong", 500)
      const all = [...sqs.queues.keys()].sort().map((n) => URL_BASE + n)
      const start = i.NextToken ? Number(i.NextToken) : 0
      const page = all.slice(start, start + sqs.listPage)
      return { QueueUrls: page, NextToken: start + page.length < all.length ? String(start + page.length) : undefined }
    }
    case "GetQueueUrlCommand":
      if (!sqs.queues.has(i.QueueName)) throw err("QueueDoesNotExist", "The specified queue does not exist.")
      return { QueueUrl: URL_BASE + i.QueueName }
    case "GetQueueAttributesCommand": {
      const [n, q] = byUrl(i.QueueUrl)
      return {
        Attributes: {
          ...q.attrs,
          QueueArn: `arn:aws:sqs:us-east-1:000000000000:${n}`,
          ApproximateNumberOfMessages: String(q.messages.filter((m) => !m.inFlight).length),
          ApproximateNumberOfMessagesNotVisible: String(q.messages.filter((m) => m.inFlight).length),
          ApproximateNumberOfMessagesDelayed: "0",
        },
      }
    }
    case "CreateQueueCommand": {
      if (sqs.failCreate) throw err("QueueNameExists", "A queue already exists with the same name and a different value for attribute VisibilityTimeout")
      if (i.Attributes?.FifoQueue === "true" && !i.QueueName.endsWith(".fifo")) throw err("InvalidParameterValue", "The name of a FIFO queue can only include alphanumeric characters, hyphens, or underscores, must end with .fifo suffix")
      if (!sqs.queues.has(i.QueueName)) addQueue(i.QueueName, { attrs: i.Attributes })
      return { QueueUrl: URL_BASE + i.QueueName }
    }
    case "DeleteQueueCommand":
      sqs.queues.delete(byUrl(i.QueueUrl)[0])
      return {}
    case "PurgeQueueCommand":
      byUrl(i.QueueUrl)[1].messages = []
      return {}
    case "SendMessageCommand": {
      const [, q] = byUrl(i.QueueUrl)
      if (q.fifo && !i.MessageGroupId) throw err("MissingParameter", "The request must contain the parameter MessageGroupId.")
      const m: FakeMsg = { id: `m-${++sqs.idSeq}`, body: i.MessageBody, ...(i.MessageAttributes ? { attrs: i.MessageAttributes } : {}), ...(i.MessageGroupId ? { group: i.MessageGroupId } : {}), receiveCount: 0, inFlight: false, sent: Date.now() }
      q.messages.push(m)
      return { MessageId: m.id }
    }
    case "ReceiveMessageCommand": {
      const [, q] = byUrl(i.QueueUrl)
      const out = q.messages.filter((m) => !m.inFlight).slice(0, i.MaxNumberOfMessages ?? 1)
      for (const m of out) {
        m.inFlight = true
        m.receiveCount++
        m.receipt = `rh-${++sqs.receiptSeq}`
      }
      return {
        Messages: out.map((m) => ({
          MessageId: m.id,
          ReceiptHandle: m.receipt,
          Body: m.body,
          MD5OfBody: "md5-" + m.id,
          Attributes: { ApproximateReceiveCount: String(m.receiveCount), SentTimestamp: String(m.sent), ...(m.group ? { MessageGroupId: m.group } : {}) },
          ...(m.attrs ? { MessageAttributes: m.attrs } : {}),
        })),
      }
    }
    case "DeleteMessageCommand": {
      const [, q] = byUrl(i.QueueUrl)
      q.messages = q.messages.filter((m) => m.receipt !== i.ReceiptHandle)
      return {}
    }
    case "DeleteMessageBatchCommand": {
      const [, q] = byUrl(i.QueueUrl)
      const handles = new Set(i.Entries.map((e: { ReceiptHandle: string }) => e.ReceiptHandle))
      q.messages = q.messages.filter((m) => !(m.receipt && handles.has(m.receipt)))
      return { Successful: i.Entries.map((e: { Id: string }) => ({ Id: e.Id })), Failed: [] }
    }
  }
  throw new Error("unexpected " + name)
}
