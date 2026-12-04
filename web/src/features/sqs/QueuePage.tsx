import type { Message } from "@aws-sdk/client-sqs"
import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ChevronRight, Eraser, RotateCw, Send, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useDeleteMessage, useQueueAttributes, useQueueUrl, useReceive, type Received } from "@/features/sqs/api"
import { MessageDialog } from "@/features/sqs/MessageDialog"
import { DeleteQueueDialog, PurgeQueueDialog } from "@/features/sqs/QueueDialogs"
import { SendMessageDialog } from "@/features/sqs/SendMessageDialog"
import { bodyPreview, DEFAULT_RECEIVE, formatAttribute, isFifoName, receiveProblem, type ReceiveForm } from "@/features/sqs/util"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

const ts = (v: string | undefined) => (v && /^\d+$/.test(v) ? new Date(Number(v)).toLocaleTimeString([], { hour12: false }) : "-")

export function QueuePage({ queue, filter, onFilterChange, onDeleted }: { queue: string; filter: string; onFilterChange: (v: string) => void; onDeleted: () => void }) {
  const { port, region, readOnly } = useAws()
  const urlQuery = useQueueUrl(queue)
  const url = urlQuery.data
  const attrs = useQueueAttributes(url)
  const receive = useReceive(url ?? "")
  const delMsg = useDeleteMessage(url ?? "")
  const fifo = isFifoName(queue) || attrs.data?.["FifoQueue"] === "true"

  const [form, setForm] = useState<ReceiveForm>(DEFAULT_RECEIVE)
  const [deleteAfter, setDeleteAfter] = useState(false) // off by default: receiving already changes visibility (§5.4)
  const [received, setReceived] = useState<Received | null>(null)
  const [open, setOpen] = useState<Message | null>(null)
  const [sendOpen, setSendOpen] = useState(false)
  const [purge, setPurge] = useState(false)
  const [del, setDel] = useState(false)
  const problem = receiveProblem(form)
  const q = { name: queue, url: url ?? "" }

  const columns = useMemo<ColumnDef<Message, unknown>[]>(
    () => [
      { accessorKey: "MessageId", header: "Message ID", meta: { width: "minmax(220px, 2fr)" }, cell: ({ row }) => <span className="mono text-xs">{row.original.MessageId}</span> },
      { id: "body", accessorFn: (m) => m.Body ?? "", header: "Body", meta: { width: "minmax(240px, 4fr)" }, cell: ({ row }) => <span className="mono text-xs" title={row.original.Body}>{bodyPreview(row.original.Body ?? "")}</span> },
      { id: "attrs", accessorFn: (m) => Object.keys(m.MessageAttributes ?? {}).length, header: "Attrs", meta: { width: "60px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{Object.keys(row.original.MessageAttributes ?? {}).length}</span> },
      { id: "count", accessorFn: (m) => Number(m.Attributes?.["ApproximateReceiveCount"] ?? 0), header: "Received", meta: { width: "80px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.Attributes?.["ApproximateReceiveCount"] ?? "-"}×</span> },
      { id: "sent", accessorFn: (m) => Number(m.Attributes?.["SentTimestamp"] ?? 0), header: "Sent", meta: { width: "90px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{ts(row.original.Attributes?.["SentTimestamp"])}</span> },
    ],
    [],
  )

  const deleteOne = async (m: Message) => {
    await delMsg.mutateAsync(m.ReceiptHandle!)
    setReceived((r) => (r ? { ...r, messages: r.messages.filter((x) => x.MessageId !== m.MessageId) } : r))
    setOpen(null)
  }

  const a = attrs.data
  const attrRows = Object.entries(a ?? {}).sort(([x], [y]) => x.localeCompare(y))

  return (
    <div className="flex h-full flex-col overflow-auto">
      <div className="flex flex-wrap items-center gap-1 border-b px-4 py-3 text-sm">
        <Link to="/sqs" search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="text-muted-foreground hover:text-foreground">Queues</Link>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <h1 className="mono font-medium">{queue}</h1>
        {url && <CopyButton value={url} label="Copy queue URL" />}
        <div className="ml-auto flex gap-2">
          {!readOnly && url && (
            <>
              <Button size="sm" onClick={() => setSendOpen(true)}><Send /> Send message</Button>
              <Button variant="outline" size="sm" onClick={() => setPurge(true)}><Eraser /> Purge</Button>
              <Button variant="outline" size="sm" className="text-destructive" onClick={() => setDel(true)}><Trash2 /> Delete queue</Button>
            </>
          )}
        </div>
      </div>

      {urlQuery.isLoading && <div className="p-4"><Skeleton className="h-16 w-2/3" /></div>}
      {urlQuery.error && <ErrorState error={urlQuery.error} onRetry={() => void urlQuery.refetch()} />}

      {url && (
        <>
          <section aria-label="Queue attributes" className="border-b px-4 py-3">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-medium">Attributes</h2>
              <Button variant="ghost" size="icon-xs" aria-label="Refresh attributes" onClick={() => void attrs.refetch()} disabled={attrs.isFetching}><RotateCw className={attrs.isFetching ? "animate-spin" : ""} /></Button>
            </div>
            {attrs.isLoading && <Skeleton className="h-24 w-full" />}
            {attrs.error && <ErrorState compact error={attrs.error} onRetry={() => void attrs.refetch()} />}
            {a && (
              <dl className="grid grid-cols-[minmax(14rem,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">QueueUrl</dt>
                <dd className="mono flex items-center gap-1 break-all text-xs">{url}<CopyButton value={url} label="Copy queue URL" /></dd>
                {attrRows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="mono flex items-center gap-1 break-all text-xs">{formatAttribute(k, v)}{k === "QueueArn" && <CopyButton value={v} label="Copy ARN" />}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section aria-label="Receive messages" className="flex min-h-0 flex-1 flex-col">
            <div className="border-b px-4 py-3">
              <h2 className="mb-1 text-sm font-medium">Messages</h2>
              <p role="note" className="mb-3 max-w-3xl text-xs text-muted-foreground">
                Viewing messages receives them, and that is not read-only: each message returned becomes invisible to other consumers for the visibility timeout and its receive count goes up.
                {readOnly ? " Orca is in read-only mode, so received messages cannot be deleted here." : " Messages stay in the queue unless you delete them."}
              </p>
              <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (!problem) receive.mutate({ form, deleteAfter }, { onSuccess: setReceived }) }}>
                <label className="flex flex-col gap-1 text-xs"><span className="text-muted-foreground">Max messages</span><Input aria-label="Max messages" className="mono h-7 w-20" value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} inputMode="numeric" /></label>
                <label className="flex flex-col gap-1 text-xs"><span className="text-muted-foreground">Visibility timeout (s)</span><Input aria-label="Visibility timeout in seconds" className="mono h-7 w-24" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })} inputMode="numeric" /></label>
                <label className="flex flex-col gap-1 text-xs"><span className="text-muted-foreground">Wait (s)</span><Input aria-label="Wait time in seconds" className="mono h-7 w-16" value={form.wait} onChange={(e) => setForm({ ...form, wait: e.target.value })} inputMode="numeric" /></label>
                {!readOnly && (
                  <label className="flex items-center gap-2 pb-1 text-xs"><input type="checkbox" checked={deleteAfter} onChange={(e) => setDeleteAfter(e.target.checked)} /> Delete after viewing</label>
                )}
                <Button type="submit" size="sm" disabled={problem !== null || receive.isPending}>{receive.isPending ? "Receiving…" : "Receive messages"}</Button>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  Same with the AWS CLI
                  <CopyButton label="Copy as AWS CLI" value={toCliCommand({ service: "sqs", operation: "ReceiveMessage", port, region, params: { QueueUrl: url, MaxNumberOfMessages: Number(form.max) || 10, VisibilityTimeout: Number(form.visibility), WaitTimeSeconds: Number(form.wait), MessageAttributeNames: ["All"], MessageSystemAttributeNames: ["All"] } })} />
                </span>
              </form>
              {problem && <p className="mt-2 text-xs text-muted-foreground">{problem}</p>}
            </div>

            <div className="min-h-64 flex-1">
              {receive.error ? (
                <ErrorState error={receive.error} onRetry={() => receive.mutate({ form, deleteAfter }, { onSuccess: setReceived })} />
              ) : (
                <DataTable
                  ariaLabel="Received messages"
                  columns={columns}
                  data={received ? received.messages : []}
                  isLoading={receive.isPending}
                  getRowId={(m) => m.MessageId ?? ""}
                  onRowClick={(m) => setOpen(m)}
                  filter={filter}
                  onFilterChange={onFilterChange}
                  filterPlaceholder="Filter received messages"
                  empty={{
                    title: received ? (received.deleted ? "No messages left" : "No messages available") : "No messages received yet",
                    description: received
                      ? `Received at ${received.at.toLocaleTimeString([], { hour12: false })}. Messages that are in flight or delayed are not returned.`
                      : "Press Receive messages to look at what is in the queue.",
                  }}
                  toolbar={
                    received && received.messages.length > 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {received.messages.length} received{received.deleted ? " and deleted" : ""} at {received.at.toLocaleTimeString([], { hour12: false })}
                      </span>
                    ) : undefined
                  }
                />
              )}
            </div>
          </section>
        </>
      )}

      <SendMessageDialog open={sendOpen} queueUrl={url ?? ""} fifo={fifo} contentBasedDedup={a?.["ContentBasedDeduplication"] === "true"} onClose={() => setSendOpen(false)} />
      <MessageDialog message={open} readOnly={readOnly} alreadyDeleted={received?.deleted ?? false} onClose={() => setOpen(null)} onDelete={(m) => void deleteOne(m)} />
      <PurgeQueueDialog queue={purge ? q : null} onClose={() => setPurge(false)} onPurged={() => setReceived(null)} />
      <DeleteQueueDialog queue={del ? q : null} onClose={() => setDel(false)} onDeleted={onDeleted} />
    </div>
  )
}
