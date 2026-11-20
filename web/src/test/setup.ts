import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

afterEach(() => cleanup())

// jsdom lacks these; TanStack Virtual and Radix use them.
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver
window.matchMedia ??= ((q: string) => ({
  matches: false, media: q, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia
Element.prototype.scrollIntoView ??= () => {}
window.scrollTo = (() => {}) as typeof window.scrollTo
Element.prototype.hasPointerCapture ??= () => false

// jsdom does no layout. TanStack Virtual reads clientWidth/clientHeight, so give elements a plausible size.
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 })
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 })
