import { createFileRoute } from "@tanstack/react-router"
import { ServicePlaceholder } from "@/features/ServicePlaceholder"
import { SERVICES } from "@/lib/services"

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)

export const Route = createFileRoute("/dynamodb/$table")({
  // Filters live in the URL so any view can be bookmarked or pasted into a bug report (§6.2.7).
  validateSearch: (s: Record<string, unknown>): { q?: string } => ({ ...(str(s.q) ? { q: str(s.q)! } : {}) }),
  component: Page,
})

function Page() {
  const { table } = Route.useParams()
  return <ServicePlaceholder service={SERVICES[1]!} resource={table} />
}
