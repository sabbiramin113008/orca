import { useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"
import { useBucketObjectCount, useCreateBucket, useDeleteBucket } from "@/features/s3/api"
import { bucketLocation, isValidBucketName, validateBucketName } from "@/features/s3/validate"

export function CreateBucketDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <CreateBody onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function CreateBody({ onClose }: { onClose: () => void }) {
  const { port, region } = useAws()
  const create = useCreateBucket()
  const [name, setName] = useState("")
  const hint = validateBucketName(name)
  const valid = isValidBucketName(name)

  return (
    <DialogContent>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) create.mutate(name, { onSuccess: onClose })
        }}
      >
        <DialogHeader>
          <DialogTitle>Create bucket</DialogTitle>
          <DialogDescription>Buckets are created in {region}.</DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-1.5 text-sm">
          Bucket name
          <Input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              create.reset()
            }}
            autoComplete="off"
            spellCheck={false}
            className="mono"
            aria-invalid={hint !== null}
            aria-describedby="bucket-hint"
          />
          <span id="bucket-hint" className="min-h-4 text-xs text-muted-foreground">
            {hint ?? "3 to 63 characters: lowercase letters, digits, dots and hyphens."}
          </span>
        </label>
        <CliPreview command={toCliCommand({ service: "s3", operation: "CreateBucket", params: { Bucket: name || "BUCKET_NAME", ...bucketLocation(region) }, port, region })} />
        {create.error && <ErrorState compact error={create.error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" disabled={!valid || create.isPending}>Create bucket</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Deleting needs an empty bucket (§5.2): if it has objects, say how many and why it cannot be deleted. */
export function DeleteBucketDialog({ bucket, onClose }: { bucket: string | null; onClose: () => void }) {
  const { port, region } = useAws()
  const del = useDeleteBucket()
  const count = useBucketObjectCount(bucket ?? "", bucket !== null)
  if (bucket === null) return null

  const cli = toCliCommand({ service: "s3", operation: "DeleteBucket", params: { Bucket: bucket }, port, region })

  if (count.isLoading || count.error || (count.data && count.data.count > 0)) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete bucket</DialogTitle>
            <DialogDescription>
              {count.isLoading
                ? "Checking whether the bucket is empty…"
                : count.data
                  ? `“${bucket}” cannot be deleted because it contains ${count.data.count}${count.data.more ? "+" : ""} object${count.data.count === 1 ? "" : "s"}. Delete the objects first.`
                  : `Could not check whether “${bucket}” is empty.`}
            </DialogDescription>
          </DialogHeader>
          {count.isLoading && <Skeleton className="h-4 w-1/2" />}
          {count.error && <ErrorState compact error={count.error} onRetry={() => void count.refetch()} />}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Delete bucket"
      description={`This permanently deletes the empty bucket “${bucket}”. It cannot be undone.`}
      confirmLabel="Delete bucket"
      destructive
      confirmText={bucket}
      cli={cli}
      onConfirm={async () => {
        await del.mutateAsync(bucket)
      }}
    />
  )
}
