import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { ObjectsPage } from "@/features/s3/ObjectsPage"

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)

export const Route = createFileRoute("/s3/$bucket")({
  // The folder and the filter live in the URL so any view can be bookmarked or pasted into a bug report (§6.2.7).
  validateSearch: (s: Record<string, unknown>): { prefix?: string; q?: string } => ({
    ...(str(s["prefix"]) ? { prefix: str(s["prefix"])! } : {}),
    ...(str(s["q"]) ? { q: str(s["q"])! } : {}),
  }),
  component: Page,
})

function Page() {
  const { bucket } = Route.useParams()
  const { prefix = "", q = "" } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <ObjectsPage
      key={bucket}
      bucket={bucket}
      prefix={prefix}
      filter={q}
      onPrefixChange={(p) => void navigate({ search: (prev) => ({ ...prev, prefix: p || undefined, q: undefined }) })}
      onFilterChange={(v) => void navigate({ search: (prev) => ({ ...prev, q: v || undefined }), replace: true })}
    />
  )
}
