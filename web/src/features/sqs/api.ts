import {
  CreateQueueCommand,
  DeleteMessageBatchCommand,
  DeleteMessageCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  ListQueuesCommand,
  PurgeQueueCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  type Message,
} from "@aws-sdk/client-sqs"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { buildCreateQueue, buildSend, toQueueRow, type NewQueue, type QueueRow, type ReceiveForm, type SendForm } from "@/features/sqs/util"
import { mapLimit } from "@/lib/concurrency"
import { awsKey, useAws } from "@/lib/queries"

/** All queues with their message counts. Counts are fetched on demand (Refresh), not polled, so the activity log stays readable. */
export function useQueues() {
  const { port, region, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, region, "sqs", "queues"),
    queryFn: async ({ signal }): Promise<QueueRow[]> => {
      const urls: string[] = []
      let token: string | undefined
      do {
        const out = await clients.sqs.send(new ListQueuesCommand({ NextToken: token, MaxResults: 1000 }), { abortSignal: signal })
        urls.push(...(out.QueueUrls ?? []))
        token = out.NextToken
      } while (token)
      return mapLimit(urls, 6, async (url) => {
        try {
          const a = await clients.sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }), { abortSignal: signal })
          return toQueueRow(url, a.Attributes)
        } catch (e) {
          return toQueueRow(url, undefined, e)
        }
      })
    },
  })
}

export function useQueueUrl(name: string) {
  const { port, region, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, region, "sqs", "queue", name, "url"),
    queryFn: async ({ signal }) => (await clients.sqs.send(new GetQueueUrlCommand({ QueueName: name }), { abortSignal: signal })).QueueUrl!,
  })
}

export function useQueueAttributes(url: string | undefined) {
  const { port, region, clients } = useAws()
  return useQuery({
    enabled: url !== undefined,
    queryKey: awsKey(port, region, "sqs", "queue", url, "attributes"),
    queryFn: async ({ signal }) => (await clients.sqs.send(new GetQueueAttributesCommand({ QueueUrl: url!, AttributeNames: ["All"] }), { abortSignal: signal })).Attributes ?? {},
  })
}

export function useCreateQueue() {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (q: NewQueue) => clients.sqs.send(new CreateQueueCommand(buildCreateQueue(q))),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queues") }),
  })
}

export function useDeleteQueue() {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (url: string) => clients.sqs.send(new DeleteQueueCommand({ QueueUrl: url })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queues") }),
  })
}

export function usePurgeQueue() {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (url: string) => clients.sqs.send(new PurgeQueueCommand({ QueueUrl: url })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queue") }),
  })
}

export function useSendMessage(url: string) {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (form: SendForm) => clients.sqs.send(new SendMessageCommand(buildSend(url, form))),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queue", url, "attributes") }),
  })
}

export interface Received {
  messages: Message[]
  at: Date
  /** The messages were deleted right after being received ("delete after viewing"). */
  deleted: boolean
}

/**
 * Receiving is NOT read-only: every message returned becomes invisible to other consumers for the visibility
 * timeout and its receive count goes up (§5.4). That is why this is a mutation the user triggers, never a
 * background query.
 */
export function useReceive(url: string) {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ form, deleteAfter }: { form: ReceiveForm; deleteAfter: boolean }): Promise<Received> => {
      const out = await clients.sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: url,
          MaxNumberOfMessages: Number(form.max),
          VisibilityTimeout: Number(form.visibility),
          WaitTimeSeconds: Number(form.wait),
          MessageAttributeNames: ["All"],
          MessageSystemAttributeNames: ["All"],
        }),
      )
      const messages = out.Messages ?? []
      if (deleteAfter && messages.length > 0) {
        const res = await clients.sqs.send(
          new DeleteMessageBatchCommand({ QueueUrl: url, Entries: messages.map((m, i) => ({ Id: String(i), ReceiptHandle: m.ReceiptHandle! })) }),
        )
        const failed = res.Failed?.[0]
        if (failed) throw Object.assign(new Error(failed.Message ?? "Delete failed"), { name: failed.Code ?? "BatchDeleteFailed", $metadata: {} })
      }
      return { messages, at: new Date(), deleted: deleteAfter && messages.length > 0 }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queue", url, "attributes") }),
  })
}

export function useDeleteMessage(url: string) {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (receiptHandle: string) => clients.sqs.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: receiptHandle })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "sqs", "queue", url, "attributes") }),
  })
}
