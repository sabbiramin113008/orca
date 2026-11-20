import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { BucketsPage } from "./BucketsPage"
import { validateBucketName } from "./validate"

// A tiny in-memory S3 that answers the way the emulator does for these operations.
const state = vi.hoisted(() => ({
  buckets: new Map<string, Date>(),
  objects: new Map<string, number>(),
  calls: [] as { name: string; input: Record<string, unknown> }[],
  failList: false,
  listDelayMs: 0,
}))
const awsError = (name: string, message: string, status: number) =>
  Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, requestId: "REQ1" } })

vi.mock("@/lib/aws", async (orig) => ({
  ...(await orig<typeof import("@/lib/aws")>()),
  getClients: () => ({
    s3: {
      send: async (cmd: { constructor: { name: string }; input: Record<string, string> }) => {
        const name = cmd.constructor.name
        state.calls.push({ name, input: cmd.input })
        if (state.listDelayMs) await new Promise((r) => setTimeout(r, state.listDelayMs))
        switch (name) {
          case "ListBucketsCommand":
            if (state.failList) throw awsError("InternalError", "We encountered an internal error. Please try again.", 500)
            return { Buckets: [...state.buckets].map(([Name, CreationDate]) => ({ Name, CreationDate })) }
          case "CreateBucketCommand":
            if (state.buckets.has(cmd.input["Bucket"]!)) throw awsError("BucketAlreadyOwnedByYou", "Your previous request to create the named bucket succeeded and you already own it.", 409)
            state.buckets.set(cmd.input["Bucket"]!, new Date("2026-11-20T10:00:00Z"))
            return {}
          case "DeleteBucketCommand":
            state.buckets.delete(cmd.input["Bucket"]!)
            return {}
          case "ListObjectsV2Command":
            return { KeyCount: state.objects.get(cmd.input["Bucket"]!) ?? 0, IsTruncated: false }
        }
        throw new Error("unexpected " + name)
      },
    },
  }),
}))

const page = (o = {}) => renderPage(<BucketsPage />, { extraRoutes: [{ path: "/s3/$bucket", element: <div>objects view</div> }], ...o })
const called = (n: string) => state.calls.filter((c) => c.name === n)

beforeEach(() => {
  state.buckets = new Map([["alpha", new Date("2026-11-19T08:00:00Z")], ["beta", new Date("2026-11-20T09:30:00Z")]])
  state.objects = new Map()
  state.calls = []
  state.failList = false
  state.listDelayMs = 0
})

describe("bucket list: the four states", () => {
  it("populated: lists buckets with copy buttons and links to the object view", async () => {
    page()
    expect(await screen.findByRole("link", { name: "alpha" })).toHaveAttribute("href", expect.stringContaining("/s3/alpha"))
    expect(screen.getByRole("link", { name: "beta" })).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Copy bucket name" })).toHaveLength(2)
  })

  it("loading: skeleton rows first", async () => {
    state.listDelayMs = 80
    page()
    expect(await screen.findByTestId("loading-rows")).toBeInTheDocument()
    expect(await screen.findByRole("link", { name: "alpha" })).toBeInTheDocument()
  })

  it("empty: one sentence, the create action and the CLI command", async () => {
    state.buckets.clear()
    page()
    expect(await screen.findByText("No buckets yet")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: /create bucket/i }).length).toBeGreaterThan(0)
    expect(screen.getByText(/aws s3api create-bucket --bucket BUCKET_NAME/)).toBeInTheDocument()
  })

  it("error: AWS code and message verbatim, and retry fetches again", async () => {
    state.failList = true
    page()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("InternalError")
    expect(alert).toHaveTextContent("We encountered an internal error. Please try again.")
    state.failList = false
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(await screen.findByRole("link", { name: "alpha" })).toBeInTheDocument()
  })
})

describe("create bucket", () => {
  it("validates the name as you type, shows the CLI command, and creates the bucket", async () => {
    page()
    await screen.findByRole("link", { name: "alpha" })
    await userEvent.click(screen.getByRole("button", { name: "Create bucket" }))
    const dialog = await screen.findByRole("dialog")
    const submit = within(dialog).getByRole("button", { name: "Create bucket" })
    const input = within(dialog).getByRole("textbox")

    expect(submit).toBeDisabled()
    await userEvent.type(input, "Ab")
    expect(within(dialog).getByText("Use at least 3 characters.")).toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, "My_Bucket")
    expect(within(dialog).getByText("Use lowercase letters only.")).toBeInTheDocument()
    expect(submit).toBeDisabled()

    await userEvent.clear(input)
    await userEvent.type(input, "photos-2026")
    expect(submit).toBeEnabled()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws s3api create-bucket --bucket photos-2026")

    await userEvent.click(submit)
    await waitFor(() => expect(called("CreateBucketCommand")).toHaveLength(1))
    expect(called("CreateBucketCommand")[0]!.input).toEqual({ Bucket: "photos-2026" })
    expect(await screen.findByRole("link", { name: "photos-2026" })).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("an AWS error stays in the dialog, verbatim, so the user can fix the name", async () => {
    page()
    await screen.findByRole("link", { name: "alpha" })
    await userEvent.click(screen.getByRole("button", { name: "Create bucket" }))
    const dialog = await screen.findByRole("dialog")
    await userEvent.type(within(dialog).getByRole("textbox"), "alpha")
    await userEvent.click(within(dialog).getByRole("button", { name: "Create bucket" }))
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("BucketAlreadyOwnedByYou")
    expect(alert).toHaveTextContent("Your previous request to create the named bucket succeeded and you already own it.")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("pressing Enter in the field submits", async () => {
    page()
    await screen.findByRole("link", { name: "alpha" })
    await userEvent.click(screen.getByRole("button", { name: "Create bucket" }))
    await userEvent.type(await screen.findByRole("textbox"), "via-enter{Enter}")
    await waitFor(() => expect(called("CreateBucketCommand")).toHaveLength(1))
  })
})

describe("delete bucket", () => {
  it("an empty bucket needs its name typed, then is deleted", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete bucket beta" }))
    const dialog = await screen.findByRole("dialog")
    const confirm = await within(dialog).findByRole("button", { name: "Delete bucket" })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws s3api delete-bucket --bucket beta")
    await userEvent.type(within(dialog).getByRole("textbox"), "bet")
    expect(confirm).toBeDisabled()
    await userEvent.type(within(dialog).getByRole("textbox"), "a")
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)
    await waitFor(() => expect(called("DeleteBucketCommand")).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("link", { name: "beta" })).not.toBeInTheDocument())
    expect(screen.getByRole("link", { name: "alpha" })).toBeInTheDocument()
  })

  it("a bucket with objects cannot be deleted and says how many block it", async () => {
    state.objects.set("alpha", 3)
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete bucket alpha" }))
    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByText(/contains 3 objects/)).toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "Delete bucket" })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument()
    // The dialog has a corner "X" (also named Close) and the footer button; use the footer one.
    await userEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!)
    expect(called("DeleteBucketCommand")).toHaveLength(0)
    expect(screen.getByRole("link", { name: "alpha" })).toBeInTheDocument()
  })

  it("singular wording for one object", async () => {
    state.objects.set("alpha", 1)
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete bucket alpha" }))
    expect(await screen.findByText(/contains 1 object\. Delete/)).toBeInTheDocument()
  })
})

describe("read-only mode", () => {
  it("hides every write control but keeps browsing", async () => {
    page({ readOnly: true })
    expect(await screen.findByRole("link", { name: "alpha" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /create bucket/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /delete bucket/i })).not.toBeInTheDocument()
  })
  it("an empty list explains why there is no create button", async () => {
    state.buckets.clear()
    page({ readOnly: true })
    expect(await screen.findByText(/read-only mode/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /create bucket/i })).not.toBeInTheDocument()
  })
})

describe("validateBucketName", () => {
  it.each([
    ["", null], ["ab", "Use at least 3 characters."], ["a".repeat(64), "Use at most 63 characters."],
    ["Bucket", "Use lowercase letters only."], ["my_bucket", "Use only lowercase letters, digits, dots and hyphens."],
    ["-abc", "Start and end with a letter or digit."], ["abc-", "Start and end with a letter or digit."],
    ["a..b", "Do not use two dots in a row."], ["192.168.0.1", "Do not use an IP address."],
    ["my-bucket", null], ["my.bucket.2026", null], ["abc", null], ["a".repeat(63), null],
  ])("%s", (name, expected) => expect(validateBucketName(name)).toBe(expected))
})
