import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SERVICES } from "@/lib/services"

const GENERAL: [string, string][] = [
  ["⌘K / Ctrl+K", "Command palette"],
  ["/", "Focus the table filter"],
  ["?", "This help"],
  ["Esc", "Clear the filter, close a dialog"],
  ["↑ / ↓", "Move between table rows"],
  ["Enter", "Open the focused row"],
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Single-key shortcuts are off while you type in a field.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {[...GENERAL, ...SERVICES.map((s): [string, string] => [`g ${s.key}`, `Go to ${s.label}`])].map(([keys, what]) => (
            <div key={keys} className="contents">
              <dt><kbd className="mono rounded border bg-muted px-1.5 py-0.5 text-xs">{keys}</kbd></dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
