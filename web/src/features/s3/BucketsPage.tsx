import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Plus, RotateCw, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"
import { useBuckets, type BucketRow } from "@/features/s3/api"
import { bucketLocation } from "@/features/s3/validate"
import { CreateBucketDialog, DeleteBucketDialog } from "@/features/s3/BucketDialogs"

export function BucketsPage() {
  const { port, region, readOnly } = useAws()
  const buckets = useBuckets()
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const columns = useMemo<ColumnDef<BucketRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        meta: { width: "minmax(220px, 3fr)" },
        cell: ({ row }) => (
          <span className="flex items-center gap-1">
            <Link
              to="/s3/$bucket"
              params={{ bucket: row.original.name }}
              search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })}
              className="mono truncate text-link hover:underline"
            >
              {row.original.name}
            </Link>
            <CopyButton value={row.original.name} label="Copy bucket name" />
          </span>
        ),
      },
      {
        accessorKey: "created",
        header: "Created",
        meta: { width: "200px" },
        sortingFn: "datetime",
        cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.created?.toLocaleString() ?? "-"}</span>,
      },
      ...(readOnly
        ? []
        : [
            {
              id: "actions",
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { width: "44px" },
              cell: ({ row }) => (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={`Delete bucket ${row.original.name}`}
                  onClick={() => setDeleting(row.original.name)}
                >
                  <Trash2 />
                </Button>
              ),
            } satisfies ColumnDef<BucketRow, unknown>,
          ]),
    ],
    [readOnly],
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <h1 className="text-base font-medium">S3 buckets</h1>
        <span className="text-xs text-muted-foreground">{region}</span>
      </div>
      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel="S3 buckets"
          columns={columns}
          data={buckets.data}
          isLoading={buckets.isLoading}
          error={buckets.error}
          onRetry={() => void buckets.refetch()}
          getRowId={(r) => r.name}
          filterPlaceholder="Filter buckets"
          empty={{
            title: "No buckets yet",
            description: readOnly ? "Orca is in read-only mode, so buckets cannot be created here." : "Create a bucket to start storing objects.",
            ...(readOnly ? {} : { action: <Button onClick={() => setCreateOpen(true)}><Plus /> Create bucket</Button> }),
            cli: toCliCommand({ service: "s3", operation: "CreateBucket", params: { Bucket: "BUCKET_NAME", ...bucketLocation(region) }, port, region }),
          }}
          toolbar={
            <>
              <Button variant="outline" size="sm" onClick={() => void buckets.refetch()} disabled={buckets.isFetching} aria-label="Refresh buckets">
                <RotateCw className={buckets.isFetching ? "animate-spin" : ""} />
              </Button>
              {!readOnly && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus /> Create bucket
                </Button>
              )}
            </>
          }
        />
      </div>
      <CreateBucketDialog open={createOpen} onOpenChange={setCreateOpen} />
      <DeleteBucketDialog bucket={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}
