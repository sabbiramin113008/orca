import { Link } from "@tanstack/react-router"
import { ChevronRight, RotateCw } from "lucide-react"
import { CopyButton } from "@/components/CopyButton"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useFunction } from "@/features/lambda/api"
import { InvokePanel } from "@/features/lambda/InvokePanel"
import { StateText } from "@/features/lambda/FunctionsPage"
import { isActive } from "@/features/lambda/util"
import { formatBytes } from "@/lib/format"
import { useAws } from "@/lib/queries"

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="min-w-0 break-words text-muted-foreground">{label}</dt>
      <dd className="mono flex min-w-0 items-center gap-1 break-all text-xs leading-5">{children}</dd>
    </>
  )
}

/** Configuration of one function, with the invoke panel (§5.5). No create, update or deploy. */
export function FunctionPage({ name }: { name: string }) {
  const { readOnly } = useAws()
  const fn = useFunction(name)
  const c = fn.data?.config
  const env = Object.entries(c?.Environment?.Variables ?? {})
  const tags = Object.entries(fn.data?.tags ?? {})

  return (
    <div className="flex h-full flex-col overflow-auto">
      <div className="flex flex-wrap items-center gap-1 border-b px-4 py-3 text-sm">
        <Link to="/lambda" search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="text-muted-foreground hover:text-foreground">Functions</Link>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <h1 className="mono font-medium">{name}</h1>
        <CopyButton value={name} label="Copy function name" />
        <Link to="/logs/$group" params={{ group: `/aws/lambda/${name}` }} search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="ml-auto text-xs text-link hover:underline">View logs</Link>
        <Button variant="ghost" size="icon-xs" aria-label="Refresh function" onClick={() => void fn.refetch()} disabled={fn.isFetching}><RotateCw className={fn.isFetching ? "animate-spin" : ""} /></Button>
      </div>

      {fn.isLoading && <div className="space-y-2 p-4"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24 w-full" /></div>}
      {fn.error && <ErrorState error={fn.error} onRetry={() => void fn.refetch()} />}

      {c && (
        <>
          <section aria-label="Configuration" className="border-b px-4 py-3">
            <h2 className="mb-2 text-sm font-medium">Configuration</h2>
            <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
              <Row label="State"><StateText state={c.State} />{c.LastUpdateStatus && c.LastUpdateStatus !== "Successful" && <span className="text-muted-foreground">(update: {c.LastUpdateStatus})</span>}</Row>
              {c.StateReason && !isActive(c.State) && <Row label="State reason">{c.StateReason}</Row>}
              <Row label="ARN">{c.FunctionArn}<CopyButton value={c.FunctionArn ?? ""} label="Copy ARN" /></Row>
              <Row label="Runtime">{c.Runtime ?? c.PackageType ?? "-"}</Row>
              <Row label="Handler">{c.Handler ?? "-"}</Row>
              <Row label="Role">{c.Role}<CopyButton value={c.Role ?? ""} label="Copy role ARN" /></Row>
              <Row label="Memory">{c.MemorySize} MB</Row>
              <Row label="Timeout">{c.Timeout} s</Row>
              <Row label="Architecture">{(c.Architectures ?? []).join(", ") || "-"}</Row>
              <Row label="Package type">{c.PackageType ?? "-"}</Row>
              <Row label="Code size">{formatBytes(c.CodeSize)}</Row>
              <Row label="Code SHA-256">{c.CodeSha256}</Row>
              <Row label="Last modified">{c.LastModified ? new Date(c.LastModified).toLocaleString() : "-"}</Row>
              {c.Description && <Row label="Description">{c.Description}</Row>}
              {(c.Layers ?? []).length > 0 && <Row label="Layers">{c.Layers!.map((l) => l.Arn).join(", ")}</Row>}
            </dl>
          </section>

          <section aria-label="Environment variables" className="border-b px-4 py-3">
            <h2 className="mb-2 text-sm font-medium">Environment variables</h2>
            {env.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
              <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">{env.map(([k, v]) => <Row key={k} label={k}>{v}<CopyButton value={v} label={`Copy ${k}`} /></Row>)}</dl>
            )}
          </section>

          <section aria-label="Tags" className="border-b px-4 py-3">
            <h2 className="mb-2 text-sm font-medium">Tags</h2>
            {tags.length === 0 ? <p className="text-sm text-muted-foreground">No tags.</p> : (
              <ul className="flex flex-wrap gap-1.5">{tags.map(([k, v]) => <li key={k} className="mono rounded border px-1.5 py-0.5 text-xs">{k}={v}</li>)}</ul>
            )}
          </section>

          {readOnly ? (
            <p role="note" className="px-4 py-4 text-sm text-muted-foreground">Orca is in read-only mode, so functions cannot be invoked here (invoking runs the function's code).</p>
          ) : (
            <InvokePanel name={name} active={isActive(c.State)} stateText={c.State} />
          )}
        </>
      )}
    </div>
  )
}
