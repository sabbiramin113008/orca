import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  GetObjectTaggingCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3"
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { awsKey, useAws } from "@/lib/queries"
import { displayName, imageType, PREVIEW_LIMIT, prettyJson, previewKind, type PreviewKind } from "@/features/s3/objects-util"

export interface ObjectRow {
  kind: "folder" | "object"
  /** Full key (folders end with `/`). */
  key: string
  /** Name relative to the current folder. */
  name: string
  size: number | undefined
  modified: Date | undefined
}

const PAGE_SIZE = 200
const objectsKey = (port: number, region: string, bucket: string, prefix: string) => awsKey(port, region, "s3", "objects", bucket, prefix)

/** One folder level of a bucket, paged with continuation tokens (§5.2: browse by prefix as folders). */
export function useObjects(bucket: string, prefix: string) {
  const { port, region, clients } = useAws()
  return useInfiniteQuery({
    queryKey: objectsKey(port, region, bucket, prefix),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const out = await clients.s3.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix || undefined, Delimiter: "/", MaxKeys: PAGE_SIZE, ContinuationToken: pageParam }),
        { abortSignal: signal },
      )
      const folders: ObjectRow[] = (out.CommonPrefixes ?? []).flatMap((p) =>
        p.Prefix ? [{ kind: "folder" as const, key: p.Prefix, name: displayName(p.Prefix, prefix), size: undefined, modified: undefined }] : [],
      )
      const objects: ObjectRow[] = (out.Contents ?? [])
        .filter((o) => o.Key && o.Key !== prefix) // a "folder marker" object equals the prefix itself
        .map((o) => ({ kind: "object" as const, key: o.Key!, name: displayName(o.Key!, prefix), size: o.Size, modified: o.LastModified }))
      return { rows: [...folders, ...objects], next: out.IsTruncated ? out.NextContinuationToken : undefined }
    },
    getNextPageParam: (last) => last.next,
  })
}

/** Folders first, then objects, each by name. */
export function sortRows(rows: ObjectRow[]): ObjectRow[] {
  return [...rows].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1))
}

export function useDeleteObjects(bucket: string, prefix: string) {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (keys: string[]) => {
      if (keys.length === 1) {
        await clients.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: keys[0]! }))
        return
      }
      // DeleteObjects takes up to 1000 keys per call.
      for (let i = 0; i < keys.length; i += 1000) {
        const out = await clients.s3.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }),
        )
        const failed = out.Errors?.[0]
        if (failed) throw Object.assign(new Error(failed.Message ?? "Delete failed"), { name: failed.Code ?? "DeleteFailed", $metadata: {} })
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: objectsKey(port, region, bucket, prefix) }),
  })
}

export function useObjectInfo(bucket: string, key: string) {
  const { port, region, clients } = useAws()
  const head = useQuery({
    queryKey: awsKey(port, region, "s3", "object", bucket, key, "head"),
    queryFn: async () => {
      const o = await clients.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
      return {
        contentType: o.ContentType,
        size: o.ContentLength,
        modified: o.LastModified,
        etag: o.ETag,
        storageClass: o.StorageClass,
        metadata: o.Metadata ?? {},
      }
    },
  })
  const tags = useQuery({
    queryKey: awsKey(port, region, "s3", "object", bucket, key, "tags"),
    queryFn: async () => (await clients.s3.send(new GetObjectTaggingCommand({ Bucket: bucket, Key: key }))).TagSet ?? [],
  })
  return { head, tags }
}

export type PreviewData =
  | { kind: "image"; dataUrl: string }
  | { kind: "json" | "text"; text: string }
  | { kind: "none"; reason: "unsupported" | "too-large" }

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** Inline preview for text, JSON and images up to 5 MB (§5.2). Images become `data:` URLs, which the CSP allows. */
export function usePreview(bucket: string, key: string, contentType: string | undefined, size: number | undefined, enabled: boolean) {
  const { port, region, clients } = useAws()
  const kind: PreviewKind | null = previewKind(contentType, key)
  return useQuery<PreviewData>({
    enabled,
    queryKey: awsKey(port, region, "s3", "object", bucket, key, "preview"),
    queryFn: async () => {
      if (!kind) return { kind: "none", reason: "unsupported" }
      if ((size ?? 0) > PREVIEW_LIMIT) return { kind: "none", reason: "too-large" }
      const out = await clients.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
      const bytes = await out.Body!.transformToByteArray()
      if (kind === "image") return { kind, dataUrl: await toDataUrl(new Blob([bytes as BlobPart], { type: imageType(contentType, key) })) }
      const text = new TextDecoder().decode(bytes)
      return { kind, text: kind === "json" ? prettyJson(text) : text }
    },
  })
}

/** Download through the proxy and hand the bytes to the browser as a file. */
export function useDownload() {
  const { clients } = useAws()
  return useMutation({
    mutationFn: async ({ bucket, key }: { bucket: string; key: string }) => {
      const out = await clients.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
      const bytes = await out.Body!.transformToByteArray()
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: out.ContentType ?? "application/octet-stream" }))
      const a = document.createElement("a")
      a.href = url
      a.download = key.slice(key.lastIndexOf("/") + 1)
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    },
  })
}

export type UploadStatus = "queued" | "uploading" | "done" | "error"
export interface UploadItem {
  id: number
  file: File
  key: string
  status: UploadStatus
  error?: unknown
}

/** PutObject for one file. The caller schedules several at a time. */
export function usePutObject(bucket: string) {
  const { clients } = useAws()
  return (file: File, key: string) =>
    clients.s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: file, ...(file.type ? { ContentType: file.type } : {}) }))
}

export function useInvalidateObjects(bucket: string, prefix: string) {
  const { port, region } = useAws()
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: objectsKey(port, region, bucket, prefix) })
}
