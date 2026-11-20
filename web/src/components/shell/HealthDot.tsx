import type { InstanceStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

const STYLE: Record<InstanceStatus, string> = {
  running: "bg-success", // green only for health (§6.2.1)
  starting: "bg-warning",
  stopped: "bg-muted-foreground/50",
}

export function HealthDot({ status, className }: { status: InstanceStatus; className?: string }) {
  return <span role="img" aria-label={status} title={status} className={cn("inline-block size-2 shrink-0 rounded-full", STYLE[status], className)} />
}
