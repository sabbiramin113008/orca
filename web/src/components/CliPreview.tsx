import { CopyButton } from "@/components/CopyButton"

/** "Copy as AWS CLI" (§5.6): the exact command that does what this dialog is about to do. */
export function CliPreview({ command }: { command: string }) {
  return (
    <div className="rounded-md border bg-muted/50 p-2" data-testid="cli-preview">
      <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
        Same thing with the AWS CLI
        <CopyButton value={command} label="Copy as AWS CLI" />
      </div>
      <code className="block whitespace-pre-wrap break-all text-xs">{command}</code>
    </div>
  )
}
