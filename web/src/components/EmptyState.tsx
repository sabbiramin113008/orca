import type { ReactNode } from "react"
import { CopyButton } from "@/components/CopyButton"

/** §6.2.4: one sentence, the primary action, and the CLI command that does the same thing. */
export function EmptyState({
  title,
  description,
  action,
  cli,
  level = 2,
}: {
  /** Heading level of the title: 1 when the empty state is the whole page. */
  level?: 1 | 2
  title: string
  description?: string
  action?: ReactNode
  cli?: string
}) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-12 text-center" data-testid="empty-state">
      {level === 1 ? <h1 className="text-base font-medium">{title}</h1> : <h2 className="text-base font-medium">{title}</h2>}
      {description && <p className="text-muted-foreground">{description}</p>}
      {action}
      {cli && (
        <div className="mt-2 flex w-full items-start gap-1 rounded-md border bg-muted/50 p-2 text-left">
          <code className="min-w-0 flex-1 break-all text-xs">{cli}</code>
          <CopyButton value={cli} label="Copy command" />
        </div>
      )}
    </div>
  )
}
