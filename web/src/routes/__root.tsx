import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext } from "@tanstack/react-router"
import { Shell } from "@/components/shell/Shell"

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  // The selected emulator instance is part of every URL (§6.2.7).
  validateSearch: (s: Record<string, unknown>): { instance?: number } => {
    const n = Number(s["instance"])
    return Number.isInteger(n) && n > 0 && n < 65536 ? { instance: n } : {}
  },
  component: RootComponent,
})

function RootComponent() {
  const { instance } = Route.useSearch()
  return <Shell instanceParam={instance} />
}
