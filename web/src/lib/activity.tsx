import { createContext, useContext, useEffect, useState } from "react"

/** Mirrors `ActivityEntry` in server/src/activity.ts. */
export interface ActivityEntry {
  id: number
  time: string
  instance: number
  service: string
  operation: string
  method: string
  path: string
  status: number
  durationMs: number
  /** Present when Orca itself failed or blocked the request. */
  error?: string
}

const CAP = 500

export interface ActivityState {
  /** Oldest first. */
  entries: ActivityEntry[]
  connected: boolean
}

/** Live feed of proxied requests over SSE (§5.6). EventSource reconnects by itself and replays a snapshot. */
export function useActivityStream(): ActivityState {
  const [state, setState] = useState<ActivityState>({ entries: [], connected: false })

  useEffect(() => {
    const es = new EventSource("/api/activity/stream")
    es.onopen = () => setState((s) => ({ ...s, connected: true }))
    es.onerror = () => setState((s) => ({ ...s, connected: false }))
    es.addEventListener("snapshot", (e) => {
      setState({ entries: JSON.parse((e as MessageEvent<string>).data) as ActivityEntry[], connected: true })
    })
    es.addEventListener("entry", (e) => {
      const entry = JSON.parse((e as MessageEvent<string>).data) as ActivityEntry
      setState((s) => ({ ...s, entries: [...s.entries, entry].slice(-CAP) }))
    })
    return () => es.close()
  }, [])

  return state
}

export const ActivityContext = createContext<ActivityState>({ entries: [], connected: false })
export const useActivity = () => useContext(ActivityContext)
