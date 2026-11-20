import { describe, expect, it } from "vitest"
import { crumbs, displayName, formatBytes, imageType, keyFor, prettyJson, previewKind, s3Uri } from "./objects-util"

describe("formatBytes", () => {
  it.each([[undefined, "-"], [0, "0 B"], [1023, "1023 B"], [1024, "1 KB"], [1536, "1.5 KB"], [10 * 1024, "10 KB"], [5 * 1024 * 1024, "5 MB"], [1024 ** 3, "1 GB"], [3.5 * 1024 ** 4, "3.5 TB"]])("%s -> %s", (n, out) => expect(formatBytes(n)).toBe(out))
})

describe("previewKind", () => {
  it("uses the content type first", () => {
    expect(previewKind("image/png", "x")).toBe("image")
    expect(previewKind("application/json; charset=utf-8", "x")).toBe("json")
    expect(previewKind("text/plain", "x.bin")).toBe("text")
    expect(previewKind("application/vnd.api+json", "x")).toBe("json")
    expect(previewKind("application/xml", "x")).toBe("text")
    expect(previewKind("image/svg+xml", "logo.svg")).toBe("image")
  })
  it("falls back to the extension when the type is generic or missing", () => {
    expect(previewKind(undefined, "a/b/photo.JPG")).toBe("image")
    expect(previewKind("binary/octet-stream", "data.json")).toBe("json")
    expect(previewKind("application/octet-stream", "notes.md")).toBe("text")
    expect(previewKind("", "run.sh")).toBe("text")
  })
  it("returns null for things that cannot be previewed", () => {
    expect(previewKind("application/zip", "a.zip")).toBeNull()
    expect(previewKind("application/octet-stream", "blob")).toBeNull()
    expect(previewKind("application/pdf", "a.pdf")).toBeNull()
    expect(previewKind(undefined, "noext")).toBeNull()
  })
  it("a .json file served as text is still shown as JSON", () => expect(previewKind("text/plain", "cfg.json")).toBe("json"))
  it("image type falls back to the extension", () => {
    expect(imageType("application/octet-stream", "a.webp")).toBe("image/webp")
    expect(imageType("image/gif", "x")).toBe("image/gif")
  })
})

describe("paths", () => {
  it("crumbs", () => {
    expect(crumbs("")).toEqual([])
    expect(crumbs("a/b/")).toEqual([{ label: "a", prefix: "a/" }, { label: "b", prefix: "a/b/" }])
  })
  it("displayName strips the folder and a trailing slash", () => {
    expect(displayName("a/b/file.txt", "a/b/")).toBe("file.txt")
    expect(displayName("a/b/sub/", "a/b/")).toBe("sub")
    expect(displayName("top.txt", "")).toBe("top.txt")
  })
  it("keys and URIs", () => {
    expect(keyFor("a/", "f.txt")).toBe("a/f.txt")
    expect(keyFor("", "f.txt")).toBe("f.txt")
    expect(s3Uri("b", "a/f.txt")).toBe("s3://b/a/f.txt")
  })
})

describe("prettyJson", () => {
  it("formats valid JSON and leaves everything else alone", () => {
    expect(prettyJson('{"a":1,"b":[2]}')).toBe('{\n  "a": 1,\n  "b": [\n    2\n  ]\n}')
    expect(prettyJson("not json {")).toBe("not json {")
  })
})
