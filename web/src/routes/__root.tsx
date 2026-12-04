import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext } from "@tanstack/react-router"
import { REGION_PATTERN } from "@/lib/aws"
import { Shell } from "@/components/shell/Shell"

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  // The selected emulator instance is part of every URL (§6.2.7).
  // The region is optional: without it the instance's configured region is used.
  validateSearch: (s: Record<string, unknown>): { instance?: number; region?: string } => {
    const n = Number(s["instance"])
    const region = typeof s["region"] === "string" && REGION_PATTERN.test(s["region"]) ? s["region"] : undefined
    return { ...(Number.isInteger(n) && n > 0 && n < 65536 ? { instance: n } : {}), ...(region ? { region } : {}) }
  },
  component: RootComponent,
})

function RootComponent() {
  const { instance, region } = Route.useSearch()
  return <Shell instanceParam={instance} regionParam={region} />
}
