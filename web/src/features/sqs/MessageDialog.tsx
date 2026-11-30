import type { Message } from "@aws-sdk/client-sqs"
import { Trash2 } from "lucide-react"
import { CopyButton } from "@/components/CopyButton"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { prettyBody } from "@/features/sqs/util"

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="min-w-0 break-words text-muted-foreground">{label}</dt>
      <dd className="mono min-w-0 break-all text-xs leading-5">{children}</dd>
    </>
  )
}

/** One received message in full: body (JSON pretty-printed), attributes and system attributes. */
export function MessageDialog({ message, readOnly, alreadyDeleted, onClose, onDelete }: { message: Message | null; readOnly: boolean; alreadyDeleted: boolean; onClose: () => void; onDelete: (m: Message) => void }) {
  return (
    <Dialog open={message !== null} onOpenChange={(o) => !o && onClose()}>
      {message && <Body message={message} readOnly={readOnly} alreadyDeleted={alreadyDeleted} onDelete={onDelete} />}
    </Dialog>
  )
}

function Body({ message: m, readOnly, alreadyDeleted, onDelete }: { message: Message; readOnly: boolean; alreadyDeleted: boolean; onDelete: (m: Message) => void }) {
  const body = prettyBody(m.Body ?? "")
  const attrs = Object.entries(m.MessageAttributes ?? {})
  const sys = Object.entries(m.Attributes ?? {})
  const ts = (v: string | undefined) => (v && /^\d+$/.test(v) ? `${new Date(Number(v)).toLocaleString()}  (${v})` : (v ?? "-"))
  return (
    <DialogContent className="max-h-[92vh] overflow-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle className="mono break-all pr-6 text-base">{m.MessageId}</DialogTitle>
        <DialogDescription>{alreadyDeleted ? "This message was deleted right after it was received." : "This message is invisible to other consumers until its visibility timeout ends."}</DialogDescription>
      </DialogHeader>

      <section aria-label="Body">
        <div className="mb-1 flex items-center gap-1 text-sm font-medium">Body {body.json && <span className="text-xs font-normal text-muted-foreground">(JSON, formatted)</span>}<CopyButton value={m.Body ?? ""} label="Copy body" /></div>
        <pre tabIndex={0} className="mono max-h-72 overflow-auto whitespace-pre-wrap break-words rounded border bg-muted/40 p-3 text-xs" aria-label="Message body">{body.text}</pre>
      </section>

      <section aria-label="Message attributes">
        <h3 className="mb-2 text-sm font-medium">Message attributes</h3>
        {attrs.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1 text-sm">
            {attrs.map(([k, v]) => <Row key={k} label={k}>{v.StringValue ?? "(binary)"} <span className="text-muted-foreground">({v.DataType})</span></Row>)}
          </dl>
        )}
      </section>

      <section aria-label="System attributes">
        <h3 className="mb-2 text-sm font-medium">Details</h3>
        <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1 text-sm">
          <Row label="MD5 of body">{m.MD5OfBody ?? "-"}</Row>
          {sys.map(([k, v]) => <Row key={k} label={k}>{k.endsWith("Timestamp") ? ts(v) : v}</Row>)}
          <Row label="Receipt handle"><span className="flex items-start gap-1"><span className="break-all">{m.ReceiptHandle}</span><CopyButton value={m.ReceiptHandle ?? ""} label="Copy receipt handle" /></span></Row>
        </dl>
      </section>

      {!readOnly && !alreadyDeleted && (
        <div>
          <Button variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(m)}><Trash2 /> Delete message</Button>
        </div>
      )}
    </DialogContent>
  )
}
