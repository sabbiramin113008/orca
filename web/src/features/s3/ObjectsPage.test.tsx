import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { ObjectsPage } from "./ObjectsPage"

interface Obj { size: number; type: string; modified: Date; body: string; tags?: Record<string, string>; meta?: Record<string, string> }
const state = vi.hoisted(() => ({
  objects: new Map<string, unknown>(),
  calls: [] as { name: string; input: Record<string, any> }[], // eslint-disable-line @typescript-eslint/no-explicit-any
  failPut: new Set<string>(),
  failList: false,
}))
const awsError = (name: string, message: string, status: number) => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, requestId: "R1" } })
const get = (k: string) => state.objects.get(k) as Obj | undefined

vi.mock("@/components/JsonEditor", () => ({ JsonEditor: ({ value }: { value: string }) => <pre data-testid="json-preview">{value}</pre> }))
vi.mock("@/lib/aws", async (orig) => ({
  ...(await orig<typeof import("@/lib/aws")>()),
  getClients: () => ({
    s3: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      send: async (cmd: { constructor: { name: string }; input: Record<string, any> }) => {
        const name = cmd.constructor.name
        const i = cmd.input
        state.calls.push({ name, input: i })
        switch (name) {
          case "ListObjectsV2Command": {
            if (state.failList) throw awsError("NoSuchBucket", "The specified bucket does not exist", 404)
            const prefix: string = i.Prefix ?? ""
            const keys = [...state.objects.keys()].filter((k) => k.startsWith(prefix)).sort()
            const folders = new Set<string>()
            const files: string[] = []
            for (const k of keys) {
              const rest = k.slice(prefix.length)
              const slash = rest.indexOf("/")
              if (slash >= 0) folders.add(prefix + rest.slice(0, slash + 1))
              else files.push(k)
            }
            const all = [...[...folders].map((p) => ({ p })), ...files.map((k) => ({ k }))]
            const start = Number(i.ContinuationToken ?? 0)
            const page = all.slice(start, start + (i.MaxKeys ?? 1000))
            const more = start + page.length < all.length
            return {
              CommonPrefixes: page.flatMap((x) => ("p" in x ? [{ Prefix: x.p }] : [])),
              Contents: page.flatMap((x) => ("k" in x ? [{ Key: x.k, Size: get(x.k!)!.size, LastModified: get(x.k!)!.modified }] : [])),
              IsTruncated: more,
              NextContinuationToken: more ? String(start + page.length) : undefined,
            }
          }
          case "PutObjectCommand": {
            if (state.failPut.has(i.Key)) throw awsError("AccessDenied", "Access Denied for this key", 403)
            const f = i.Body as File
            state.objects.set(i.Key, { size: f.size, type: i.ContentType ?? "", modified: new Date(), body: "" } satisfies Obj)
            return {}
          }
          case "DeleteObjectCommand":
            state.objects.delete(i.Key)
            return {}
          case "DeleteObjectsCommand":
            for (const o of i.Delete.Objects) state.objects.delete(o.Key)
            return {}
          case "HeadObjectCommand": {
            const o = get(i.Key)
            if (!o) throw awsError("NotFound", "Not Found", 404)
            return { ContentType: o.type, ContentLength: o.size, LastModified: o.modified, ETag: '"abc123"', Metadata: o.meta ?? {} }
          }
          case "GetObjectTaggingCommand":
            return { TagSet: Object.entries(get(i.Key)?.tags ?? {}).map(([Key, Value]) => ({ Key, Value })) }
          case "GetObjectCommand": {
            const o = get(i.Key)!
            const bytes = new TextEncoder().encode(o.body)
            return { ContentType: o.type, Body: { transformToByteArray: async () => bytes } }
          }
        }
        throw new Error("unexpected " + name)
      },
    },
  }),
}))

const put = (key: string, o: Partial<Obj> = {}) => state.objects.set(key, { size: 10, type: "text/plain", modified: new Date("2026-11-20T10:00:00Z"), body: "", ...o } satisfies Obj)
const called = (n: string) => state.calls.filter((c) => c.name === n)

function Harness({ initialPrefix = "", readOnly = false }: { initialPrefix?: string; readOnly?: boolean }) {
  void readOnly
  const [prefix, setPrefix] = useState(initialPrefix)
  const [filter, setFilter] = useState("")
  return <ObjectsPage bucket="b1" prefix={prefix} filter={filter} onPrefixChange={setPrefix} onFilterChange={setFilter} />
}
const page = (o: { initialPrefix?: string; readOnly?: boolean } = {}) => renderPage(<Harness {...o} />, { readOnly: o.readOnly ?? false })
const rowNames = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[o_NAME]!.textContent)
const o_NAME = 1 // cell 0 is the selection checkbox when not read-only

beforeEach(() => {
  state.objects = new Map()
  state.calls = []
  state.failPut = new Set()
  state.failList = false
  put("readme.txt", { size: 2048, body: "hello readme" })
  put("photos/a.png", { size: 100, type: "image/png" })
  put("photos/b.png", { size: 100, type: "image/png" })
  put("photos/2026/c.png", { size: 100, type: "image/png" })
  put("data/config.json", { size: 20, type: "application/json", body: '{"a":1}', tags: { env: "dev", team: "core" }, meta: { owner: "me" } })
})

describe("browsing", () => {
  it("lists folders first, then objects, with sizes", async () => {
    page()
    await screen.findByText("readme.txt")
    expect(rowNames().map((n) => n!.replace(/\S+$/, (m) => m))[0]).toMatch(/data\//)
    expect(screen.getAllByRole("row").slice(1).map((r) => r.textContent).join("|")).toMatch(/data\/.*photos\/.*readme\.txt/)
    expect(screen.getByText("2 KB")).toBeInTheDocument()
  })

  it("opens a folder, shows names relative to it, and breadcrumbs go back", async () => {
    page()
    await userEvent.click(await screen.findByText("photos/"))
    expect(await screen.findByText("a.png")).toBeInTheDocument()
    expect(screen.queryByText("readme.txt")).not.toBeInTheDocument()
    expect(called("ListObjectsV2Command").at(-1)!.input).toMatchObject({ Prefix: "photos/", Delimiter: "/" })
    const nav = screen.getByRole("navigation", { name: "Folder path" })
    expect(within(nav).getByRole("button", { name: "photos" })).toHaveAttribute("aria-current", "page")
    await userEvent.click(within(nav).getByRole("button", { name: "b1" }))
    expect(await screen.findByText("readme.txt")).toBeInTheDocument()
  })

  it("nested folders keep the full path in the breadcrumb", async () => {
    page({ initialPrefix: "photos/2026/" })
    expect(await screen.findByText("c.png")).toBeInTheDocument()
    const nav = screen.getByRole("navigation", { name: "Folder path" })
    expect(within(nav).getByRole("button", { name: "photos" })).toBeInTheDocument()
    expect(within(nav).getByRole("button", { name: "2026" })).toHaveAttribute("aria-current", "page")
  })

  it("empty bucket and empty folder show the empty state with a CLI command", async () => {
    state.objects.clear()
    page()
    expect(await screen.findByText("This bucket is empty")).toBeInTheDocument()
    expect(screen.getByText(/aws s3api put-object --bucket b1 --key FILE_NAME/)).toBeInTheDocument()
  })

  it("shows the AWS error verbatim and can retry", async () => {
    state.failList = true
    page()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("NoSuchBucket")
    expect(alert).toHaveTextContent("The specified bucket does not exist")
    state.failList = false
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(await screen.findByText("readme.txt")).toBeInTheDocument()
  })

  it("pages through large folders with Load more", async () => {
    state.objects.clear()
    for (let n = 0; n < 250; n++) put(`f${String(n).padStart(3, "0")}.txt`)
    page()
    await screen.findByText("f000.txt")
    expect(called("ListObjectsV2Command")[0]!.input.MaxKeys).toBe(200)
    await userEvent.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() => expect(called("ListObjectsV2Command")).toHaveLength(2))
    expect(called("ListObjectsV2Command")[1]!.input.ContinuationToken).toBe("200")
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument())
  })

  it("the filter is controlled by the page (so it can live in the URL)", async () => {
    page()
    await screen.findByText("readme.txt")
    await userEvent.type(screen.getByRole("textbox", { name: "Filter rows" }), "read")
    expect(screen.getByRole("textbox", { name: "Filter rows" })).toHaveValue("read")
    expect(screen.queryByText("photos/")).not.toBeInTheDocument()
    expect(screen.getByText("readme.txt")).toBeInTheDocument()
  })
})

describe("upload", () => {
  const files = () => [new File(["hello"], "hello.txt", { type: "text/plain" }), new File(["x".repeat(2000)], "big.bin")]

  it("uploads several files into the current folder and refreshes the list", async () => {
    page({ initialPrefix: "photos/" })
    await screen.findByText("a.png")
    await userEvent.click(screen.getByRole("button", { name: "Upload" }))
    await userEvent.upload(screen.getByTestId("page-file-input"), files())
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("photos/hello.txt")).toBeInTheDocument()
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws s3api put-object --bucket b1 --key photos/hello.txt --body ./hello.txt")
    await userEvent.click(within(dialog).getByRole("button", { name: "Upload 2 files" }))
    await waitFor(() => expect(called("PutObjectCommand")).toHaveLength(2))
    expect(called("PutObjectCommand").map((c) => c.input.Key).sort()).toEqual(["photos/big.bin", "photos/hello.txt"])
    expect(called("PutObjectCommand").find((c) => c.input.Key === "photos/hello.txt")!.input.ContentType).toBe("text/plain")
    await userEvent.click(await within(dialog).findByRole("button", { name: "Done" }))
    expect(await screen.findByText("hello.txt")).toBeInTheDocument()
    expect(screen.getByText("big.bin")).toBeInTheDocument()
  })

  it("a failed upload shows the AWS error verbatim and can be retried", async () => {
    state.failPut.add("bad.txt")
    page()
    await screen.findByText("readme.txt")
    await userEvent.click(screen.getByRole("button", { name: "Upload" }))
    await userEvent.upload(screen.getByTestId("page-file-input"), [new File(["1"], "ok.txt"), new File(["2"], "bad.txt")])
    const dialog = await screen.findByRole("dialog")
    await userEvent.click(within(dialog).getByRole("button", { name: "Upload 2 files" }))
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("AccessDenied: Access Denied for this key")
    expect(state.objects.has("ok.txt")).toBe(true)
    expect(within(dialog).getByRole("button", { name: "Upload 1 file" })).toBeEnabled()
    state.failPut.clear()
    await userEvent.click(within(dialog).getByRole("button", { name: "Upload 1 file" }))
    await within(dialog).findByRole("button", { name: "Done" })
    expect(state.objects.has("bad.txt")).toBe(true)
  })

  it("dropping files on the page shows an overlay, then opens the upload dialog", async () => {
    page()
    await screen.findByText("readme.txt")
    const root = screen.getByRole("table").closest("div.relative")!
    const dropped = new File(["d"], "dropped.txt")
    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"], files: [dropped] } })
    expect(screen.getByTestId("drop-overlay")).toHaveTextContent("Drop files to upload to b1/")
    fireEvent.drop(root, { dataTransfer: { types: ["Files"], files: [dropped] } })
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("dropped.txt")).toBeInTheDocument()
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument()
  })

  it("dragging something that is not a file does nothing", async () => {
    page()
    await screen.findByText("readme.txt")
    fireEvent.dragEnter(screen.getByRole("table").closest("div.relative")!, { dataTransfer: { types: ["text/plain"], files: [] } })
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument()
  })
})

describe("object details and preview", () => {
  it("shows metadata, tags and a text preview", async () => {
    page()
    await userEvent.click(await screen.findByText("readme.txt"))
    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByText("hello readme")).toBeInTheDocument()
    expect(within(dialog).getByText("s3://b1/readme.txt")).toBeInTheDocument()
    expect(within(dialog).getByText("text/plain")).toBeInTheDocument()
    expect(within(dialog).getByText('"abc123"')).toBeInTheDocument()
    expect(await within(dialog).findByText("No tags.")).toBeInTheDocument()
  })

  it("JSON is pretty-printed, with tags and user metadata", async () => {
    page()
    await userEvent.click(await screen.findByText("data/"))
    await userEvent.click(await screen.findByText("config.json"))
    const dialog = await screen.findByRole("dialog")
    expect((await within(dialog).findByTestId("json-preview")).textContent).toBe('{\n  "a": 1\n}')
    expect(await within(dialog).findByText("env=dev")).toBeInTheDocument()
    expect(within(dialog).getByText("team=core")).toBeInTheDocument()
    expect(within(dialog).getByText("x-amz-meta-owner")).toBeInTheDocument()
  })

  it("images become a data URL (allowed by the CSP)", async () => {
    put("pic.png", { size: 100, type: "image/png", body: "PNGDATA" })
    page()
    await userEvent.click(await screen.findByText("pic.png"))
    const img = await screen.findByRole("img", { name: "pic.png" })
    expect(img.getAttribute("src")).toMatch(/^data:image\/png;base64,/)
  })

  it("files over 5 MB are not fetched for preview", async () => {
    put("huge.txt", { size: 6 * 1024 * 1024, body: "never loaded" })
    page()
    await userEvent.click(await screen.findByText("huge.txt"))
    expect(await screen.findByText(/Too large to preview \(limit 5 MB\)/)).toBeInTheDocument()
    expect(called("GetObjectCommand")).toHaveLength(0)
  })

  it("types without a preview say so", async () => {
    put("archive.zip", { size: 100, type: "application/zip" })
    page()
    await userEvent.click(await screen.findByText("archive.zip"))
    expect(await screen.findByText("No preview for this file type.")).toBeInTheDocument()
  })

  it("download fetches the object and saves it as a file", async () => {
    const createObjectURL = vi.fn(() => "blob:x")
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Download readme.txt" }))
    await waitFor(() => expect(click).toHaveBeenCalledOnce())
    expect(called("GetObjectCommand")[0]!.input).toMatchObject({ Bucket: "b1", Key: "readme.txt" })
    expect(createObjectURL).toHaveBeenCalledOnce()
    click.mockRestore()
  })
})

describe("delete", () => {
  it("deletes one object after a confirm that shows the CLI command", async () => {
    page()
    await userEvent.click(await screen.findByRole("button", { name: "Delete readme.txt" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws s3api delete-object --bucket b1 --key readme.txt")
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete object" }))
    await waitFor(() => expect(called("DeleteObjectCommand")).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText("readme.txt")).not.toBeInTheDocument())
  })

  it("multi-select deletes several objects in one request; folders cannot be selected", async () => {
    page({ initialPrefix: "photos/" })
    await screen.findByText("a.png")
    const boxes = screen.getAllByRole("checkbox", { name: "Select row" })
    expect(boxes).toHaveLength(2) // a.png and b.png, not the 2026/ folder
    await userEvent.click(boxes[0]!)
    await userEvent.click(boxes[1]!)
    await userEvent.click(screen.getByRole("button", { name: "Delete 2 selected" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent("aws s3api delete-objects --bucket b1 --delete")
    expect(within(dialog).getByTestId("cli-preview")).toHaveTextContent('"Key":"photos/a.png"')
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete objects" }))
    await waitFor(() => expect(called("DeleteObjectsCommand")).toHaveLength(1))
    expect(called("DeleteObjectsCommand")[0]!.input.Delete.Objects).toEqual([{ Key: "photos/a.png" }, { Key: "photos/b.png" }])
    await waitFor(() => expect(screen.queryByText("a.png")).not.toBeInTheDocument())
    expect(screen.queryByRole("button", { name: /selected/ })).not.toBeInTheDocument()
  })

  it("delete from the details panel closes it and asks for confirmation", async () => {
    page()
    await userEvent.click(await screen.findByText("readme.txt"))
    const panel = await screen.findByRole("dialog")
    await userEvent.click(within(panel).getByRole("button", { name: "Delete" }))
    expect(await screen.findByRole("button", { name: "Delete object" })).toBeInTheDocument()
    expect(called("DeleteObjectCommand")).toHaveLength(0)
  })
})

describe("read-only mode", () => {
  it("offers browsing, preview and download but no upload, selection or delete", async () => {
    page({ readOnly: true })
    await screen.findByText("readme.txt")
    expect(screen.queryByRole("button", { name: "Upload" })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Download readme.txt" })).toBeInTheDocument()
    await userEvent.click(screen.getByText("readme.txt"))
    const panel = await screen.findByRole("dialog")
    expect(within(panel).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    expect(within(panel).getByRole("button", { name: /Download/ })).toBeInTheDocument()
  })
})
