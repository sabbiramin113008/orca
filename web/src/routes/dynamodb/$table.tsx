import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { TablePage } from "@/features/dynamodb/TablePage"
import { SORT_OPS, type SortOp } from "@/features/dynamodb/keys"

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)
const OPS = new Set<string>(SORT_OPS.map((o) => o.value))

export const Route = createFileRoute("/dynamodb/$table")({
  // Read mode, the query and the filter live in the URL so any view can be bookmarked or pasted into a bug report (§6.2.7).
  validateSearch: (s: Record<string, unknown>): { mode?: "query"; pk?: string; op?: SortOp; sk?: string; sk2?: string; q?: string } => ({
    ...(s["mode"] === "query" ? { mode: "query" as const } : {}),
    ...(str(s["pk"]) ? { pk: str(s["pk"])! } : {}),
    ...(typeof s["op"] === "string" && OPS.has(s["op"]) ? { op: s["op"] as SortOp } : {}),
    ...(str(s["sk"]) ? { sk: str(s["sk"])! } : {}),
    ...(str(s["sk2"]) ? { sk2: str(s["sk2"])! } : {}),
    ...(str(s["q"]) ? { q: str(s["q"])! } : {}),
  }),
  component: Page,
})

function Page() {
  const { table } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <TablePage
      key={table}
      table={table}
      search={search}
      onSearchChange={(patch) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: "q" in patch })}
      onDeleted={() => void navigate({ to: "/dynamodb", search: (prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) }) })}
    />
  )
}
