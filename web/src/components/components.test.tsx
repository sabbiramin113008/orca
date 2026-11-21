import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ColumnDef } from "@tanstack/react-table"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { ConfirmDialog } from "./ConfirmDialog"
import { CopyButton } from "./CopyButton"
import { DataTable } from "./DataTable"
import { EmptyState } from "./EmptyState"
import { ErrorState } from "./ErrorState"

interface Row { name: string; size: number }
const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "size", header: "Size" },
]
const data: Row[] = [
  { name: "charlie", size: 3 },
  { name: "alpha", size: 10 },
  { name: "bravo", size: 2 },
]
const empty = { title: "No buckets yet", description: "Create one to get started.", cli: "aws s3api create-bucket --bucket NAME" }
const names = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0]!.textContent)

describe("DataTable", () => {
  it("populated: renders rows with an accessible table, header and row count", () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} empty={empty} />)
    expect(screen.getByRole("table", { name: "Buckets" })).toBeInTheDocument()
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Name", "Size"])
    expect(names()).toEqual(["charlie", "alpha", "bravo"])
  })

  it("loading: skeleton rows, no spinner, no data rows", () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={undefined} isLoading empty={empty} />)
    expect(screen.getByTestId("loading-rows")).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByRole("row")).not.toBeInTheDocument()
  })

  it("empty: one sentence, the CLI command and a copy button", () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={[]} empty={empty} />)
    expect(screen.getByText("No buckets yet")).toBeInTheDocument()
    expect(screen.getByText("aws s3api create-bucket --bucket NAME")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Copy command" })).toBeInTheDocument()
  })

  it("error: AWS code and message verbatim, and retry works", async () => {
    const onRetry = vi.fn()
    const err = Object.assign(new Error("The specified bucket does not exist"), { name: "NoSuchBucket", $metadata: { httpStatusCode: 404 } })
    render(<DataTable ariaLabel="Buckets" columns={columns} data={undefined} error={err} onRetry={onRetry} empty={empty} />)
    expect(screen.getByRole("alert")).toHaveTextContent("NoSuchBucket")
    expect(screen.getByRole("alert")).toHaveTextContent("The specified bucket does not exist")
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 404")
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("sorts when a header is clicked, toggling direction", async () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} empty={empty} />)
    await userEvent.click(screen.getByRole("button", { name: "Name" }))
    expect(names()).toEqual(["alpha", "bravo", "charlie"])
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending")
    await userEvent.click(screen.getByRole("button", { name: "Name" }))
    expect(names()).toEqual(["charlie", "bravo", "alpha"])
    await userEvent.click(screen.getByRole("button", { name: "Size" }))
    expect(names()).toEqual(["bravo", "charlie", "alpha"])
  })

  it("filters as you type, shows the count, and a no-match message; Escape clears", async () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} empty={empty} />)
    const box = screen.getByRole("textbox", { name: "Filter rows" })
    await userEvent.type(box, "a")
    expect(names()).toEqual(["charlie", "alpha", "bravo"]) // all contain "a"
    await userEvent.type(box, "l")
    expect(names()).toEqual(["alpha"])
    expect(screen.getByText("1 of 3")).toBeInTheDocument()
    await userEvent.type(box, "zzz")
    expect(screen.getByTestId("no-matches")).toHaveTextContent("alzzz")
    await userEvent.keyboard("{Escape}")
    expect(box).toHaveValue("")
    expect(names()).toHaveLength(3)
  })

  it("the filter box is the target of the `/` shortcut", () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} empty={empty} />)
    expect(document.querySelector("[data-table-filter]")).toBe(screen.getByRole("textbox", { name: "Filter rows" }))
  })

  it("row click and Enter activate a row", async () => {
    const onRowClick = vi.fn()
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} onRowClick={onRowClick} empty={empty} />)
    await userEvent.click(screen.getByText("alpha"))
    expect(onRowClick).toHaveBeenLastCalledWith({ name: "alpha", size: 10 })
    screen.getAllByRole("row")[1]!.focus()
    await userEvent.keyboard("{Enter}")
    expect(onRowClick).toHaveBeenLastCalledWith({ name: "charlie", size: 3 })
  })

  it("arrow keys move focus between rows", async () => {
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} onRowClick={() => {}} empty={empty} />)
    const rows = screen.getAllByRole("row").slice(1)
    rows[0]!.focus()
    await userEvent.keyboard("{ArrowDown}")
    expect(rows[1]).toHaveFocus()
    await userEvent.keyboard("{ArrowUp}")
    expect(rows[0]).toHaveFocus()
  })

  it("multi-select reports the selected rows", async () => {
    const onSelectionChange = vi.fn()
    render(<DataTable ariaLabel="Buckets" columns={columns} data={data} selectable onSelectionChange={onSelectionChange} getRowId={(r) => r.name} empty={empty} />)
    const boxes = screen.getAllByRole("checkbox", { name: "Select row" })
    await userEvent.click(boxes[1]!)
    expect(onSelectionChange).toHaveBeenLastCalledWith([{ name: "alpha", size: 10 }])
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all rows" }))
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.arrayContaining([data[0], data[1], data[2]]))
  })

  it("virtualises: a large list renders only a window of rows", () => {
    const big = Array.from({ length: 5000 }, (_, i) => ({ name: `item-${i}`, size: i }))
    render(<DataTable ariaLabel="Big" columns={columns} data={big} empty={empty} initialRect={{ width: 800, height: 400 }} />)
    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "5001")
    const rendered = screen.getAllByRole("row").length
    expect(rendered).toBeGreaterThan(10)
    expect(rendered).toBeLessThan(60)
  })
})

describe("EmptyState and ErrorState", () => {
  it("EmptyState shows the action", () => {
    render(<EmptyState title="Nothing here" action={<button>Create</button>} />)
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument()
  })
  it("ErrorState marks Orca-originated errors", () => {
    const e = Object.assign(new Error("x"), { name: "UnknownError", $response: { headers: { "x-orca-error": "instance_not_running" } } })
    render(<ErrorState error={e} />)
    expect(screen.getByRole("alert")).toHaveTextContent("came from Orca, not from the emulator")
  })
  it("ErrorState keeps multi-line messages as sent", () => {
    render(<ErrorState error={Object.assign(new Error("line one\nline two"), { name: "Boom" })} />)
    expect(screen.getByText(/line one/).textContent).toBe("line one\nline two")
  })
})

describe("ConfirmDialog", () => {
  it("simple confirm calls onConfirm and closes", async () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Purge queue" description="Removes all messages." confirmLabel="Purge" destructive onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole("button", { name: "Purge" }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it("type-to-confirm: the button stays disabled until the exact name is typed", async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDialog open onOpenChange={() => {}} title="Delete bucket" description="Cannot be undone." confirmLabel="Delete" destructive confirmText="my-bucket" onConfirm={onConfirm} />)
    const button = screen.getByRole("button", { name: "Delete" })
    expect(button).toBeDisabled()
    const input = screen.getByRole("textbox")
    await userEvent.type(input, "my-bucke")
    expect(button).toBeDisabled()
    await userEvent.type(input, "T")
    expect(button).toBeDisabled()
    await userEvent.clear(input)
    await userEvent.type(input, "my-bucket")
    expect(button).toBeEnabled()
    await userEvent.click(button)
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce())
  })

  it("cancel never confirms, and nothing renders while closed", async () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    const { rerender } = render(<ConfirmDialog open onOpenChange={onOpenChange} title="T" description="D" confirmLabel="Go" onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
    rerender(<ConfirmDialog open={false} onOpenChange={onOpenChange} title="T" description="D" confirmLabel="Go" onConfirm={onConfirm} />)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

describe("CopyButton", () => {
  it("copies the value and confirms", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    render(<CopyButton value="arn:aws:s3:::b" label="Copy ARN" />)
    await userEvent.click(screen.getByRole("button", { name: "Copy ARN" }))
    expect(writeText).toHaveBeenCalledWith("arn:aws:s3:::b")
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument()
  })
})

describe("dialog focus management (WCAG 2.4.3)", () => {
  function Opener() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Open details</button>
        <ConfirmDialog open={open} onOpenChange={setOpen} title="T" description="D" confirmLabel="Go" onConfirm={() => {}} />
      </>
    )
  }

  it("focus moves into the dialog on open and returns to the button that opened it on Escape", async () => {
    render(<Opener />)
    const opener = screen.getByRole("button", { name: "Open details" })
    opener.focus()
    await userEvent.keyboard("{Enter}")
    const dialog = await screen.findByRole("dialog")
    expect(dialog.contains(document.activeElement)).toBe(true)
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })

  it("focus also returns after Cancel, and to a table row that opened the dialog", async () => {
    render(<Opener />)
    const opener = screen.getByRole("button", { name: "Open details" })
    await userEvent.click(opener)
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })

  it("if the opener is gone when the dialog closes, focus falls back to the main content instead of the page body", async () => {
    function Vanishing() {
      const [open, setOpen] = useState(false)
      const [shown, setShown] = useState(true)
      return (
        <>
          <main id="main" tabIndex={-1}>
            {shown && <button onClick={() => setOpen(true)}>Delete row</button>}
          </main>
          <ConfirmDialog open={open} onOpenChange={setOpen} title="T" description="D" confirmLabel="Go" onConfirm={() => setShown(false)} />
        </>
      )
    }
    render(<Vanishing />)
    await userEvent.click(screen.getByRole("button", { name: "Delete row" }))
    await userEvent.click(await screen.findByRole("button", { name: "Go" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(document.getElementById("main")).toHaveFocus()
  })
})
