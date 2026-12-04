import { Link } from "@tanstack/react-router"
import type { FunctionConfiguration } from "@aws-sdk/client-lambda"
import type { ColumnDef } from "@tanstack/react-table"
import { RotateCw } from "lucide-react"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { useFunctions } from "@/features/lambda/api"
import { isActive } from "@/features/lambda/util"
import { formatBytes } from "@/lib/format"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

export function StateText({ state }: { state: string | undefined }) {
  // Amber only for "not ready yet" (§6.2.1).
  return <span className={`mono text-xs ${isActive(state) ? "text-muted-foreground" : "text-warning"}`}>{state ?? "-"}</span>
}

const columns: ColumnDef<FunctionConfiguration, unknown>[] = [
  {
    accessorKey: "FunctionName",
    header: "Name",
    meta: { width: "minmax(200px, 3fr)" },
    cell: ({ row }) => (
      <span className="flex items-center gap-1">
        <Link to="/lambda/$name" params={{ name: row.original.FunctionName ?? "" }} search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="mono truncate text-link hover:underline">
          {row.original.FunctionName}
        </Link>
        <CopyButton value={row.original.FunctionArn ?? ""} label="Copy function ARN" />
      </span>
    ),
  },
  { accessorKey: "Runtime", header: "Runtime", meta: { width: "120px" }, cell: ({ row }) => <span className="mono text-xs">{row.original.Runtime ?? row.original.PackageType ?? "-"}</span> },
  { accessorKey: "State", header: "State", meta: { width: "100px" }, cell: ({ row }) => <StateText state={row.original.State} /> },
  { accessorKey: "Handler", header: "Handler", meta: { width: "minmax(120px, 1.5fr)" }, cell: ({ row }) => <span className="mono text-xs">{row.original.Handler ?? "-"}</span> },
  { accessorKey: "MemorySize", header: "Memory", meta: { width: "90px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.MemorySize ? `${row.original.MemorySize} MB` : "-"}</span> },
  { accessorKey: "Timeout", header: "Timeout", meta: { width: "80px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.Timeout !== undefined ? `${row.original.Timeout} s` : "-"}</span> },
  { accessorKey: "CodeSize", header: "Code", meta: { width: "80px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{formatBytes(row.original.CodeSize)}</span> },
  { accessorKey: "LastModified", header: "Last modified", meta: { width: "200px" }, cell: ({ row }) => <span className="mono text-xs text-muted-foreground">{row.original.LastModified ? new Date(row.original.LastModified).toLocaleString() : "-"}</span> },
]

export function FunctionsPage() {
  const { port, region } = useAws()
  const fns = useFunctions()
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <h1 className="text-base font-medium">Lambda functions</h1>
        <span className="text-xs text-muted-foreground">{region} · Orca views and invokes functions; it does not deploy them</span>
      </div>
      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel="Lambda functions"
          columns={columns}
          data={fns.data}
          isLoading={fns.isLoading}
          error={fns.error}
          onRetry={() => void fns.refetch()}
          getRowId={(f) => f.FunctionArn ?? f.FunctionName ?? ""}
          filterPlaceholder="Filter functions"
          empty={{
            title: "No functions yet",
            description: "Deploy a function with the AWS CLI or your infrastructure tool. Orca does not create or update functions.",
            cli: toCliCommand({ service: "lambda", operation: "CreateFunction", port, region, params: { FunctionName: "FUNCTION_NAME", Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/ROLE", Handler: "index.handler", ZipFile: "fileb://function.zip" } }),
          }}
          toolbar={<Button variant="outline" size="sm" onClick={() => void fns.refetch()} disabled={fns.isFetching} aria-label="Refresh functions"><RotateCw className={fns.isFetching ? "animate-spin" : ""} /></Button>}
        />
      </div>
    </div>
  )
}
