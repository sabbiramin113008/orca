import { render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useHotkeys, type Hotkeys } from "./hotkeys"

function Harness({ handlers }: { handlers: Hotkeys }) {
  useHotkeys(handlers)
  return <div><input aria-label="field" /><textarea aria-label="area" /></div>
}
const mk = (): Hotkeys => ({ onPalette: vi.fn(), onHelp: vi.fn(), onGo: vi.fn(), onFocusFilter: vi.fn() })

describe("useHotkeys", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())

  it("Ctrl+K and Cmd+K open the palette, even while typing", async () => {
    const h = mk()
    render(<Harness handlers={h} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.keyboard("{Control>}k{/Control}")
    await user.keyboard("{Meta>}k{/Meta}")
    await user.click(document.querySelector("input")!)
    await user.keyboard("{Control>}k{/Control}")
    expect(h.onPalette).toHaveBeenCalledTimes(3)
  })

  it("g then s/d/q/l/c jumps to a service", async () => {
    const h = mk()
    render(<Harness handlers={h} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    for (const k of ["s", "d", "q", "l", "c"]) await user.keyboard(`g${k}`)
    expect((h.onGo as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual(["s", "d", "q", "l", "c"])
  })

  it("a g chord expires after a second, and other keys cancel it", async () => {
    const h = mk()
    render(<Harness handlers={h} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.keyboard("g")
    vi.advanceTimersByTime(1500)
    await user.keyboard("d")
    await user.keyboard("gxd")
    expect(h.onGo).not.toHaveBeenCalled()
  })

  it("/ focuses the filter and ? shows help", async () => {
    const h = mk()
    render(<Harness handlers={h} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.keyboard("/")
    await user.keyboard("?")
    expect(h.onFocusFilter).toHaveBeenCalledOnce()
    expect(h.onHelp).toHaveBeenCalledOnce()
  })

  it("single-key shortcuts are ignored while typing in a field", async () => {
    const h = mk()
    const { getByLabelText } = render(<Harness handlers={h} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(getByLabelText("field"))
    await user.keyboard("/?gd")
    await user.click(getByLabelText("area"))
    await user.keyboard("/?gd")
    expect(h.onFocusFilter).not.toHaveBeenCalled()
    expect(h.onHelp).not.toHaveBeenCalled()
    expect(h.onGo).not.toHaveBeenCalled()
  })
})
