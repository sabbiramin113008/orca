import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { CliPreview } from "@/components/CliPreview"
import { ErrorState } from "@/components/ErrorState"
import { Input } from "@/components/ui/input"

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  /** When set, the user must type exactly this to enable the button (§5.7: deleting a bucket or table). */
  confirmText?: string
  /** The equivalent AWS CLI command, shown with a copy button (§5.6). */
  cli?: string
  onConfirm: () => void | Promise<void>
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  // Remount the body on each open so the typed text and pending state reset.
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <ConfirmBody {...props} />}
    </Dialog>
  )
}

function ConfirmBody({ onOpenChange, title, description, confirmLabel, destructive, confirmText, cli, onConfirm }: ConfirmDialogProps) {
  const [typed, setTyped] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const ready = confirmText === undefined || typed === confirmText

  async function run() {
    setPending(true)
    setError(undefined)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (e) {
      setError(e) // shown verbatim; the dialog stays open so the user can retry or cancel
    } finally {
      setPending(false)
    }
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {confirmText !== undefined && (
        <label className="flex flex-col gap-1.5 text-sm">
          <span>
            Type <code className="font-semibold">{confirmText}</code> to confirm
          </span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="mono" />
        </label>
      )}
      {cli && <CliPreview command={cli} />}
      {error !== undefined && <ErrorState compact error={error} />}
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
          Cancel
        </Button>
        <Button variant={destructive ? "destructive" : "default"} disabled={!ready || pending} onClick={run}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
