import { Play } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { CopyButton } from "@/components/CopyButton"
import { ErrorState } from "@/components/ErrorState"
import { JsonEditor } from "@/components/JsonEditor"
import { Button } from "@/components/ui/button"
import { useInvoke, type InvokeResult } from "@/features/lambda/api"
import { parseFunctionError, parseLog, parseReport, payloadProblem, type InvocationType } from "@/features/lambda/util"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

const LOG_STYLE = { start: "text-muted-foreground", end: "text-muted-foreground", report: "text-muted-foreground", error: "text-destructive", text: "" } as const

/** Invoke a function with a JSON payload and show the response and the log tail (§5.5). */
export function InvokePanel({ name, active, stateText }: { name: string; active: boolean; stateText: string | undefined }) {
  const { port, region } = useAws()
  const invoke = useInvoke(name)
  const [payload, setPayload] = useState("{}")
  const [type, setType] = useState<InvocationType>("RequestResponse")
  const problem = payloadProblem(payload)
  const cli =
    toCliCommand({
      service: "lambda",
      operation: "Invoke",
      port,
      region,
      params: { FunctionName: name, ...(type === "Event" ? { InvocationType: "Event" } : { LogType: "Tail" }), CliBinaryFormat: "raw-in-base64-out", Payload: payload.trim() === "" ? "{}" : payload },
    }) + " response.json"

  return (
    <section aria-label="Invoke" className="flex flex-col gap-3 px-4 py-4">
      <h2 className="text-sm font-medium">Invoke</h2>
      <p role="note" className="max-w-3xl text-xs text-muted-foreground">Invoking runs the function's code and may have side effects.</p>

      <fieldset className="flex gap-4 text-sm">
        <legend className="sr-only">Invocation type</legend>
        <label className="flex items-center gap-2"><input type="radio" name="inv" checked={type === "RequestResponse"} onChange={() => setType("RequestResponse")} /> Wait for the response</label>
        <label className="flex items-center gap-2"><input type="radio" name="inv" checked={type === "Event"} onChange={() => setType("Event")} /> Asynchronous (Event)</label>
      </fieldset>

      <div className="max-w-3xl">
        <div className="mb-1 text-xs text-muted-foreground">Payload (JSON)</div>
        <JsonEditor value={payload} onChange={setPayload} height="160px" ariaLabel="Invoke payload" />
        {problem && payload !== "{}" && <p role="alert" className="mt-1 text-xs text-destructive">{problem}</p>}
      </div>

      <div className="max-w-3xl"><CliPreview command={cli} /></div>

      <div className="flex items-center gap-3">
        <Button disabled={!active || problem !== null || invoke.isPending} onClick={() => invoke.mutate({ payload, type })}>
          <Play /> {invoke.isPending ? "Invoking…" : "Invoke"}
        </Button>
        {!active && <span role="status" className="text-xs text-warning">This function is {stateText}. It can be invoked once it is Active.</span>}
      </div>

      {invoke.error && <div className="max-w-3xl"><ErrorState compact error={invoke.error} /></div>}
      {invoke.data && <Result r={invoke.data} />}
    </section>
  )
}

function Result({ r }: { r: InvokeResult }) {
  const failed = r.functionError !== undefined
  const err = failed ? parseFunctionError(r.payload.text) : {}
  const report = parseReport(r.log)
  // The result appears below the editor and the CLI preview, often off-screen: bring it into view.
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [r])
  return (
    <div ref={ref} className="flex max-w-3xl flex-col gap-3 rounded-md border p-3" aria-label="Invocation result" role="region">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
        <span className="mono font-medium">HTTP {r.status}</span>
        {r.type === "RequestResponse" && <span className="mono text-muted-foreground">{report.durationMs !== undefined ? `${report.durationMs} ms in the function` : ""}</span>}
        <span className="mono text-muted-foreground">{r.elapsedMs} ms round trip</span>
        {r.executedVersion && <span className="mono text-muted-foreground">version {r.executedVersion}</span>}
        {r.requestId && <span className="mono flex items-center gap-1 text-muted-foreground">request {r.requestId}<CopyButton value={r.requestId} label="Copy request ID" /></span>}
      </div>

      {r.type === "Event" ? (
        <p className="text-sm text-muted-foreground">Accepted for asynchronous execution. There is no response or log to show; look in the function's CloudWatch log group.</p>
      ) : (
        <>
          {failed && (
            <div role="alert" className="rounded-md border border-destructive/40 p-3" data-testid="function-error">
              <div className="flex items-baseline gap-2"><span className="mono text-sm font-semibold text-destructive">Function error</span><span className="mono text-xs text-muted-foreground">{r.functionError}</span></div>
              {err.errorType && <div className="mono mt-1 text-sm">{err.errorType}</div>}
              {err.errorMessage && <pre className="mono mt-1 whitespace-pre-wrap break-words text-xs">{err.errorMessage}</pre>}
              {err.stackTrace && err.stackTrace.length > 0 && <pre tabIndex={0} aria-label="Stack trace" className="mono mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded border bg-muted/40 p-2 text-xs">{err.stackTrace.join("")}</pre>}
            </div>
          )}

          <section aria-label="Response">
            <div className="mb-1 flex items-center gap-1 text-sm font-medium">{failed ? "Error payload" : "Response"}<CopyButton value={r.payload.text} label="Copy response" /></div>
            {r.payload.text === "" ? <p className="text-sm text-muted-foreground">The function returned nothing.</p> : <pre tabIndex={0} className="mono max-h-72 overflow-auto whitespace-pre-wrap break-words rounded border bg-muted/40 p-3 text-xs" aria-label="Response payload">{r.payload.text}</pre>}
          </section>

          <section aria-label="Log output">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              Log output <span className="text-xs font-normal text-muted-foreground">(last 4 KB)</span>
              {report.billedMs !== undefined && <span className="mono text-xs font-normal text-muted-foreground">billed {report.billedMs} ms · {report.maxMemoryMb ?? "?"} of {report.memorySizeMb ?? "?"} MB</span>}
              <CopyButton value={r.log} label="Copy log" />
            </div>
            {r.log === "" ? <p className="text-sm text-muted-foreground">No log output was returned.</p> : (
              <pre tabIndex={0} className="mono max-h-72 overflow-auto rounded border bg-muted/40 p-3 text-xs" aria-label="Log tail">
                {parseLog(r.log).map((l, i) => <div key={i} className={LOG_STYLE[l.kind]} data-kind={l.kind}>{l.text || " "}</div>)}
              </pre>
            )}
          </section>
        </>
      )}
    </div>
  )
}
