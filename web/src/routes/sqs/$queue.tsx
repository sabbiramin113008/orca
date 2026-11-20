import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { QueuePage } from "@/features/sqs/QueuePage"

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)

export const Route = createFileRoute("/sqs/$queue")({
  validateSearch: (s: Record<string, unknown>): { q?: string } => ({ ...(str(s["q"]) ? { q: str(s["q"])! } : {}) }),
  component: Page,
})

function Page() {
  const { queue } = Route.useParams()
  const { q = "" } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <QueuePage
      key={queue}
      queue={queue}
      filter={q}
      onFilterChange={(v) => void navigate({ search: (prev) => ({ ...prev, q: v || undefined }), replace: true })}
      onDeleted={() => void navigate({ to: "/sqs", search: (prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) }) })}
    />
  )
}
