import { CopyButton } from "@/components/CopyButton"

/** A copyable multi-line shell snippet. */
export function CommandBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-1.5 text-xs font-medium">
        {title}
        <CopyButton value={code} label={`Copy ${title} commands`} />
      </div>
      <pre className="mono overflow-x-auto p-3 text-xs leading-relaxed">{code}</pre>
    </div>
  )
}
