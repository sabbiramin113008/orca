/** 5 MB: the largest object Orca previews inline (§5.2). */
export const PREVIEW_LIMIT = 5 * 1024 * 1024

export function formatBytes(n: number | undefined): string {
  if (n === undefined) return "-"
  if (n < 1024) return `${n} B`
  const units = ["KB", "MB", "GB", "TB"]
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`
}

export type PreviewKind = "image" | "json" | "text"

const TEXT_EXT = new Set(["txt", "md", "log", "csv", "tsv", "yaml", "yml", "xml", "html", "htm", "js", "mjs", "ts", "tsx", "jsx", "css", "sh", "toml", "ini", "conf", "env", "sql", "py", "rs", "go", "java", "rb", "properties"])
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/avif", "image/bmp"])
const IMAGE_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp" }

/** What kind of inline preview, if any, an object gets. Falls back to the extension when the type is generic. */
export function previewKind(contentType: string | undefined, key: string): PreviewKind | null {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase()
  const ext = key.includes(".") ? key.slice(key.lastIndexOf(".") + 1).toLowerCase() : ""
  if (IMAGE_TYPES.has(type)) return "image"
  if (type === "application/json" || type.endsWith("+json")) return "json"
  if (type.startsWith("text/") || type === "application/xml" || type.endsWith("+xml") || type === "application/yaml" || type === "application/x-yaml" || type === "application/javascript") {
    return ext === "json" ? "json" : "text"
  }
  if (type === "" || type === "application/octet-stream" || type === "binary/octet-stream") {
    if (ext in IMAGE_EXT) return "image"
    if (ext === "json") return "json"
    if (TEXT_EXT.has(ext)) return "text"
  }
  return null
}

/** MIME type to use for an image preview data URL when the object's own type is generic. */
export function imageType(contentType: string | undefined, key: string): string {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase()
  if (IMAGE_TYPES.has(type)) return type
  const ext = key.includes(".") ? key.slice(key.lastIndexOf(".") + 1).toLowerCase() : ""
  return IMAGE_EXT[ext] ?? "image/png"
}

/** `a/b/` -> [{label: "a", prefix: "a/"}, {label: "b", prefix: "a/b/"}] */
export function crumbs(prefix: string): { label: string; prefix: string }[] {
  const parts = prefix.split("/").filter(Boolean)
  return parts.map((label, i) => ({ label, prefix: parts.slice(0, i + 1).join("/") + "/" }))
}

/** The part of a key below the current folder. */
export function displayName(key: string, prefix: string): string {
  const rel = key.startsWith(prefix) ? key.slice(prefix.length) : key
  return rel.endsWith("/") ? rel.slice(0, -1) : rel
}

export const keyFor = (prefix: string, fileName: string): string => prefix + fileName

export const s3Uri = (bucket: string, key: string): string => `s3://${bucket}/${key}`

/** Pretty-print JSON when it parses; otherwise return the text unchanged. */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}
