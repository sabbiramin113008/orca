import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { addTable, calls, ddb, reset } from "./fake-dynamo"
import { TablesPage } from "./TablesPage"

vi.mock("@/lib/aws", async (orig) => {
  const { send } = await import("./fake-dynamo")
  return { ...(await orig<typeof import("@/lib/aws")>()), getClients: () => ({ dynamodb: { send } }) }
})

const page = (o = {}) => renderPage(<TablesPage />, { path: "/dynamodb", extraRoutes: [{ path: "/dynamodb/$table", element: <div>table view</div> }], ...o })

beforeEach(() => {
  reset()
  addTable("users", { pk: ["id", "S"] })
  addTable("events", { pk: ["device", "S"], sk: ["ts", "N"] })
})

describe("tables list", () => {
  it("shows tables with status, keys and billing, and links to each table", async () => {
    page()
    expect(await screen.findByRole("link", { name: "users" })).toHaveAttribute("href", expect.stringContaining("/dynamodb/users"))
    const row = screen.getByRole("row", { name: /events/ })
    expect(row).toHaveTextContent("device (S)")
    expect(row).toHaveTextContent("ts (N)")
    expect(row).toHaveTextContent("PAY_PER_REQUEST")
    expect(row).toHaveTextContent("ACTIVE")
  })

  it("follows ListTables pagination", async () => {
    ddb.listPage = 1
    page()
    expect(await screen.findByRole("link", { name: "users" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "events" })).toBeInTheDocument()
    expect(calls("ListTablesCommand").map((c) => c.input.ExclusiveStartTableName)).toEqual([undefined, "events"])
  })

  it("loading, empty (with the CLI command) and error (verbatim) states", async () => {
    ddb.tables.clear()
    page()
    expect(await screen.findByText("No tables yet")).toBeInTheDocument()
    expect(screen.getByText(/aws dynamodb create-table --table-name TABLE_NAME/)).toBeInTheDocument()
  })

  it("shows the AWS error verbatim and can retry", async () => {
    ddb.failList = true
    page()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("InternalServerError")
    expect(alert).toHaveTextContent("Internal server error")
    ddb.failList = false
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(await screen.findByRole("link", { name: "users" })).toBeInTheDocument()
  })

  it("a CREATING table is shown as such (the emulator creates tables asynchronously)", async () => {
    addTable("slow", { pk: ["id", "S"], status: "CREATING" })
    page()
    const row = await screen.findByRole("row", { name: /slow/ })
    expect(row).toHaveTextContent("CREATING")
  })
})

describe("create table", () => {
  const open = async () => {
    page()
    await screen.findByRole("link", { name: "users" })
    await userEvent.click(screen.getByRole("button", { name: "Create table" }))
    return screen.findByRole("dialog")
  }

  it("builds an on-demand table with partition and sort key, shows the CLI, and lists it", async () => {
    const dialog = await open()
    const submit = within(dialog).getByRole("button", { name: "Create table" })
    expect(submit).toBeDisabled()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Table name" }), "orders")
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Partition key name" }), "customer")
    expect(submit).toBeEnabled()
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Add a sort key" }))
    expect(submit).toBeDisabled() // sort key name still empty
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Sort key name" }), "orderedAt")
    await userEvent.selectOptions(within(dialog).getByLabelText("Sort key type"), "N")
    expect(submit).toBeEnabled()
    const cli = within(dialog).getByTestId("cli-preview")
    expect(cli).toHaveTextContent("aws dynamodb create-table --table-name orders")
    expect(cli).toHaveTextContent("--billing-mode PAY_PER_REQUEST")
    expect(cli).toHaveTextContent('"AttributeName":"orderedAt","KeyType":"RANGE"')

    await userEvent.click(submit)
    await waitFor(() => expect(calls("CreateTableCommand")).toHaveLength(1))
    expect(calls("CreateTableCommand")[0]!.input).toEqual({
      TableName: "orders",
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "customer", AttributeType: "S" }, { AttributeName: "orderedAt", AttributeType: "N" }],
      KeySchema: [{ AttributeName: "customer", KeyType: "HASH" }, { AttributeName: "orderedAt", KeyType: "RANGE" }],
    })
    expect(await screen.findByRole("link", { name: "orders" })).toBeInTheDocument()
  })

  it("flags a bad name and a sort key that repeats the partition key", async () => {
    const dialog = await open()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Table name" }), "bad name")
    expect(within(dialog).getByText("Use only letters, digits, underscores, dots and hyphens.")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Create table" })).toBeDisabled()
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "Table name" }))
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Table name" }), "t1x")
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Partition key name" }), "id")
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Add a sort key" }))
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Sort key name" }), "id")
    expect(within(dialog).getByRole("button", { name: "Create table" })).toBeDisabled()
  })

  it("an AWS error stays in the dialog, verbatim", async () => {
    const dialog = await open()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Table name" }), "users")
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Partition key name" }), "id")
    await userEvent.click(within(dialog).getByRole("button", { name: "Create table" }))
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("ResourceInUseException")
    expect(alert).toHaveTextContent("Table already exists: users")
  })
})

describe("delete table", () => {
  it("needs the table name typed, shows the CLI, then deletes", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete table users" }))
    const dialog = await screen.findByRole("dialog")
    const confirm = within(dialog).getByRole("button", { name: "Delete table" })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws dynamodb delete-table --table-name users")
    await userEvent.type(within(dialog).getByRole("textbox"), "user")
    expect(confirm).toBeDisabled()
    await userEvent.type(within(dialog).getByRole("textbox"), "s")
    await userEvent.click(confirm)
    await waitFor(() => expect(calls("DeleteTableCommand")).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("link", { name: "users" })).not.toBeInTheDocument())
    expect(screen.getByRole("link", { name: "events" })).toBeInTheDocument()
  })
})

describe("read-only mode", () => {
  it("hides create and delete", async () => {
    page({ readOnly: true })
    expect(await screen.findByRole("link", { name: "users" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /create table/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /delete table/i })).not.toBeInTheDocument()
  })
})
