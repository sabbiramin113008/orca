import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Plus, RotateCw, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { buildCreateTable } from "@/features/dynamodb/keys"
import { useTables, type TableRow } from "@/features/dynamodb/api"
import { CreateTableDialog, DeleteTableDialog } from "@/features/dynamodb/TableDialogs"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

const keyText = (k: { name: string; type: string } | undefined) => (k ? `${k.name} (${k.type})` : "")

export function StatusText({ status }: { status: string | undefined }) {
  // Amber only for "not ready yet" (§6.2.1); a settled table is plain text.
  const pending = status !== undefined && status !== "ACTIVE"
  return <span className={`mono text-xs ${pending ? "text-warning" : "text-muted-foreground"}`}>{status ?? "-"}</span>
}

export function TablesPage() {
  const { port, region, readOnly } = useAws()
  const tables = useTables()
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const columns = useMemo<ColumnDef<TableRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        meta: { width: "minmax(200px, 3fr)" },
        cell: ({ row }) => (
          <span className="flex items-center gap-1">
            <Link to="/dynamodb/$table" params={{ table: row.original.name }} search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="mono truncate text-link hover:underline">
              {row.original.name}
            </Link>
            <CopyButton value={row.original.name} label="Copy table name" />
          </span>
        ),
      },
      { accessorKey: "status", header: "Status", meta: { width: "110px" }, cell: ({ row }) => <StatusText status={row.original.status} /> },
      { id: "pk", accessorFn: (r) => r.pk?.name ?? "", header: "Partition key", meta: { width: "minmax(120px, 1.5fr)" }, cell: ({ row }) => <span className="mono text-xs">{keyText(row.original.pk)}</span> },
      { id: "sk", accessorFn: (r) => r.sk?.name ?? "", header: "Sort key", meta: { width: "minmax(120px, 1.5fr)" }, cell: ({ row }) => <span className="mono text-xs">{keyText(row.original.sk)}</span> },
      { id: "items", accessorFn: (r) => r.items ?? -1, header: "Items", meta: { width: "80px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.items ?? "-"}</span> },
      { accessorKey: "billing", header: "Billing", meta: { width: "130px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.billing ?? "-"}</span> },
      ...(readOnly
        ? []
        : [
            {
              id: "actions",
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { width: "44px" },
              cell: ({ row }) => (
                <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-destructive" aria-label={`Delete table ${row.original.name}`} onClick={() => setDeleting(row.original.name)}>
                  <Trash2 />
                </Button>
              ),
            } satisfies ColumnDef<TableRow, unknown>,
          ]),
    ],
    [readOnly],
  )

  const createCli = toCliCommand({ service: "dynamodb", operation: "CreateTable", port, region, params: buildCreateTable({ name: "TABLE_NAME", pk: { name: "PK", type: "S" } }) as unknown as Record<string, unknown> })

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <h1 className="text-base font-medium">DynamoDB tables</h1>
        <span className="text-xs text-muted-foreground">{region}</span>
      </div>
      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel="DynamoDB tables"
          columns={columns}
          data={tables.data}
          isLoading={tables.isLoading}
          error={tables.error}
          onRetry={() => void tables.refetch()}
          getRowId={(r) => r.name}
          filterPlaceholder="Filter tables"
          empty={{
            title: "No tables yet",
            description: readOnly ? "Orca is in read-only mode, so tables cannot be created here." : "Create a table to start storing items.",
            ...(readOnly ? {} : { action: <Button onClick={() => setCreateOpen(true)}><Plus /> Create table</Button> }),
            cli: createCli,
          }}
          toolbar={
            <>
              <Button variant="outline" size="sm" onClick={() => void tables.refetch()} disabled={tables.isFetching} aria-label="Refresh tables">
                <RotateCw className={tables.isFetching ? "animate-spin" : ""} />
              </Button>
              {!readOnly && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus /> Create table
                </Button>
              )}
            </>
          }
        />
      </div>
      <CreateTableDialog open={createOpen} onOpenChange={setCreateOpen} />
      <DeleteTableDialog table={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}
