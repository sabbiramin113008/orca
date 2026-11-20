import { QueryClient } from "@tanstack/react-query"
import { createRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Errors are shown, not retried silently (gotcha 7). Emulator data is cheap to refetch.
      retry: false,
      refetchOnWindowFocus: true,
      staleTime: 5_000,
    },
  },
})

export const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent", scrollRestoration: true })

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
