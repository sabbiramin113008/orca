import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Eraser, Plus, RotateCw, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { useQueues } from "@/features/sqs/api"
import { CreateQueueDialog, DeleteQueueDialog, PurgeQueueDialog } from "@/features/sqs/QueueDialogs"
import type { QueueRow } from "@/features/sqs/util"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

const count = (n: number | undefined) => <span className="mono text-xs text-muted-foreground">{n ?? "-"}</span>

export function QueuesPage() {
  const { port, region, readOnly } = useAws()
  const queues = useQueues()
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<QueueRow | null>(null)
  const [purging, setPurging] = useState<QueueRow | null>(null)

  const columns = useMemo<ColumnDef<QueueRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        meta: { width: "minmax(220px, 3fr)" },
        cell: ({ row }) => (
          <span className="flex items-center gap-1">
            <Link to="/sqs/$queue" params={{ queue: row.original.name }} search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="mono truncate text-link hover:underline">
              {row.original.name}
            </Link>
            <CopyButton value={row.original.url} label="Copy queue URL" />
          </span>
        ),
      },
      { id: "type", accessorFn: (r) => (r.fifo ? "FIFO" : "Standard"), header: "Type", meta: { width: "90px" }, cell: ({ row }) => <span className="text-xs text-muted-foreground">{row.original.fifo ? "FIFO" : "Standard"}</span> },
      { id: "messages", accessorFn: (r) => r.messages ?? -1, header: "Available", meta: { width: "90px" }, cell: ({ row }) => count(row.original.messages) },
      { id: "inflight", accessorFn: (r) => r.inFlight ?? -1, header: "In flight", meta: { width: "90px" }, cell: ({ row }) => count(row.original.inFlight) },
      { id: "delayed", accessorFn: (r) => r.delayed ?? -1, header: "Delayed", meta: { width: "90px" }, cell: ({ row }) => count(row.original.delayed) },
      { id: "created", accessorFn: (r) => r.created?.getTime() ?? 0, header: "Created", meta: { width: "190px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.created?.toLocaleString() ?? "-"}</span> },
      ...(readOnly
        ? []
        : [
            {
              id: "actions",
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { width: "72px" },
              cell: ({ row }) => (
                <span className="flex justify-end gap-0.5">
                  <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Purge queue ${row.original.name}`} onClick={(e) => { e.stopPropagation(); setPurging(row.original) }}><Eraser /></Button>
                  <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-destructive" aria-label={`Delete queue ${row.original.name}`} onClick={(e) => { e.stopPropagation(); setDeleting(row.original) }}><Trash2 /></Button>
                </span>
              ),
            } satisfies ColumnDef<QueueRow, unknown>,
          ]),
    ],
    [readOnly],
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <h1 className="text-base font-medium">SQS queues</h1>
        <span className="text-xs text-muted-foreground">{region} · counts are approximate; use Refresh to update</span>
      </div>
      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel="SQS queues"
          columns={columns}
          data={queues.data}
          isLoading={queues.isLoading}
          error={queues.error}
          onRetry={() => void queues.refetch()}
          getRowId={(r) => r.url}
          filterPlaceholder="Filter queues"
          empty={{
            title: "No queues yet",
            description: readOnly ? "Orca is in read-only mode, so queues cannot be created here." : "Create a queue to start sending messages.",
            ...(readOnly ? {} : { action: <Button onClick={() => setCreateOpen(true)}><Plus /> Create queue</Button> }),
            cli: toCliCommand({ service: "sqs", operation: "CreateQueue", params: { QueueName: "QUEUE_NAME" }, port, region }),
          }}
          toolbar={
            <>
              <Button variant="outline" size="sm" onClick={() => void queues.refetch()} disabled={queues.isFetching} aria-label="Refresh queues"><RotateCw className={queues.isFetching ? "animate-spin" : ""} /></Button>
              {!readOnly && <Button size="sm" onClick={() => setCreateOpen(true)}><Plus /> Create queue</Button>}
            </>
          }
        />
      </div>
      <CreateQueueDialog open={createOpen} onOpenChange={setCreateOpen} />
      <DeleteQueueDialog queue={deleting} onClose={() => setDeleting(null)} />
      <PurgeQueueDialog queue={purging} onClose={() => setPurging(null)} />
    </div>
  )
}
