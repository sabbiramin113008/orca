import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { addTable, calls, ddb, N, reset, S } from "./fake-dynamo"
import { TablePage, type TableSearch } from "./TablePage"

vi.mock("@/lib/aws", async (orig) => {
  const { send } = await import("./fake-dynamo")
  return { ...(await orig<typeof import("@/lib/aws")>()), getClients: () => ({ dynamodb: { send } }) }
})
// CodeMirror cannot lay out in jsdom; a textarea with the same contract is enough here.
vi.mock("@/components/JsonEditor", () => ({
  JsonEditor: ({ value, onChange, readOnly, ariaLabel }: { value: string; onChange?: (v: string) => void; readOnly?: boolean; ariaLabel: string }) => (
    <textarea aria-label={ariaLabel} value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />
  ),
}))

function Harness({ table = "users", initial = {}, onDeleted = () => {} }: { table?: string; initial?: TableSearch; onDeleted?: () => void }) {
  const [search, setSearch] = useState<TableSearch>(initial)
  return <TablePage table={table} search={search} onSearchChange={(p) => setSearch((s) => ({ ...s, ...p }))} onDeleted={onDeleted} />
}
const page = (o: Parameters<typeof Harness>[0] = {}, r: { readOnly?: boolean } = {}) =>
  renderPage(<Harness {...o} />, { path: "/dynamodb", readOnly: r.readOnly ?? false, extraRoutes: [{ path: "/dynamodb/$table", element: <div /> }] })
const editor = () => screen.getByRole("textbox", { name: /Item as/ }) as HTMLTextAreaElement
const setJson = (el: HTMLElement, v: unknown) => fireEvent.change(el, { target: { value: typeof v === "string" ? v : JSON.stringify(v, null, 2) } })
const ids = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1]?.textContent)

beforeEach(() => {
  reset()
  addTable("users", { pk: ["id", "S"], items: [
    { id: S("u1"), name: S("Ann"), age: N(30), tags: { L: [S("a"), S("b")] } },
    { id: S("u2"), name: S("Bob"), active: { BOOL: true } },
    { id: S("u3"), name: S("Cy"), bits: { SS: ["x", "y"] } },
  ] })
  addTable("events", { pk: ["device", "S"], sk: ["ts", "N"], items: [
    { device: S("d1"), ts: N(1), kind: S("boot") },
    { device: S("d1"), ts: N(5), kind: S("ping") },
    { device: S("d1"), ts: N(9), kind: S("halt") },
    { device: S("d2"), ts: N(2), kind: S("boot") },
  ] })
})

describe("table details and scan", () => {
  it("shows keys, status, billing, ARN and the items, with key columns first", async () => {
    page()
    expect(await screen.findByText("u1")).toBeInTheDocument()
    const details = screen.getByRole("region", { name: "Table details" })
    expect(details).toHaveTextContent("id (S)")
    expect(details).toHaveTextContent("PAY_PER_REQUEST")
    expect(details).toHaveTextContent("arn:aws:dynamodb:us-east-1:000000000000:table/users")
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent).slice(1, 3)).toEqual(["id", "name"])
    expect(screen.getByText("[2 items]")).toBeInTheDocument()
    expect(screen.getByText("{x, y}")).toBeInTheDocument()
  })

  it("pages through large tables with Load more (50 per page)", async () => {
    ddb.tables.set("big", { pk: ["id", "S"], status: "ACTIVE", items: Array.from({ length: 120 }, (_, i) => ({ id: S(`k${String(i).padStart(3, "0")}`) })) })
    page({ table: "big" })
    await screen.findByText("k000")
    expect(calls("ScanCommand")[0]!.input.Limit).toBe(50)
    await userEvent.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() => expect(calls("ScanCommand")).toHaveLength(2))
    expect(calls("ScanCommand")[1]!.input.ExclusiveStartKey).toEqual({ id: S("k049") })
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument())
    expect(calls("ScanCommand")).toHaveLength(3)
  })

  it("a table that is still CREATING explains itself and is not scanned", async () => {
    addTable("slow", { pk: ["id", "S"], status: "CREATING" })
    page({ table: "slow" })
    expect(await screen.findByRole("status")).toHaveTextContent("This table is CREATING")
    expect(calls("ScanCommand")).toHaveLength(0)
  })

  it("an empty table offers to create an item, with the CLI command", async () => {
    addTable("none", { pk: ["id", "S"] })
    page({ table: "none" })
    await waitFor(() => expect(screen.getByText("This table has no items")).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText(/aws dynamodb put-item --table-name none --item/)).toBeInTheDocument())
  })

  it("a missing table shows the AWS error verbatim", async () => {
    page({ table: "ghost" })
    const alerts = await screen.findAllByRole("alert")
    expect(alerts[0]).toHaveTextContent("ResourceNotFoundException")
    expect(alerts[0]).toHaveTextContent("Requested resource not found")
  })

  it("filters the loaded items through the page-controlled filter", async () => {
    page()
    await screen.findByText("u1")
    await userEvent.type(screen.getByRole("textbox", { name: "Filter rows" }), "Bob")
    expect(screen.queryByText("u1")).not.toBeInTheDocument()
    expect(screen.getByText("u2")).toBeInTheDocument()
  })
})

describe("query", () => {
  const openQuery = async () => {
    page({ table: "events" })
    await screen.findAllByText("d1")
    await userEvent.click(screen.getByRole("button", { name: "Query" }))
  }

  it("queries by partition key, then narrows with a sort-key condition", async () => {
    await openQuery()
    await userEvent.type(screen.getByRole("textbox", { name: "device value" }), "d1")
    await userEvent.click(screen.getByRole("button", { name: "Run query" }))
    await waitFor(() => expect(calls("QueryCommand")).toHaveLength(1))
    expect(calls("QueryCommand")[0]!.input).toMatchObject({ TableName: "events", KeyConditionExpression: "#pk = :pk", ExpressionAttributeNames: { "#pk": "device" }, ExpressionAttributeValues: { ":pk": S("d1") }, Limit: 50 })
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(4)) // header + 3 items for d1

    await userEvent.selectOptions(screen.getByLabelText("ts condition"), "ge")
    await userEvent.type(screen.getByRole("textbox", { name: "ts value" }), "5")
    await userEvent.click(screen.getByRole("button", { name: "Run query" }))
    await waitFor(() => expect(calls("QueryCommand")).toHaveLength(2))
    expect(calls("QueryCommand")[1]!.input).toMatchObject({ KeyConditionExpression: "#pk = :pk AND #sk >= :sk", ExpressionAttributeValues: { ":pk": S("d1"), ":sk": N(5) } })
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(3)) // ts 5 and 9
    expect(calls("ScanCommand").length).toBeLessThanOrEqual(1) // only the initial scan, never one per query
  })

  it("between needs an upper bound; invalid input disables Run and says why", async () => {
    await openQuery()
    const run = screen.getByRole("button", { name: "Run query" })
    expect(run).toBeDisabled()
    await userEvent.type(screen.getByRole("textbox", { name: "device value" }), "d1")
    await userEvent.selectOptions(screen.getByLabelText("ts condition"), "between")
    await userEvent.type(screen.getByRole("textbox", { name: "ts value" }), "abc")
    expect(run).toBeDisabled()
    expect(screen.getByText("ts must be a number.")).toBeInTheDocument()
    await userEvent.clear(screen.getByRole("textbox", { name: "ts value" }))
    await userEvent.type(screen.getByRole("textbox", { name: "ts value" }), "2")
    expect(screen.getByText("Enter the upper bound for ts.")).toBeInTheDocument()
    await userEvent.type(screen.getByRole("textbox", { name: "ts upper bound" }), "6")
    expect(run).toBeEnabled()
    await userEvent.click(run)
    await waitFor(() => expect(calls("QueryCommand")).toHaveLength(1))
    expect(calls("QueryCommand")[0]!.input.KeyConditionExpression).toBe("#pk = :pk AND #sk BETWEEN :sk AND :sk2")
  })

  it("no matches gives a clear empty state; the URL state restores the query on load", async () => {
    page({ table: "events", initial: { mode: "query", pk: "nobody", op: "eq" } })
    expect(await screen.findByText("No items match this query")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "device value" })).toHaveValue("nobody")
  })

  it("offers the matching AWS CLI command for the read", async () => {
    await openQuery()
    await userEvent.type(screen.getByRole("textbox", { name: "device value" }), "d1")
    await userEvent.click(screen.getByRole("button", { name: "Run query" }))
    await waitFor(() => expect(calls("QueryCommand")).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Copy as AWS CLI" })).toBeInTheDocument()
  })
})

describe("item editor", () => {
  const openItem = async (text: string) => {
    await userEvent.click(await screen.findByText(text))
    return screen.findByRole("dialog")
  }

  it("shows an item as plain JSON and saves an edit as a PutItem with the right types", async () => {
    page()
    const dialog = await openItem("u1")
    expect(JSON.parse(editor().value)).toEqual({ id: "u1", name: "Ann", age: 30, tags: ["a", "b"] })
    const save = within(dialog).getByRole("button", { name: "Save item" })
    expect(save).toBeDisabled() // nothing changed yet
    setJson(editor(), { id: "u1", name: "Anna", age: 31, tags: ["a", "b", "c"], vip: true })
    expect(save).toBeEnabled()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws dynamodb put-item --table-name users --item")
    await userEvent.click(save)
    await waitFor(() => expect(calls("PutItemCommand")).toHaveLength(1))
    expect(calls("PutItemCommand")[0]!.input.Item).toEqual({ id: S("u1"), name: S("Anna"), age: N(31), tags: { L: [S("a"), S("b"), S("c")] }, vip: { BOOL: true } })
    expect(await screen.findByText("Anna")).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("an item with a set opens in DynamoDB JSON and refuses plain JSON, saying why", async () => {
    page()
    const dialog = await openItem("u3")
    expect(within(dialog).getByRole("button", { name: "DynamoDB JSON" })).toHaveAttribute("aria-pressed", "true")
    expect(JSON.parse(editor().value).bits).toEqual({ SS: ["x", "y"] })
    await userEvent.click(within(dialog).getByRole("button", { name: "Plain JSON" }))
    expect(await within(dialog).findByText(/Plain JSON cannot show this item exactly\. bits: sets \(SS\) need DynamoDB JSON/)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "DynamoDB JSON" })).toHaveAttribute("aria-pressed", "true")
  })

  it("toggles between the two formats without changing the item", async () => {
    page()
    const dialog = await openItem("u1")
    await userEvent.click(within(dialog).getByRole("button", { name: "DynamoDB JSON" }))
    expect(JSON.parse(editor().value)).toEqual({ id: { S: "u1" }, name: { S: "Ann" }, age: { N: "30" }, tags: { L: [{ S: "a" }, { S: "b" }] } })
    expect(within(dialog).getByRole("button", { name: "Save item" })).toBeDisabled() // still unchanged
    await userEvent.click(within(dialog).getByRole("button", { name: "Plain JSON" }))
    expect(JSON.parse(editor().value).age).toBe(30)
  })

  it("editing in DynamoDB JSON can set a type plain JSON cannot (a string set)", async () => {
    page()
    const dialog = await openItem("u1")
    await userEvent.click(within(dialog).getByRole("button", { name: "DynamoDB JSON" }))
    setJson(editor(), { id: { S: "u1" }, colors: { SS: ["red", "blue"] } })
    await userEvent.click(within(dialog).getByRole("button", { name: "Save item" }))
    await waitFor(() => expect(calls("PutItemCommand")).toHaveLength(1))
    expect(calls("PutItemCommand")[0]!.input.Item).toEqual({ id: S("u1"), colors: { SS: ["red", "blue"] } })
  })

  it("invalid JSON and malformed DynamoDB JSON disable Save and explain", async () => {
    page()
    const dialog = await openItem("u1")
    const save = within(dialog).getByRole("button", { name: "Save item" })
    setJson(editor(), "{ nope")
    expect(await within(dialog).findByText(/^Not valid JSON/)).toBeInTheDocument()
    expect(save).toBeDisabled()
    // The format cannot be switched while the text is broken.
    await userEvent.click(within(dialog).getByRole("button", { name: "DynamoDB JSON" }))
    expect(await within(dialog).findByText("Fix the JSON before switching format.")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Plain JSON" })).toHaveAttribute("aria-pressed", "true")
    // Fix it, switch, and then break the typed form.
    setJson(editor(), { id: "u1", name: "Ann" })
    await userEvent.click(within(dialog).getByRole("button", { name: "DynamoDB JSON" }))
    setJson(editor(), { id: { S: "u1" }, x: { N: 5 } })
    expect(await within(dialog).findByText(/x\.N must be a number written as a string/)).toBeInTheDocument()
    expect(save).toBeDisabled()
  })

  it("changing a key attribute is blocked (it would create a different item)", async () => {
    page()
    const dialog = await openItem("u1")
    setJson(editor(), { id: "u9", name: "Ann" })
    expect(await within(dialog).findByText(/Key attributes cannot change when editing/)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Save item" })).toBeDisabled()
    setJson(editor(), { name: "Ann" })
    expect(await within(dialog).findByText("Missing the key attribute “id”.")).toBeInTheDocument()
    setJson(editor(), { id: 5 })
    expect(await within(dialog).findByText(/“id” must be a string/)).toBeInTheDocument()
  })

  it("an AWS error from PutItem stays in the dialog, verbatim", async () => {
    page()
    const dialog = await openItem("u1")
    ddb.tables.delete("users") // the table vanishes under us
    setJson(editor(), { id: "u1", name: "x" })
    await userEvent.click(within(dialog).getByRole("button", { name: "Save item" }))
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("ResourceNotFoundException")
    expect(alert).toHaveTextContent("Requested resource not found")
  })
})

describe("create item", () => {
  it("starts from a template of the key attributes and creates the item", async () => {
    page({ table: "events" })
    await screen.findAllByText("boot")
    await userEvent.click(screen.getAllByRole("button", { name: "Create item" })[0]!)
    const dialog = await screen.findByRole("dialog")
    expect(JSON.parse(editor().value)).toEqual({ device: "", ts: 0 })
    setJson(editor(), { device: "d3", ts: 7, kind: "new", meta: { a: [1, 2] } })
    await userEvent.click(within(dialog).getByRole("button", { name: "Create item" }))
    await waitFor(() => expect(calls("PutItemCommand")).toHaveLength(1))
    expect(calls("PutItemCommand")[0]!.input.Item).toEqual({ device: S("d3"), ts: N(7), kind: S("new"), meta: { M: { a: { L: [N(1), N(2)] } } } })
    expect(await screen.findByText("d3")).toBeInTheDocument()
  })

  it("rejects an item missing its key and a key of the wrong type", async () => {
    page()
    await screen.findByText("u1")
    await userEvent.click(screen.getAllByRole("button", { name: "Create item" })[0]!)
    const dialog = await screen.findByRole("dialog")
    setJson(editor(), { name: "no key" })
    expect(await within(dialog).findByText("Missing the key attribute “id”.")).toBeInTheDocument()
    setJson(editor(), { id: 123 })
    expect(await within(dialog).findByText(/“id” must be a string/)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Create item" })).toBeDisabled()
  })

  it("a binary key starts in DynamoDB JSON, since plain JSON cannot hold binary", async () => {
    addTable("blobs", { pk: ["id", "B"] })
    page({ table: "blobs" })
    await screen.findByText("This table has no items")
    await userEvent.click(screen.getAllByRole("button", { name: "Create item" })[0]!)
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("button", { name: "DynamoDB JSON" })).toHaveAttribute("aria-pressed", "true")
    expect(JSON.parse(editor().value)).toEqual({ id: { B: "" } })
  })
})

describe("delete items", () => {
  it("deletes one item from its editor, after confirming with the CLI command", async () => {
    page()
    await userEvent.click(await screen.findByText("u2"))
    await userEvent.click(await screen.findByRole("button", { name: "Delete item" }))
    const confirm = await screen.findByRole("dialog")
    expect(within(confirm).getByTestId("cli-preview")).toHaveTextContent(`aws dynamodb delete-item --table-name users --key '{"id":{"S":"u2"}}'`)
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete item" }))
    await waitFor(() => expect(calls("DeleteItemCommand")).toHaveLength(1))
    expect(calls("DeleteItemCommand")[0]!.input.Key).toEqual({ id: S("u2") })
    await waitFor(() => expect(screen.queryByText("u2")).not.toBeInTheDocument())
  })

  it("multi-select uses one BatchWriteItem with key-only delete requests", async () => {
    page()
    await screen.findByText("u1")
    const boxes = screen.getAllByRole("checkbox", { name: "Select row" })
    await userEvent.click(boxes[0]!)
    await userEvent.click(boxes[2]!)
    await userEvent.click(screen.getByRole("button", { name: "Delete 2 selected" }))
    const confirm = await screen.findByRole("dialog")
    expect(within(confirm).getByTestId("cli-preview")).toHaveTextContent("aws dynamodb batch-write-item")
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete items" }))
    await waitFor(() => expect(calls("BatchWriteItemCommand")).toHaveLength(1))
    expect(calls("BatchWriteItemCommand")[0]!.input.RequestItems.users).toEqual([{ DeleteRequest: { Key: { id: S("u1") } } }, { DeleteRequest: { Key: { id: S("u3") } } }])
    await waitFor(() => expect(ids()).toEqual(["u2"]))
  })
})

describe("delete table from its page", () => {
  it("needs the name typed, then calls onDeleted", async () => {
    const onDeleted = vi.fn()
    page({ onDeleted })
    await userEvent.click(await screen.findByRole("button", { name: "Delete table" }))
    const dialog = await screen.findByRole("dialog")
    await userEvent.type(within(dialog).getByRole("textbox"), "users")
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete table" }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
    expect(calls("DeleteTableCommand")).toHaveLength(1)
  })
})

describe("read-only mode", () => {
  it("lets you look at an item but not change, create or delete anything", async () => {
    page({}, { readOnly: true })
    await userEvent.click(await screen.findByText("u1"))
    const dialog = await screen.findByRole("dialog")
    expect(editor()).toHaveAttribute("readonly")
    expect(within(dialog).queryByRole("button", { name: "Save item" })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "Delete item" })).not.toBeInTheDocument()
    // The dialog has a corner "X" (also named Close) and the footer button.
    const closers = within(dialog).getAllByRole("button", { name: "Close" })
    expect(closers.length).toBeGreaterThan(0)
    await userEvent.click(closers.at(-1)!)
    expect(screen.queryByRole("button", { name: /create item/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /delete table/i })).not.toBeInTheDocument()
  })
})
