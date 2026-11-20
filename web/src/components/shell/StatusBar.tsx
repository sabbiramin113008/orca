import { Activity } from "lucide-react"
import { HealthDot } from "@/components/shell/HealthDot"
import { Badge } from "@/components/ui/badge"
import { ACCOUNT_ID } from "@/lib/aws"
import { useActivity } from "@/lib/activity"
import { useInstanceContext } from "@/lib/instance"

export function StatusBar({ activityOpen, onToggleActivity }: { activityOpen: boolean; onToggleActivity: () => void }) {
  const { selected, meta } = useInstanceContext()
  const { entries } = useActivity()
  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t bg-sidebar px-3 text-xs text-muted-foreground" aria-label="Status">
      {selected ? (
        <span className="flex items-center gap-1.5">
          <HealthDot status={selected.status} />
          <span className="mono">:{selected.port}</span>
          <span>{selected.status}</span>
        </span>
      ) : (
        <span>No instance</span>
      )}
      <span className="mono" title="Account">{ACCOUNT_ID}</span>
      {meta?.readOnly && <Badge variant="outline" className="h-4 px-1.5 text-[10px] text-warning">read-only</Badge>}
      <span className="ml-auto" title="Orca version">Orca {meta?.version ?? ""}</span>
      <button
        type="button"
        onClick={onToggleActivity}
        aria-expanded={activityOpen}
        aria-controls="activity-drawer"
        className="flex items-center gap-1.5 rounded px-1.5 hover:bg-accent hover:text-foreground"
      >
        <Activity className="size-3.5" aria-hidden />
        Activity <span className="mono">({entries.length})</span>
      </button>
    </footer>
  )
}
