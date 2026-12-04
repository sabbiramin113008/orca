import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Instance } from "./api"
import { detectRestarts, useRestartWatcher } from "./instance"

const warning = vi.fn()
vi.mock("sonner", () => ({ toast: { warning: (m: string) => warning(m) } }))

const inst = (port: number, generation: number, status: Instance["status"] = "running"): Instance => ({ port, generation, status, endpoint: `https://127.0.0.1:${port}`, region: "us-east-1" })

describe("detectRestarts", () => {
  it("reports only ports whose generation increased", () => {
    const prev = new Map([[9297, 1], [9300, 2]])
    expect(detectRestarts(prev, [inst(9297, 2), inst(9300, 2), inst(9400, 1)])).toEqual([9297])
  })
  it("ignores first sightings and unchanged generations", () => {
    expect(detectRestarts(new Map(), [inst(9297, 5)])).toEqual([])
  })
})

describe("useRestartWatcher", () => {
  beforeEach(() => warning.mockClear())
  const setup = () => {
    const qc = new QueryClient()
    const reset = vi.spyOn(qc, "resetQueries")
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    return { qc, reset, wrapper }
  }

  it("clears that instance's cached data and says so when it restarts", () => {
    const { reset, wrapper } = setup()
    const { rerender } = renderHook(({ list }) => useRestartWatcher(list), { wrapper, initialProps: { list: [inst(9297, 1)] as Instance[] | undefined } })
    expect(warning).not.toHaveBeenCalled()
    rerender({ list: [inst(9297, 1)] })
    expect(warning).not.toHaveBeenCalled()
    rerender({ list: [inst(9297, 2)] })
    expect(warning).toHaveBeenCalledWith("Emulator on :9297 restarted. Its resources were cleared.")
    expect(reset).toHaveBeenCalledWith({ queryKey: ["aws", 9297] })
  })

  it("a stop followed by a start (port vanishes, returns with a higher generation) also counts", () => {
    const { reset, wrapper } = setup()
    const { rerender } = renderHook(({ list }) => useRestartWatcher(list), { wrapper, initialProps: { list: [inst(9297, 1)] as Instance[] | undefined } })
    rerender({ list: [] })
    expect(warning).not.toHaveBeenCalled()
    rerender({ list: [inst(9297, 2)] })
    expect(warning).toHaveBeenCalledOnce()
    expect(reset).toHaveBeenCalledOnce()
  })

  it("does nothing while instances are still loading, and leaves other instances alone", () => {
    const { reset, wrapper } = setup()
    const { rerender } = renderHook(({ list }) => useRestartWatcher(list), { wrapper, initialProps: { list: undefined as Instance[] | undefined } })
    rerender({ list: [inst(9297, 1), inst(9300, 1)] })
    rerender({ list: [inst(9297, 1), inst(9300, 2)] })
    expect(reset).toHaveBeenCalledOnce()
    expect(reset).toHaveBeenCalledWith({ queryKey: ["aws", 9300] })
  })
})
