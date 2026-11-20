import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { addQueue, calls, reset, sqs } from "./fake-sqs"
import { QueuePage } from "./QueuePage"

vi.mock("@/lib/aws", async (orig) => {
  const { send } = await import("./fake-sqs")
  return { ...(await orig<typeof import("@/lib/aws")>()), getClients: () => ({ sqs: { send } }) }
})

function Harness({ queue = "jobs", onDeleted = () => {} }: { queue?: string; onDeleted?: () => void }) {
  const [filter, setFilter] = useState("")
  return <QueuePage queue={queue} filter={filter} onFilterChange={setFilter} onDeleted={onDeleted} />
}
const page = (o: Parameters<typeof Harness>[0] = {}, r: { readOnly?: boolean } = {}) =>
  renderPage(<Harness {...o} />, { path: "/sqs", readOnly: r.readOnly ?? false, extraRoutes: [{ path: "/sqs/$queue", element: <div /> }] })
const receiveBtn = () => screen.getByRole("button", { name: "Receive messages" })
const rows = () => screen.getAllByRole("row").slice(1)

beforeEach(() => {
  reset()
  addQueue("jobs", { messages: [
    { body: '{"task":"resize","id":7}', attrs: { priority: { DataType: "Number", StringValue: "5" } } },
    { body: "plain text message" },
    { body: "third" },
  ] })
})

describe("queue details", () => {
  it("shows the URL and attributes in a readable form, and warns that viewing is not read-only", async () => {
    page()
    const attrs = await screen.findByRole("region", { name: "Queue attributes" })
    await within(attrs).findByText("30 s")
    expect(attrs).toHaveTextContent("https://127.0.0.1:9297/000000000000/jobs")
    expect(attrs).toHaveTextContent("arn:aws:sqs:us-east-1:000000000000:jobs")
    expect(attrs).toHaveTextContent("262144 bytes")
    expect(attrs).toHaveTextContent("ApproximateNumberOfMessages")
    expect(screen.getByRole("note")).toHaveTextContent("Viewing messages receives them, and that is not read-only")
  })

  it("a missing queue shows the AWS error verbatim", async () => {
    page({ queue: "ghost" })
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("QueueDoesNotExist")
    expect(alert).toHaveTextContent("The specified queue does not exist.")
  })
})

describe("receiving", () => {
  it("nothing is received until the user asks (no background polling)", async () => {
    page()
    expect(await screen.findByText("No messages received yet")).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 50))
    expect(calls("ReceiveMessageCommand")).toHaveLength(0)
  })

  it("receives with the chosen settings and lists the messages", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Receive messages" }))
    await waitFor(() => expect(calls("ReceiveMessageCommand")).toHaveLength(1))
    expect(calls("ReceiveMessageCommand")[0]!.input).toMatchObject({ MaxNumberOfMessages: 10, VisibilityTimeout: 30, WaitTimeSeconds: 1, MessageAttributeNames: ["All"], MessageSystemAttributeNames: ["All"] })
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(screen.getByText("plain text message")).toBeInTheDocument()
    // The queue's own counters move because receiving put them in flight.
    await within(screen.getByRole("region", { name: "Queue attributes" })).findByText("3", { selector: "dd" })
  })

  it("custom settings are sent as typed", async () => {
    page()
    await screen.findByText("No messages received yet")
    await userEvent.clear(screen.getByRole("textbox", { name: "Max messages" }))
    await userEvent.type(screen.getByRole("textbox", { name: "Max messages" }), "2")
    await userEvent.clear(screen.getByRole("textbox", { name: "Visibility timeout in seconds" }))
    await userEvent.type(screen.getByRole("textbox", { name: "Visibility timeout in seconds" }), "5")
    await userEvent.click(receiveBtn())
    await waitFor(() => expect(calls("ReceiveMessageCommand")).toHaveLength(1))
    expect(calls("ReceiveMessageCommand")[0]!.input).toMatchObject({ MaxNumberOfMessages: 2, VisibilityTimeout: 5 })
    await waitFor(() => expect(rows()).toHaveLength(2))
  })

  it("invalid settings disable Receive and say why", async () => {
    page()
    await screen.findByText("No messages received yet")
    await userEvent.clear(screen.getByRole("textbox", { name: "Max messages" }))
    await userEvent.type(screen.getByRole("textbox", { name: "Max messages" }), "11")
    expect(receiveBtn()).toBeDisabled()
    expect(screen.getByText("Receive 1 to 10 messages at a time.")).toBeInTheDocument()
  })

  it("a second receive does not return messages that are still in flight, and says so", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Receive messages" }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    await userEvent.click(receiveBtn())
    expect(await screen.findByText("No messages available")).toBeInTheDocument()
    expect(screen.getByText(/in flight or delayed are not returned/)).toBeInTheDocument()
  })

  it("'Delete after viewing' is off by default; when on, the batch is deleted straight after", async () => {
    page()
    const box = await screen.findByRole("checkbox", { name: "Delete after viewing" })
    expect(box).not.toBeChecked()
    await userEvent.click(receiveBtn())
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(calls("DeleteMessageBatchCommand")).toHaveLength(0)
    expect(sqs.queues.get("jobs")!.messages).toHaveLength(3) // still there

    sqs.queues.get("jobs")!.messages.forEach((m) => (m.inFlight = false))
    await userEvent.click(box)
    await userEvent.click(receiveBtn())
    await waitFor(() => expect(calls("DeleteMessageBatchCommand")).toHaveLength(1))
    expect(calls("DeleteMessageBatchCommand")[0]!.input.Entries).toHaveLength(3)
    expect(sqs.queues.get("jobs")!.messages).toHaveLength(0)
    expect(await screen.findByText(/3 received and deleted/)).toBeInTheDocument()
  })

  it("offers the matching AWS CLI command", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Copy as AWS CLI" }))
  })

  it("an AWS error from ReceiveMessage is shown verbatim", async () => {
    page()
    await screen.findByText("No messages received yet")
    sqs.queues.delete("jobs") // the queue disappears under us
    await userEvent.click(receiveBtn())
    const alerts = await screen.findAllByRole("alert")
    expect(alerts.some((a) => a.textContent?.includes("QueueDoesNotExist"))).toBe(true)
  })
})

describe("message details", () => {
  const openFirst = async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Receive messages" }))
    await userEvent.click(await screen.findByText(/"task":"resize"/))
    return screen.findByRole("dialog")
  }

  it("pretty-prints a JSON body and shows attributes, system attributes and the receipt handle", async () => {
    page()
    const dialog = await openFirst()
    expect(within(dialog).getByLabelText("Message body").textContent).toBe('{\n  "task": "resize",\n  "id": 7\n}')
    expect(within(dialog).getByText("(JSON, formatted)")).toBeInTheDocument()
    expect(within(dialog).getByRole("region", { name: "Message attributes" })).toHaveTextContent("priority")
    expect(within(dialog).getByRole("region", { name: "Message attributes" })).toHaveTextContent("5 (Number)")
    const details = within(dialog).getByRole("region", { name: "System attributes" })
    expect(details).toHaveTextContent("ApproximateReceiveCount")
    expect(details).toHaveTextContent("rh-1")
  })

  it("deleting one message uses its receipt handle and removes the row", async () => {
    page()
    const dialog = await openFirst()
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete message" }))
    await waitFor(() => expect(calls("DeleteMessageCommand")).toHaveLength(1))
    expect(calls("DeleteMessageCommand")[0]!.input.ReceiptHandle).toBe("rh-1")
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(screen.queryByText(/"task":"resize"/)).not.toBeInTheDocument()
  })
})

describe("send message", () => {
  const open = async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Send message" }))
    return screen.findByRole("dialog")
  }
  const setBody = (d: HTMLElement, v: string) => fireEvent.change(within(d).getByRole("textbox", { name: "Message body" }), { target: { value: v } })

  it("sends a body with attributes and a delay, shows the CLI, and updates the counts", async () => {
    page()
    const d = await open()
    const submit = within(d).getByRole("button", { name: "Send message" })
    expect(submit).toBeDisabled()
    setBody(d, '{"hello":"world"}')
    await userEvent.click(within(d).getByRole("button", { name: "Add attribute" }))
    await userEvent.type(within(d).getByRole("textbox", { name: "Attribute name" }), "trace")
    await userEvent.type(within(d).getByRole("textbox", { name: "Attribute value" }), "abc")
    await userEvent.type(within(d).getByRole("textbox", { name: "Delay in seconds" }), "5")
    expect(within(d).getByTestId("cli-preview")).toHaveTextContent("aws sqs send-message --queue-url https://127.0.0.1:9297/000000000000/jobs --message-body")
    await userEvent.click(submit)
    await waitFor(() => expect(calls("SendMessageCommand")).toHaveLength(1))
    expect(calls("SendMessageCommand")[0]!.input).toEqual({
      QueueUrl: "https://127.0.0.1:9297/000000000000/jobs",
      MessageBody: '{"hello":"world"}',
      MessageAttributes: { trace: { DataType: "String", StringValue: "abc" } },
      DelaySeconds: 5,
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(sqs.queues.get("jobs")!.messages).toHaveLength(4)
  })

  it("validates attributes and the delay before sending", async () => {
    page()
    const d = await open()
    setBody(d, "x")
    await userEvent.click(within(d).getByRole("button", { name: "Add attribute" }))
    await userEvent.type(within(d).getByRole("textbox", { name: "Attribute name" }), "n")
    expect(await within(d).findByText("The attribute “n” needs a value.")).toBeInTheDocument()
    await userEvent.selectOptions(within(d).getByLabelText("Attribute type"), "Number")
    await userEvent.type(within(d).getByRole("textbox", { name: "Attribute value" }), "abc")
    expect(within(d).getByText("The attribute “n” must be a number.")).toBeInTheDocument()
    expect(within(d).getByRole("button", { name: "Send message" })).toBeDisabled()
    await userEvent.click(within(d).getByRole("button", { name: "Remove attribute" }))
    await userEvent.type(within(d).getByRole("textbox", { name: "Delay in seconds" }), "901")
    expect(within(d).getByText(/0 to 900/)).toBeInTheDocument()
  })

  it("a FIFO queue asks for a group ID and a dedup ID", async () => {
    addQueue("orders.fifo")
    page({ queue: "orders.fifo" })
    const d = await open()
    setBody(d, "order 1")
    expect(within(d).getByText("FIFO queues need a message group ID.")).toBeInTheDocument()
    await userEvent.type(within(d).getByRole("textbox", { name: "Message group ID" }), "g1")
    expect(within(d).getByText(/deduplication ID is required/)).toBeInTheDocument()
    await userEvent.type(within(d).getByRole("textbox", { name: "Deduplication ID" }), "d1")
    await userEvent.click(within(d).getByRole("button", { name: "Send message" }))
    await waitFor(() => expect(calls("SendMessageCommand")).toHaveLength(1))
    expect(calls("SendMessageCommand")[0]!.input).toMatchObject({ MessageGroupId: "g1", MessageDeduplicationId: "d1" })
    expect(calls("SendMessageCommand")[0]!.input).not.toHaveProperty("DelaySeconds")
  })

  it("content-based deduplication makes the dedup ID optional", async () => {
    addQueue("cb.fifo", { attrs: { ContentBasedDeduplication: "true" } })
    page({ queue: "cb.fifo" })
    await within(await screen.findByRole("region", { name: "Queue attributes" })).findByText("ContentBasedDeduplication") // attributes loaded
    const d = await open()
    setBody(d, "x")
    await userEvent.type(within(d).getByRole("textbox", { name: "Message group ID" }), "g")
    expect(within(d).getByRole("button", { name: "Send message" })).toBeEnabled()
  })
})

describe("purge and delete from the queue page", () => {
  it("purge empties the queue and clears what was shown", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Receive messages" }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    await userEvent.click(screen.getByRole("button", { name: "Purge" }))
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Purge queue" }))
    await waitFor(() => expect(calls("PurgeQueueCommand")).toHaveLength(1))
    expect(await screen.findByText("No messages received yet")).toBeInTheDocument()
  })

  it("delete queue confirms, deletes, then calls onDeleted", async () => {
    const onDeleted = vi.fn()
    page({ onDeleted })
    await userEvent.click(await screen.findByRole("button", { name: "Delete queue" }))
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete queue" }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
    expect(calls("DeleteQueueCommand")).toHaveLength(1)
  })
})

describe("read-only mode", () => {
  it("still lets you look at messages, but offers no way to send, delete or purge", async () => {
    page({}, { readOnly: true })
    await screen.findByText("No messages received yet")
    for (const name of ["Send message", "Purge", "Delete queue"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox", { name: "Delete after viewing" })).not.toBeInTheDocument()
    expect(screen.getByRole("note")).toHaveTextContent("read-only mode")
    await userEvent.click(receiveBtn())
    await waitFor(() => expect(rows()).toHaveLength(3))
    await userEvent.click(screen.getByText("plain text message"))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).queryByRole("button", { name: "Delete message" })).not.toBeInTheDocument()
  })
})
