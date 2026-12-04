import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useContext, useEffect, useRef } from "react"
import { toast } from "sonner"
import { fetchInstances, fetchMeta, type Instance, type Meta } from "@/lib/api"

export const INSTANCES_KEY = ["instances"] as const

/** Instances are polled every 3 s, the same cadence as the server's health check (§4.5). */
export function useInstancesQuery() {
  return useQuery({ queryKey: INSTANCES_KEY, queryFn: fetchInstances, refetchInterval: 3000, retry: false })
}

export function useMetaQuery() {
  return useQuery({ queryKey: ["meta"], queryFn: fetchMeta, staleTime: Infinity, retry: false })
}

export interface InstanceContextValue {
  instances: Instance[]
  selected: Instance | undefined
  /** The region in use: the `region` URL parameter, else the instance's configured region. */
  region: string
  isLoading: boolean
  error: unknown
  refetch: () => void
  meta: Meta | undefined
}

export const InstanceContext = createContext<InstanceContextValue | null>(null)

export function useInstanceContext(): InstanceContextValue {
  const v = useContext(InstanceContext)
  if (!v) throw new Error("useInstanceContext must be used inside the shell")
  return v
}

/** Ports whose `generation` went up since `prev`: those emulators restarted and lost their state. */
export function detectRestarts(prev: ReadonlyMap<number, number>, instances: readonly Instance[]): number[] {
  return instances.filter((i) => {
    const before = prev.get(i.port)
    return before !== undefined && i.generation > before
  }).map((i) => i.port)
}

/**
 * Everything cached for an instance is in memory on the emulator, so a restart invalidates all of it
 * (gotcha 5): drop the cached data and say so, instead of showing stale resources.
 */
export function useRestartWatcher(instances: Instance[] | undefined): void {
  const queryClient = useQueryClient()
  const seen = useRef(new Map<number, number>())

  useEffect(() => {
    if (!instances) return
    for (const port of detectRestarts(seen.current, instances)) {
      void queryClient.resetQueries({ queryKey: ["aws", port] })
      toast.warning(`Emulator on :${port} restarted. Its resources were cleared.`)
    }
    for (const i of instances) seen.current.set(i.port, i.generation)
  }, [instances, queryClient])
}
