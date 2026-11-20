import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useActivityStream, type ActivityEntry } from "./activity"

type Listener = (e: MessageEvent<string>) => void
class FakeEventSource {
  static instances: FakeEventSource[] = []
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  listeners = new Map<string, Listener>()
  url: string
  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, l: Listener) { this.listeners.set(type, l) }
  close() { this.closed = true }
  emit(type: string, data: unknown) { this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent<string>) }
}
const entry = (id: number): ActivityEntry => ({ id, time: "2026-11-20T10:00:00Z", instance: 9297, service: "s3", operation: `Op${id}`, method: "GET", path: "/aws/", status: 200, durationMs: 3 })

beforeEach(() => { FakeEventSource.instances = []; vi.stubGlobal("EventSource", FakeEventSource) })
afterEach(() => vi.unstubAllGlobals())

describe("useActivityStream", () => {
  it("connects to the SSE endpoint, takes the snapshot, then appends entries", () => {
    const { result } = renderHook(() => useActivityStream())
    const es = FakeEventSource.instances[0]!
    expect(es.url).toBe("/api/activity/stream")
    expect(result.current).toEqual({ entries: [], connected: false })
    act(() => { es.onopen?.(); es.emit("snapshot", [entry(1), entry(2)]) })
    expect(result.current.connected).toBe(true)
    expect(result.current.entries.map((e) => e.id)).toEqual([1, 2])
    act(() => es.emit("entry", entry(3)))
    expect(result.current.entries.map((e) => e.id)).toEqual([1, 2, 3])
  })

  it("keeps only the newest 500 entries", () => {
    const { result } = renderHook(() => useActivityStream())
    const es = FakeEventSource.instances[0]!
    act(() => es.emit("snapshot", Array.from({ length: 500 }, (_, i) => entry(i + 1))))
    act(() => es.emit("entry", entry(501)))
    expect(result.current.entries).toHaveLength(500)
    expect(result.current.entries[0]!.id).toBe(2)
    expect(result.current.entries.at(-1)!.id).toBe(501)
  })

  it("shows disconnected on error, replaces the buffer with the snapshot on reconnect, and closes on unmount", () => {
    const { result, unmount } = renderHook(() => useActivityStream())
    const es = FakeEventSource.instances[0]!
    act(() => { es.emit("snapshot", [entry(1)]); es.onerror?.() })
    expect(result.current.connected).toBe(false)
    act(() => es.emit("snapshot", [entry(1), entry(2)]))
    expect(result.current).toMatchObject({ connected: true })
    expect(result.current.entries).toHaveLength(2)
    unmount()
    expect(es.closed).toBe(true)
  })
})
