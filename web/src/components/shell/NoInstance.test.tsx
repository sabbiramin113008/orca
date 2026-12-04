import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { InstanceContext, type InstanceContextValue } from "@/lib/instance"
import { NoInstance } from "./NoInstance"

const ctx = (over: Partial<InstanceContextValue>): InstanceContextValue => ({
  instances: [], selected: undefined, region: "us-east-1", isLoading: false, error: null, refetch: () => {}, meta: { version: "1.0.0", readOnly: false, emulatorDir: "/home/me/.aws/emulator" }, ...over,
})
const renderIt = (v: InstanceContextValue) => render(<InstanceContext.Provider value={v}><NoInstance /></InstanceContext.Provider>)

describe("NoInstance", () => {
  it("explains how to start the emulator with the exact Linux and Docker commands", () => {
    renderIt(ctx({}))
    expect(screen.getByRole("heading")).toHaveTextContent("No AWS Emulator found")
    expect(screen.getByText(/updates by itself/)).toBeInTheDocument()
    expect(screen.getByText(/aws-emulator_amd64\.deb/)).toBeInTheDocument()
    expect(screen.getByText(/aws-emulator -t off$/m)).toBeInTheDocument()
    expect(screen.getByText(/docker build -t aws-emulator \./)).toBeInTheDocument()
    expect(screen.getByText(/-p 127\.0\.0\.1:\$PORT:\$PORT/)).toBeInTheDocument()
    expect(screen.getByText("/home/me/.aws/emulator")).toBeInTheDocument()
  })
  it("warns about the emulator's own telemetry and states that Orca sends none", () => {
    renderIt(ctx({}))
    expect(screen.getByText(/sends usage telemetry unless/)).toBeInTheDocument()
  })
  it("tells a different story when the emulator's files exist but it is not answering", () => {
    renderIt(ctx({ instances: [{ port: 9297, status: "stopped", generation: 1, endpoint: "https://127.0.0.1:9297", region: "us-east-1" }] }))
    expect(screen.getByRole("heading")).toHaveTextContent("not running")
  })
  it("offers a copy button per command block", () => {
    renderIt(ctx({}))
    expect(screen.getAllByRole("button", { name: /Copy .* commands/ })).toHaveLength(2)
  })
})
