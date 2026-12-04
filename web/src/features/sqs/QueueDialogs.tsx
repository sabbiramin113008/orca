import { useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useCreateQueue, useDeleteQueue, usePurgeQueue } from "@/features/sqs/api"
import { buildCreateQueue, validateQueueName } from "@/features/sqs/util"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

export function CreateQueueDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <CreateBody onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function CreateBody({ onClose }: { onClose: () => void }) {
  const { port, region } = useAws()
  const create = useCreateQueue()
  const [base, setBase] = useState("")
  const [fifo, setFifo] = useState(false)
  const [dedup, setDedup] = useState(false)
  const hint = validateQueueName(base, fifo)
  const valid = base !== "" && hint === null
  const input = buildCreateQueue({ base: base || "QUEUE_NAME", fifo, contentBasedDedup: dedup })
  const cli = toCliCommand({
    service: "sqs",
    operation: "CreateQueue",
    port,
    region,
    params: { QueueName: input.QueueName, ...(input.Attributes ? { Attributes: input.Attributes } : {}) },
  })

  return (
    <DialogContent>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) create.mutate({ base, fifo, contentBasedDedup: dedup }, { onSuccess: onClose })
        }}
      >
        <DialogHeader>
          <DialogTitle>Create queue</DialogTitle>
          <DialogDescription>Standard queues deliver at least once; FIFO queues keep order within a message group.</DialogDescription>
        </DialogHeader>
        <fieldset className="flex gap-4 text-sm">
          <legend className="sr-only">Queue type</legend>
          <label className="flex items-center gap-2"><input type="radio" name="qtype" checked={!fifo} onChange={() => { setFifo(false); create.reset() }} /> Standard</label>
          <label className="flex items-center gap-2"><input type="radio" name="qtype" checked={fifo} onChange={() => { setFifo(true); create.reset() }} /> FIFO</label>
        </fieldset>
        <label className="flex flex-col gap-1.5 text-sm">
          Queue name
          <span className="flex items-center gap-1">
            <Input autoFocus aria-label="Queue name" aria-describedby="queue-hint" value={base} onChange={(e) => { setBase(e.target.value); create.reset() }} autoComplete="off" spellCheck={false} className="mono" aria-invalid={hint !== null} />
            {fifo && <span className="mono text-sm text-muted-foreground">.fifo</span>}
          </span>
          <span id="queue-hint" className="min-h-4 text-xs text-muted-foreground">{hint ?? (fifo ? "Letters, digits, hyphens and underscores. “.fifo” is added for you." : "Up to 80 characters: letters, digits, hyphens and underscores.")}</span>
        </label>
        {fifo && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={dedup} onChange={(e) => setDedup(e.target.checked)} /> Content-based deduplication
          </label>
        )}
        <CliPreview command={cli} />
        {create.error && <ErrorState compact error={create.error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" disabled={!valid || create.isPending}>Create queue</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Deleting a queue needs a confirm (§5.7). Only buckets and tables need their name typed. */
export function DeleteQueueDialog({ queue, onClose, onDeleted }: { queue: { name: string; url: string } | null; onClose: () => void; onDeleted?: () => void }) {
  const { port, region } = useAws()
  const del = useDeleteQueue()
  if (!queue) return null
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Delete queue"
      description={`This permanently deletes the queue “${queue.name}” and every message in it. It cannot be undone.`}
      confirmLabel="Delete queue"
      destructive
      cli={toCliCommand({ service: "sqs", operation: "DeleteQueue", params: { QueueUrl: queue.url }, port, region })}
      onConfirm={async () => {
        await del.mutateAsync(queue.url)
        onDeleted?.()
      }}
    />
  )
}

export function PurgeQueueDialog({ queue, onClose, onPurged }: { queue: { name: string; url: string } | null; onClose: () => void; onPurged?: () => void }) {
  const { port, region } = useAws()
  const purge = usePurgeQueue()
  if (!queue) return null
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Purge queue"
      description={`This removes every message from “${queue.name}” (including ones currently in flight). The queue itself stays. Real SQS allows one purge per queue every 60 seconds.`}
      confirmLabel="Purge queue"
      destructive
      cli={toCliCommand({ service: "sqs", operation: "PurgeQueue", params: { QueueUrl: queue.url }, port, region })}
      onConfirm={async () => {
        await purge.mutateAsync(queue.url)
        onPurged?.()
      }}
    />
  )
}
