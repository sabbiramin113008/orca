import { describe, expect, it } from "vitest"
import { decodeLogResult, decodePayload, isActive, parseFunctionError, parseLog, parseReport, payloadProblem } from "./util"

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
const LOG = "START RequestId: abc Version: $LATEST\nhello from python {\"name\": \"orca\"}\nEND RequestId: abc\nREPORT RequestId: abc\tDuration: 3.30 ms\tBilled Duration: 4 ms\tMemory Size: 128 MB\tMax Memory Used: 1 MB\t\n"

describe("log result", () => {
  it("decodes base64 UTF-8 text", () => {
    expect(decodeLogResult(b64("héllo ✓"))).toBe("héllo ✓")
    expect(decodeLogResult(b64(LOG))).toBe(LOG)
  })
  it("is empty for missing or broken input", () => {
    expect(decodeLogResult(undefined)).toBe("")
    expect(decodeLogResult("")).toBe("")
    expect(decodeLogResult("***not base64***")).toBe("")
  })
  it("classifies lines, keeping the function's own output separate", () => {
    expect(parseLog(LOG).map((l) => l.kind)).toEqual(["start", "text", "end", "report"])
    expect(parseLog("[ERROR] ValueError: boom\nTraceback (most recent call last):\n  File x\n").map((l) => l.kind)).toEqual(["error", "error", "text"])
  })
  it("reads the REPORT numbers", () => {
    expect(parseReport(LOG)).toEqual({ durationMs: 3.3, billedMs: 4, memorySizeMb: 128, maxMemoryMb: 1 })
    expect(parseReport("no report here")).toEqual({})
  })
})

describe("payloads", () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  it("pretty-prints JSON output and leaves other text alone", () => {
    expect(decodePayload(bytes('{"ok":true,"n":[1]}'))).toEqual({ text: '{\n  "ok": true,\n  "n": [\n    1\n  ]\n}', json: true })
    expect(decodePayload(bytes("plain text"))).toEqual({ text: "plain text", json: false })
    expect(decodePayload(bytes('"done"'))).toEqual({ text: '"done"', json: true })
    expect(decodePayload(undefined)).toEqual({ text: "", json: false })
    expect(decodePayload(new Uint8Array())).toEqual({ text: "", json: false })
  })
  it("only valid JSON can be sent", () => {
    expect(payloadProblem("{}")).toBeNull()
    expect(payloadProblem('{"a":1}')).toBeNull()
    expect(payloadProblem("[1,2]")).toBeNull()
    expect(payloadProblem('"text"')).toBeNull()
    expect(payloadProblem("")).toBe("Enter a JSON payload (use {} for none).")
    expect(payloadProblem("  ")).toBe("Enter a JSON payload (use {} for none).")
    expect(payloadProblem("{oops")).toMatch(/^Not valid JSON/)
  })
})

describe("function errors", () => {
  it("reads the error body Lambda returns", () => {
    expect(parseFunctionError('{"errorMessage":"boom","errorType":"ValueError","stackTrace":["a","b"]}')).toEqual({ errorType: "ValueError", errorMessage: "boom", stackTrace: ["a", "b"] })
    expect(parseFunctionError('{"errorType":"Sandbox.Timedout","errorMessage":"Task timed out after 2.00 seconds"}')).toEqual({ errorType: "Sandbox.Timedout", errorMessage: "Task timed out after 2.00 seconds" })
  })
  it("copes with anything else", () => {
    expect(parseFunctionError("not json")).toEqual({})
    expect(parseFunctionError("[1]")).toEqual({})
    expect(parseFunctionError('{"errorMessage":5}')).toEqual({})
  })
})

describe("state", () => {
  it("only Active functions can be invoked", () => {
    expect(isActive("Active")).toBe(true)
    expect(isActive(undefined)).toBe(true)
    expect(isActive("Pending")).toBe(false)
    expect(isActive("Failed")).toBe(false)
    expect(isActive("Inactive")).toBe(false)
  })
})
