import { getClients, type Clients } from "@/lib/aws"
import { useInstanceContext } from "@/lib/instance"

/**
 * Every cached AWS result is keyed `['aws', <port>, <region>, <service>, ...]`, so a restart of one emulator
 * can drop exactly its data (see `useRestartWatcher`), and each region keeps its own cache.
 */
export const awsKey = (port: number, region: string, ...rest: readonly unknown[]) => ["aws", port, region, ...rest] as const

/** SDK clients for the selected instance and region. The shell only renders service pages when one is selected. */
export function useAws(): { port: number; region: string; clients: Clients; readOnly: boolean } {
  const { selected, region, meta } = useInstanceContext()
  if (!selected) throw new Error("useAws needs a selected instance")
  return { port: selected.port, region, clients: getClients(selected.port, region), readOnly: meta?.readOnly ?? false }
}
