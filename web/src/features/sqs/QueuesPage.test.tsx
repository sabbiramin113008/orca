import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { addQueue, calls, reset, sqs } from "./fake-sqs"
import { QueuesPage } from "./QueuesPage"

vi.mock("@/lib/aws", async (orig) => {
  const { send } = await import("./fake-sqs")
  return { ...(await orig<typeof import("@/lib/aws")>()), getClients: () => ({ sqs: { send } }) }
})
const page = (o = {}) => renderPage(<QueuesPage />, { path: "/sqs", extraRoutes: [{ path: "/sqs/$queue", element: <div /> }], ...o })

beforeEach(() => {
  reset()
  addQueue("jobs", { messages: [{ body: "a" }, { body: "b" }, { body: "c", inFlight: true }] })
  addQueue("orders.fifo")
})

describe("queue list", () => {
  it("shows type and message counts, and links to each queue", async () => {
    page()
    expect(await screen.findByRole("link", { name: "jobs" })).toHaveAttribute("href", expect.stringContaining("/sqs/jobs"))
    const jobs = screen.getByRole("row", { name: /jobs/ })
    expect(jobs).toHaveTextContent("Standard")
    expect(within(jobs).getAllByRole("cell").map((c) => c.textContent)).toEqual(expect.arrayContaining(["2", "1", "0"])) // available, in flight, delayed
    expect(screen.getByRole("row", { name: /orders\.fifo/ })).toHaveTextContent("FIFO")
    expect(screen.getAllByRole("button", { name: "Copy queue URL" })).toHaveLength(2)
  })

  it("follows ListQueues pagination", async () => {
    sqs.listPage = 1
    page()
    expect(await screen.findByRole("link", { name: "jobs" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "orders.fifo" })).toBeInTheDocument()
    expect(calls("ListQueuesCommand").map((c) => c.input.NextToken)).toEqual([undefined, "1"])
  })

  it("empty state with the CLI command", async () => {
    sqs.queues.clear()
    page()
    expect(await screen.findByText("No queues yet")).toBeInTheDocument()
    expect(screen.getByText(/aws sqs create-queue --queue-name QUEUE_NAME/)).toBeInTheDocument()
  })

  it("error shown verbatim, retry works", async () => {
    sqs.failList = true
    page()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("InternalError")
    expect(alert).toHaveTextContent("Something went wrong")
    sqs.failList = false
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(await screen.findByRole("link", { name: "jobs" })).toBeInTheDocument()
  })
})

describe("create queue", () => {
  const open = async () => {
    page()
    await screen.findByRole("link", { name: "jobs" })
    await userEvent.click(screen.getByRole("button", { name: "Create queue" }))
    return screen.findByRole("dialog")
  }

  it("creates a standard queue and lists it", async () => {
    const dialog = await open()
    const submit = within(dialog).getByRole("button", { name: "Create queue" })
    expect(submit).toBeDisabled()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Queue name" }), "bad name")
    expect(within(dialog).getByText("Use only letters, digits, hyphens and underscores.")).toBeInTheDocument()
    expect(submit).toBeDisabled()
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "Queue name" }))
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Queue name" }), "emails")
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws sqs create-queue --queue-name emails")
    await userEvent.click(submit)
    await waitFor(() => expect(calls("CreateQueueCommand")).toHaveLength(1))
    expect(calls("CreateQueueCommand")[0]!.input).toEqual({ QueueName: "emails" })
    expect(await screen.findByRole("link", { name: "emails" })).toBeInTheDocument()
  })

  it("a FIFO queue gets the .fifo suffix and FIFO attributes", async () => {
    const dialog = await open()
    await userEvent.click(within(dialog).getByRole("radio", { name: "FIFO" }))
    expect(within(dialog).getByText(".fifo")).toBeInTheDocument()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Queue name" }), "billing")
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Content-based deduplication" }))
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("--queue-name billing.fifo")
    await userEvent.click(within(dialog).getByRole("button", { name: "Create queue" }))
    await waitFor(() => expect(calls("CreateQueueCommand")).toHaveLength(1))
    expect(calls("CreateQueueCommand")[0]!.input).toEqual({ QueueName: "billing.fifo", Attributes: { FifoQueue: "true", ContentBasedDeduplication: "true" } })
    expect(await screen.findByRole("link", { name: "billing.fifo" })).toBeInTheDocument()
  })

  it("an AWS error stays in the dialog, verbatim", async () => {
    sqs.failCreate = true
    const dialog = await open()
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Queue name" }), "jobs")
    await userEvent.click(within(dialog).getByRole("button", { name: "Create queue" }))
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("QueueNameExists")
    expect(alert).toHaveTextContent("A queue already exists with the same name and a different value for attribute VisibilityTimeout")
  })
})

describe("delete and purge", () => {
  it("delete asks for a confirm (no typed name), shows the CLI, then deletes", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete queue jobs" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws sqs delete-queue --queue-url https://127.0.0.1:9297/000000000000/jobs")
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete queue" }))
    await waitFor(() => expect(calls("DeleteQueueCommand")).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("link", { name: "jobs" })).not.toBeInTheDocument())
  })

  it("purge confirms, mentions the 60 s limit, and empties the queue", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Purge queue jobs" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("one purge per queue every 60 seconds")
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws sqs purge-queue")
    await userEvent.click(within(dialog).getByRole("button", { name: "Purge queue" }))
    await waitFor(() => expect(calls("PurgeQueueCommand")).toHaveLength(1))
    expect(sqs.queues.get("jobs")!.messages).toHaveLength(0)
  })
})

describe("read-only mode", () => {
  it("hides create, purge and delete", async () => {
    page({ readOnly: true })
    expect(await screen.findByRole("link", { name: "jobs" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /create queue/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /purge queue/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /delete queue/i })).not.toBeInTheDocument()
  })
})
