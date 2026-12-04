export type InstanceStatus = "running" | "starting" | "stopped"

export interface Instance {
  port: number
  status: InstanceStatus
  /** Increments every time the emulator restarts; used to clear cached resources. */
  generation: number
  endpoint: string
  /** The region in the emulator's config file: the default until the user picks another. */
  region: string
}

export interface Meta {
  version: string
  readOnly: boolean
  emulatorDir?: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } })
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`
    try {
      const body = (await res.json()) as { message?: string }
      if (body.message) message = body.message
    } catch {
      /* keep the status line */
    }
    throw new ApiError(res.status, message)
  }
  return (await res.json()) as T
}

export async function fetchInstances(): Promise<Instance[]> {
  return (await getJson<{ instances: Instance[] }>("/api/instances")).instances
}

export function fetchMeta(): Promise<Meta> {
  return getJson<Meta>("/api/meta")
}
