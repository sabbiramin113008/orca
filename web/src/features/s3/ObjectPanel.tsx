import { Download, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { CopyButton } from "@/components/CopyButton"
import { ErrorState } from "@/components/ErrorState"
import { JsonEditor } from "@/components/JsonEditor"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { parseAwsError } from "@/lib/awsError"
import { useDownload, useObjectInfo, usePreview } from "@/features/s3/objects-api"
import { formatBytes, PREVIEW_LIMIT, s3Uri } from "@/features/s3/objects-util"

/** Details, tags and preview for one object, with download and delete (§5.2). */
export function ObjectPanel({ bucket, objectKey, readOnly, onClose, onDelete }: { bucket: string; objectKey: string | null; readOnly: boolean; onClose: () => void; onDelete: (key: string) => void }) {
  return (
    <Dialog open={objectKey !== null} onOpenChange={(o) => !o && onClose()}>
      {objectKey !== null && <Body bucket={bucket} objectKey={objectKey} readOnly={readOnly} onDelete={onDelete} />}
    </Dialog>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="min-w-0 break-words text-muted-foreground">{label}</dt>
      <dd className="mono min-w-0 break-all text-xs leading-5">{children}</dd>
    </>
  )
}

function Body({ bucket, objectKey, readOnly, onDelete }: { bucket: string; objectKey: string; readOnly: boolean; onDelete: (key: string) => void }) {
  const { head, tags } = useObjectInfo(bucket, objectKey)
  const info = head.data
  const preview = usePreview(bucket, objectKey, info?.contentType, info?.size, head.isSuccess)
  const download = useDownload()

  return (
    <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle className="mono break-all pr-6 text-base">{objectKey}</DialogTitle>
        <DialogDescription className="flex items-center gap-1">
          <span className="mono text-xs">{s3Uri(bucket, objectKey)}</span>
          <CopyButton value={s3Uri(bucket, objectKey)} label="Copy S3 URI" />
          <CopyButton value={objectKey} label="Copy key" />
        </DialogDescription>
      </DialogHeader>

      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={download.isPending}
          onClick={() =>
            download.mutate({ bucket, key: objectKey }, { onError: (e) => toast.error(`Download failed: ${parseAwsError(e).code}: ${parseAwsError(e).message}`) })
          }
        >
          <Download /> Download
        </Button>
        {!readOnly && (
          <Button variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(objectKey)}>
            <Trash2 /> Delete
          </Button>
        )}
      </div>

      <section aria-label="Metadata">
        <h3 className="mb-2 text-sm font-medium">Metadata</h3>
        {head.isLoading && <Skeleton className="h-16 w-full" />}
        {head.error && <ErrorState compact error={head.error} onRetry={() => void head.refetch()} />}
        {info && (
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <Row label="Size">{formatBytes(info.size)} ({info.size ?? 0} bytes)</Row>
            <Row label="Content type">{info.contentType ?? "-"}</Row>
            <Row label="Last modified">{info.modified?.toLocaleString() ?? "-"}</Row>
            <Row label="ETag">{info.etag ?? "-"}</Row>
            <Row label="Storage class">{info.storageClass ?? "STANDARD"}</Row>
            {Object.entries(info.metadata).map(([k, v]) => (
              <Row key={k} label={`x-amz-meta-${k}`}>{v}</Row>
            ))}
          </dl>
        )}
      </section>

      <section aria-label="Tags">
        <h3 className="mb-2 text-sm font-medium">Tags</h3>
        {tags.isLoading && <Skeleton className="h-5 w-40" />}
        {tags.error && <ErrorState compact error={tags.error} onRetry={() => void tags.refetch()} />}
        {tags.data && (tags.data.length === 0 ? <p className="text-sm text-muted-foreground">No tags.</p> : (
          <ul className="flex flex-wrap gap-1.5">
            {tags.data.map((t) => <li key={t.Key} className="mono rounded border px-1.5 py-0.5 text-xs">{t.Key}={t.Value}</li>)}
          </ul>
        ))}
      </section>

      <section aria-label="Preview">
        <h3 className="mb-2 text-sm font-medium">Preview</h3>
        {(head.isLoading || preview.isLoading) && <Skeleton className="h-32 w-full" />}
        {preview.error && <ErrorState compact error={preview.error} onRetry={() => void preview.refetch()} />}
        {preview.data?.kind === "none" && (
          <p className="text-sm text-muted-foreground">
            {preview.data.reason === "too-large" ? `Too large to preview (limit ${formatBytes(PREVIEW_LIMIT)}). Download it instead.` : "No preview for this file type."}
          </p>
        )}
        {preview.data?.kind === "image" && <img src={preview.data.dataUrl} alt={objectKey} className="max-h-96 max-w-full rounded border object-contain" />}
        {preview.data?.kind === "json" && <JsonEditor value={preview.data.text} readOnly height="300px" ariaLabel="JSON preview" />}
        {preview.data?.kind === "text" && <pre tabIndex={0} className="mono max-h-80 overflow-auto whitespace-pre-wrap break-words rounded border bg-muted/40 p-3 text-xs" aria-label="Text preview">{preview.data.text}</pre>}
      </section>
    </DialogContent>
  )
}
