import type { ColumnDef } from "@tanstack/react-table"
import { X } from "lucide-react"
import { useMemo } from "react"
import { DataTable } from "@/components/DataTable"
import { Button } from "@/components/ui/button"
import { useActivity, type ActivityEntry } from "@/lib/activity"
import { cn } from "@/lib/utils"

const columns: ColumnDef<ActivityEntry, unknown>[] = [
  { accessorKey: "time", header: "Time", meta: { width: "92px" }, cell: ({ getValue }) => <span className="mono text-xs">{new Date(getValue() as string).toLocaleTimeString([], { hour12: false })}</span> },
  { accessorKey: "service", header: "Service", meta: { width: "90px" } },
  { accessorKey: "operation", header: "Operation", meta: { width: "minmax(160px, 2fr)" }, cell: ({ row }) => (
    <span className="mono text-xs" title={row.original.error}>{row.original.operation}{row.original.error ? "  (Orca)" : ""}</span>
  ) },
  { accessorKey: "status", header: "Status", meta: { width: "70px" }, cell: ({ getValue }) => {
    const s = getValue() as number
    return <span className={cn("mono text-xs", s >= 500 && "text-destructive", s >= 400 && s < 500 && "text-warning")}>{s}</span>
  } },
  { accessorKey: "durationMs", header: "Time (ms)", meta: { width: "80px" }, cell: ({ getValue }) => <span className="mono text-xs">{String(getValue())}</span> },
]

/** Every request Orca forwarded, newest first, so users can see the console does nothing hidden (§5.6). */
export function ActivityDrawer({ onClose }: { onClose: () => void }) {
  const { entries, connected } = useActivity()
  const rows = useMemo(() => [...entries].reverse(), [entries])
  return (
    <section id="activity-drawer" aria-label="Activity" className="flex h-64 shrink-0 flex-col border-t">
      <div className="flex h-8 items-center gap-2 border-b px-3 text-xs">
        <span className="font-medium">Activity</span>
        <span className="text-muted-foreground">{connected ? `last ${entries.length} requests` : "reconnecting…"}</span>
        <Button variant="ghost" size="icon-xs" className="ml-auto" onClick={onClose} aria-label="Close activity"><X /></Button>
      </div>
      <div className="min-h-0 flex-1">
        <DataTable
          ariaLabel="Activity"
          columns={columns}
          data={rows}
          getRowId={(r) => String(r.id)}
          filterPlaceholder="Filter activity"
          empty={{ title: "No requests yet", description: "Requests Orca sends to the emulator appear here." }}
          initialRect={{ width: 1000, height: 200 }}
        />
      </div>
    </section>
  )
}
