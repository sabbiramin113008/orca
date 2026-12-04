import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router"
import { render } from "@testing-library/react"
import type { ReactElement } from "react"
import { InstanceContext, type InstanceContextValue } from "@/lib/instance"

export interface RenderOptions {
  readOnly?: boolean
  port?: number
  region?: string
  /** Extra child route (e.g. "/s3/$bucket") so links have somewhere to go. */
  extraRoutes?: { path: string; element: ReactElement }[]
  path?: string
}

/** Renders a page inside the pieces the shell normally provides: query client, instance context, router. */
export function renderPage(ui: ReactElement, { readOnly = false, port = 9297, region = "us-east-1", extraRoutes = [], path = "/s3" }: RenderOptions = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({ getParentRoute: () => root, path, component: () => ui })
  const extras = extraRoutes.map((r) => createRoute({ getParentRoute: () => root, path: r.path, component: () => r.element }))
  const router = createRouter({ routeTree: root.addChildren([page, ...extras]), history: createMemoryHistory({ initialEntries: [path] }) })
  const ctx: InstanceContextValue = {
    instances: [{ port, status: "running", generation: 1, endpoint: `https://127.0.0.1:${port}`, region: "us-east-1" }],
    selected: { port, status: "running", generation: 1, endpoint: `https://127.0.0.1:${port}`, region: "us-east-1" },
    region,
    isLoading: false,
    error: null,
    refetch: () => {},
    meta: { version: "0.0.0", readOnly },
  }
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <InstanceContext.Provider value={ctx}>
        {/* The test router has its own type registration, so the cast keeps the app's strict route types out of tests. */}
        <RouterProvider router={router as never} />
      </InstanceContext.Provider>
    </QueryClientProvider>,
  )
  return { ...utils, queryClient, router }
}
