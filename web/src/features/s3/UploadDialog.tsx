import { Check, CircleAlert, Loader2, Upload } from "lucide-react"
import { useRef, useState, type DragEvent } from "react"
import { CliPreview } from "@/components/CliPreview"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { toCliCommand } from "@/lib/cli"
import { parseAwsError } from "@/lib/awsError"
import { useAws } from "@/lib/queries"
import { useInvalidateObjects, usePutObject, type UploadItem } from "@/features/s3/objects-api"
import { formatBytes, keyFor } from "@/features/s3/objects-util"

const CONCURRENCY = 3
let nextId = 1

/** Upload one or more files into the current folder (§5.2). `initial` is null while the dialog is closed. */
export function UploadDialog({ bucket, prefix, initial, onClose }: { bucket: string; prefix: string; initial: File[] | null; onClose: () => void }) {
  return (
    <Dialog open={initial !== null} onOpenChange={(o) => !o && onClose()}>
      {initial !== null && <Body bucket={bucket} prefix={prefix} initial={initial} onClose={onClose} />}
    </Dialog>
  )
}

function Body({ bucket, prefix, initial, onClose }: { bucket: string; prefix: string; initial: File[]; onClose: () => void }) {
  const { port, region } = useAws()
  const put = usePutObject(bucket)
  const refresh = useInvalidateObjects(bucket, prefix)
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [running, setRunning] = useState(false)
  const [items, setItems] = useState<UploadItem[]>(() => initial.map((file) => ({ id: nextId++, file, key: keyFor(prefix, file.name), status: "queued" })))

  const add = (files: FileList | File[]) =>
    setItems((cur) => [...cur, ...Array.from(files).map((file) => ({ id: nextId++, file, key: keyFor(prefix, file.name), status: "queued" as const }))])
  const patch = (id: number, p: Partial<UploadItem>) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...p } : i)))

  async function start() {
    setRunning(true)
    const queue = items.filter((i) => i.status === "queued" || i.status === "error")
    let next = 0
    const worker = async () => {
      while (next < queue.length) {
        const item = queue[next++]!
        patch(item.id, { status: "uploading" })
        try {
          await put(item.file, item.key)
          patch(item.id, { status: "done" })
        } catch (e) {
          patch(item.id, { status: "error", error: e })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
    setRunning(false)
    await refresh()
  }

  const pending = items.filter((i) => i.status === "queued" || i.status === "error").length
  const allDone = items.length > 0 && items.every((i) => i.status === "done")
  const cli = items
    .map((i) => toCliCommand({ service: "s3", operation: "PutObject", params: { Bucket: bucket, Key: i.key, Body: `./${i.file.name}` }, port, region }))
    .join("\n")

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files.length) add(e.dataTransfer.files)
  }

  return (
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Upload to {bucket}/{prefix}</DialogTitle>
        <DialogDescription>Files with the same name replace the existing object.</DialogDescription>
      </DialogHeader>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center text-sm ${dragging ? "border-primary bg-accent" : ""}`}
      >
        <span className="text-muted-foreground">Drop more files here, or</span>
        <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()} disabled={running}>
          <Upload /> Choose files
        </Button>
        <input ref={picker} type="file" multiple hidden data-testid="file-input" onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = "" }} />
      </div>

      <ul className="max-h-56 divide-y overflow-auto rounded-md border text-sm" aria-label="Files to upload">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-2 px-3 py-2">
            <span className="mt-0.5 w-4 shrink-0">
              {i.status === "uploading" && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Uploading" />}
              {i.status === "done" && <Check className="size-4 text-success" aria-label="Uploaded" />}
              {i.status === "error" && <CircleAlert className="size-4 text-destructive" aria-label="Failed" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="mono block truncate text-xs">{i.key}</span>
              {i.status === "error" && (
                <span role="alert" className="block text-xs text-destructive">
                  {parseAwsError(i.error).code}: {parseAwsError(i.error).message}
                </span>
              )}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(i.file.size)}</span>
          </li>
        ))}
      </ul>

      <CliPreview command={cli} />

      <DialogFooter>
        {allDone ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={running}>Cancel</Button>
            <Button onClick={() => void start()} disabled={running || pending === 0}>
              {running ? "Uploading…" : `Upload ${pending} file${pending === 1 ? "" : "s"}`}
            </Button>
          </>
        )}
      </DialogFooter>
    </DialogContent>
  )
}
