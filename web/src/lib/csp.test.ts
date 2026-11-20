import { afterEach, describe, expect, it } from "vitest"
import { cspNonce } from "./csp"

const setMeta = (content: string | null) => {
  document.head.querySelector('meta[name="csp-nonce"]')?.remove()
  if (content !== null) {
    const m = document.createElement("meta")
    m.name = "csp-nonce"
    m.content = content
    document.head.appendChild(m)
  }
}
afterEach(() => setMeta(null))

describe("cspNonce", () => {
  it("reads the nonce the server injected", () => {
    setMeta("abc123==")
    expect(cspNonce()).toBe("abc123==")
  })
  it("ignores the unreplaced placeholder (dev server) and a missing or empty tag", () => {
    setMeta("__ORCA_CSP_NONCE__")
    expect(cspNonce()).toBeUndefined()
    setMeta("")
    expect(cspNonce()).toBeUndefined()
    setMeta(null)
    expect(cspNonce()).toBeUndefined()
  })
})
