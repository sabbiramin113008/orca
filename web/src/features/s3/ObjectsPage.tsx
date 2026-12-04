import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ChevronRight, Download, File, Folder, RotateCw, Trash2, Upload } from "lucide-react"
import { useMemo, useRef, useState, type DragEvent } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { parseAwsError } from "@/lib/awsError"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"
import { ObjectPanel } from "@/features/s3/ObjectPanel"
import { UploadDialog } from "@/features/s3/UploadDialog"
import { sortRows, useDeleteObjects, useDownload, useObjects, type ObjectRow } from "@/features/s3/objects-api"
import { crumbs, formatBytes } from "@/features/s3/objects-util"

export interface ObjectsPageProps {
  bucket: string
  prefix: string
  filter: string
  onPrefixChange: (prefix: string) => void
  onFilterChange: (filter: string) => void
}

/** Objects in one bucket, browsed by prefix as folders (§5.2). Folder and filter live in the URL. */
export function ObjectsPage({ bucket, prefix, filter, onPrefixChange, onFilterChange }: ObjectsPageProps) {
  const { port, region, readOnly } = useAws()
  const objects = useObjects(bucket, prefix)
  const del = useDeleteObjects(bucket, prefix)
  const { mutate: downloadObject } = useDownload() // `mutate` is stable; the mutation object is not, and unstable column definitions remount the whole table
  const picker = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState<ObjectRow[]>([])
  const [deleteKeys, setDeleteKeys] = useState<string[] | null>(null)
  const [panelKey, setPanelKey] = useState<string | null>(null)
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null)
  const [dragDepth, setDragDepth] = useState(0)

  const rows = useMemo(() => sortRows(objects.data?.pages.flatMap((p) => p.rows) ?? []), [objects.data])

  const columns = useMemo<ColumnDef<ObjectRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        meta: { width: "minmax(240px, 4fr)" },
        cell: ({ row }) => {
          const r = row.original
          return (
            <span className="flex min-w-0 items-center gap-2">
              {r.kind === "folder" ? <Folder className="size-4 shrink-0 text-link" aria-hidden /> : <File className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
              <span className={`mono truncate ${r.kind === "folder" ? "text-link" : ""}`}>{r.name}{r.kind === "folder" ? "/" : ""}</span>
              <CopyButton value={r.key} label="Copy key" />
            </span>
          )
        },
      },
      { id: "size", accessorFn: (r) => r.size ?? -1, header: "Size", meta: { width: "100px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.kind === "folder" ? "" : formatBytes(row.original.size)}</span> },
      { id: "modified", accessorFn: (r) => r.modified?.getTime() ?? 0, header: "Last modified", meta: { width: "190px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.modified?.toLocaleString() ?? ""}</span> },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { width: "72px" },
        cell: ({ row }) =>
          row.original.kind === "folder" ? null : (
            <span className="flex justify-end gap-0.5">
              <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Download ${row.original.name}`}
                onClick={(e) => { e.stopPropagation(); downloadObject({ bucket, key: row.original.key }, { onError: (err) => toast.error(`Download failed: ${parseAwsError(err).code}: ${parseAwsError(err).message}`) }) }}>
                <Download />
              </Button>
              {!readOnly && (
                <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-destructive" aria-label={`Delete ${row.original.name}`}
                  onClick={(e) => { e.stopPropagation(); setDeleteKeys([row.original.key]) }}>
                  <Trash2 />
                </Button>
              )}
            </span>
          ),
      },
    ],
    [bucket, downloadObject, readOnly],
  )

  const dropProps = readOnly
    ? {}
    : {
        onDragEnter: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) setDragDepth((d) => d + 1) },
        onDragLeave: () => setDragDepth((d) => Math.max(0, d - 1)),
        onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault() },
        onDrop: (e: DragEvent) => {
          e.preventDefault()
          setDragDepth(0)
          if (e.dataTransfer.files.length) setUploadFiles(Array.from(e.dataTransfer.files))
        },
      }

  const folder = crumbs(prefix)
  const deleteCli = (keys: string[]) =>
    keys.length === 1
      ? toCliCommand({ service: "s3", operation: "DeleteObject", params: { Bucket: bucket, Key: keys[0] }, port, region })
      : toCliCommand({ service: "s3", operation: "DeleteObjects", params: { Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }, port, region })

  return (
    <div className="relative flex h-full flex-col" {...dropProps}>
      <h1 className="sr-only">Objects in {bucket}</h1>
      <div className="flex flex-wrap items-center gap-1 border-b px-4 py-3 text-sm">
        <nav aria-label="Folder path" className="flex min-w-0 flex-wrap items-center gap-1">
          <Link to="/s3" search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="text-muted-foreground hover:text-foreground">Buckets</Link>
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          <button type="button" className={`mono ${prefix ? "text-link hover:underline" : "font-medium"}`} onClick={() => onPrefixChange("")} aria-current={prefix ? undefined : "page"}>{bucket}</button>
          {folder.map((c, i) => (
            <span key={c.prefix} className="flex items-center gap-1">
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
              <button type="button" className={`mono ${i === folder.length - 1 ? "font-medium" : "text-link hover:underline"}`} onClick={() => onPrefixChange(c.prefix)} aria-current={i === folder.length - 1 ? "page" : undefined}>{c.label}</button>
            </span>
          ))}
        </nav>
        <CopyButton value={`s3://${bucket}/${prefix}`} label="Copy S3 URI" />
      </div>

      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel={`Objects in ${bucket}`}
          columns={columns}
          data={objects.isLoading || objects.error ? undefined : rows}
          isLoading={objects.isLoading}
          error={objects.error}
          onRetry={() => void objects.refetch()}
          getRowId={(r) => r.key}
          selectable={!readOnly}
          canSelect={(r) => r.kind === "object"}
          onSelectionChange={setSelected}
          onRowClick={(r) => (r.kind === "folder" ? onPrefixChange(r.key) : setPanelKey(r.key))}
          filter={filter}
          onFilterChange={onFilterChange}
          filterPlaceholder="Filter objects"
          empty={{
            title: prefix ? "This folder is empty" : "This bucket is empty",
            description: readOnly ? "Orca is in read-only mode, so nothing can be uploaded here." : "Upload files, or drag them onto this page.",
            ...(readOnly ? {} : { action: <Button onClick={() => picker.current?.click()}><Upload /> Upload files</Button> }),
            cli: toCliCommand({ service: "s3", operation: "PutObject", params: { Bucket: bucket, Key: `${prefix}FILE_NAME`, Body: "./FILE_NAME" }, port, region }),
          }}
          toolbar={
            <>
              {!readOnly && selected.length > 0 && (
                <Button variant="outline" size="sm" className="text-destructive" onClick={() => setDeleteKeys(selected.map((s) => s.key))}>
                  <Trash2 /> Delete {selected.length} selected
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => void objects.refetch()} disabled={objects.isFetching} aria-label="Refresh objects">
                <RotateCw className={objects.isFetching ? "animate-spin" : ""} />
              </Button>
              {!readOnly && (
                <Button size="sm" onClick={() => picker.current?.click()}>
                  <Upload /> Upload
                </Button>
              )}
            </>
          }
        />
      </div>

      {objects.hasNextPage && (
        <div className="flex justify-center border-t p-2">
          <Button variant="outline" size="sm" onClick={() => void objects.fetchNextPage()} disabled={objects.isFetchingNextPage}>
            {objects.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}

      <input ref={picker} type="file" multiple hidden data-testid="page-file-input" onChange={(e) => { if (e.target.files?.length) setUploadFiles(Array.from(e.target.files)); e.target.value = "" }} />

      {dragDepth > 0 && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-primary bg-background/80 text-sm font-medium" data-testid="drop-overlay">
          Drop files to upload to {bucket}/{prefix}
        </div>
      )}

      <UploadDialog bucket={bucket} prefix={prefix} initial={uploadFiles} onClose={() => setUploadFiles(null)} />
      <ObjectPanel bucket={bucket} objectKey={panelKey} readOnly={readOnly} onClose={() => setPanelKey(null)} onDelete={(k) => { setPanelKey(null); setDeleteKeys([k]) }} />
      <ConfirmDialog
        open={deleteKeys !== null}
        onOpenChange={(o) => !o && setDeleteKeys(null)}
        title={deleteKeys?.length === 1 ? "Delete object" : `Delete ${deleteKeys?.length ?? 0} objects`}
        description={deleteKeys?.length === 1 ? `This permanently deletes “${deleteKeys[0]}”. It cannot be undone.` : `This permanently deletes ${deleteKeys?.length ?? 0} objects. It cannot be undone.`}
        confirmLabel={deleteKeys?.length === 1 ? "Delete object" : "Delete objects"}
        destructive
        {...(deleteKeys ? { cli: deleteCli(deleteKeys) } : {})}
        onConfirm={async () => {
          await del.mutateAsync(deleteKeys!)
          setSelected([])
        }}
      />
    </div>
  )
}
