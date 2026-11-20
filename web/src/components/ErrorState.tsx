import { RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { parseAwsError } from "@/lib/awsError"

/** §6.2.4 / gotcha 7: the AWS error code and message, verbatim, plus a retry. */
export function ErrorState({ error, onRetry, compact }: { error: unknown; onRetry?: () => void; compact?: boolean }) {
  const info = parseAwsError(error)
  return (
    <div role="alert" className={compact ? "flex flex-col gap-2 rounded-md border border-destructive/40 p-3" : "mx-auto flex max-w-xl flex-col gap-3 px-6 py-10"} data-testid="error-state">
      <div className="flex items-baseline gap-2">
        <span className="mono text-sm font-semibold text-destructive">{info.code}</span>
        {info.status !== undefined && <span className="mono text-xs text-muted-foreground">HTTP {info.status}</span>}
      </div>
      <pre className="whitespace-pre-wrap break-words rounded-md border bg-muted/50 p-3 text-xs">{info.message}</pre>
      {info.source === "orca" && (
        <p className="text-xs text-muted-foreground">This message came from Orca, not from the emulator.</p>
      )}
      {info.requestId && <p className="mono text-xs text-muted-foreground">Request ID {info.requestId}</p>}
      {onRetry && (
        <div>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCw /> Retry
          </Button>
        </div>
      )}
    </div>
  )
}
