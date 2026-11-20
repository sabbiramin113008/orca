import { getClients, type Clients } from "@/lib/aws"
import { useInstanceContext } from "@/lib/instance"

/**
 * Every cached AWS result is keyed `['aws', <port>, <service>, ...]`, so a restart of one emulator can
 * drop exactly its data (see `useRestartWatcher`).
 */
export const awsKey = (port: number, ...rest: readonly unknown[]) => ["aws", port, ...rest] as const

/** SDK clients for the selected instance. The shell only renders service pages when one is selected. */
export function useAws(): { port: number; clients: Clients; readOnly: boolean } {
  const { selected, meta } = useInstanceContext()
  if (!selected) throw new Error("useAws needs a selected instance")
  return { port: selected.port, clients: getClients(selected.port), readOnly: meta?.readOnly ?? false }
}

