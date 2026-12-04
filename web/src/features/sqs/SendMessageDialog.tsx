import { Plus, X } from "lucide-react"
import { useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useSendMessage } from "@/features/sqs/api"
import { buildSend, sendProblem, type AttrRow, type SendForm } from "@/features/sqs/util"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

let nextId = 1
const SELECT = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm"

export function SendMessageDialog({ open, queueUrl, fifo, contentBasedDedup, onClose, onSent }: { open: boolean; queueUrl: string; fifo: boolean; contentBasedDedup: boolean; onClose: () => void; onSent?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && <Body queueUrl={queueUrl} fifo={fifo} contentBasedDedup={contentBasedDedup} onClose={onClose} {...(onSent ? { onSent } : {})} />}
    </Dialog>
  )
}

function Body({ queueUrl, fifo, contentBasedDedup, onClose, onSent }: { queueUrl: string; fifo: boolean; contentBasedDedup: boolean; onClose: () => void; onSent?: () => void }) {
  const { port, region } = useAws()
  const send = useSendMessage(queueUrl)
  const [form, setForm] = useState<SendForm>({ body: "", attrs: [], fifo, contentBasedDedup, groupId: "", dedupId: "", delay: "" })
  const problem = sendProblem(form)
  const set = (p: Partial<SendForm>) => { setForm((f) => ({ ...f, ...p })); send.reset() }
  const setAttr = (id: number, p: Partial<AttrRow>) => set({ attrs: form.attrs.map((a) => (a.id === id ? { ...a, ...p } : a)) })

  const input = buildSend(queueUrl, form)
  const cli = toCliCommand({
    service: "sqs",
    operation: "SendMessage",
    port,
    region,
    params: {
      QueueUrl: input.QueueUrl,
      MessageBody: input.MessageBody,
      ...(input.MessageAttributes ? { MessageAttributes: input.MessageAttributes } : {}),
      ...("MessageGroupId" in input ? { MessageGroupId: input.MessageGroupId } : {}),
      ...("MessageDeduplicationId" in input ? { MessageDeduplicationId: input.MessageDeduplicationId } : {}),
      ...("DelaySeconds" in input ? { DelaySeconds: input.DelaySeconds } : {}),
    },
  })

  return (
    <DialogContent className="max-h-[92vh] overflow-auto sm:max-w-xl">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!problem) send.mutate(form, { onSuccess: () => { onSent?.(); onClose() } })
        }}
      >
        <DialogHeader>
          <DialogTitle>Send message</DialogTitle>
          <DialogDescription>{fifo ? "FIFO queue: messages with the same group ID are delivered in order." : "Standard queue."}</DialogDescription>
        </DialogHeader>

        <label className="flex flex-col gap-1.5 text-sm">
          Message body
          <textarea aria-label="Message body" autoFocus value={form.body} onChange={(e) => set({ body: e.target.value })} rows={6} spellCheck={false} className="mono rounded-lg border border-input bg-transparent p-2 text-xs" />
        </label>

        {fifo ? (
          <div className="grid grid-cols-2 gap-3 text-sm">
            <label className="flex flex-col gap-1.5">Message group ID<Input aria-label="Message group ID" value={form.groupId} onChange={(e) => set({ groupId: e.target.value })} className="mono" autoComplete="off" /></label>
            <label className="flex flex-col gap-1.5">Deduplication ID{contentBasedDedup ? " (optional)" : ""}<Input aria-label="Deduplication ID" value={form.dedupId} onChange={(e) => set({ dedupId: e.target.value })} className="mono" autoComplete="off" /></label>
          </div>
        ) : (
          <label className="flex w-40 flex-col gap-1.5 text-sm">Delay (seconds)<Input aria-label="Delay in seconds" value={form.delay} onChange={(e) => set({ delay: e.target.value })} className="mono" inputMode="numeric" placeholder="0" autoComplete="off" /></label>
        )}

        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center justify-between">
            <span>Message attributes</span>
            <Button type="button" variant="outline" size="xs" onClick={() => set({ attrs: [...form.attrs, { id: nextId++, name: "", type: "String", value: "" }] })}><Plus /> Add attribute</Button>
          </div>
          {form.attrs.map((a) => (
            <div key={a.id} className="flex gap-2">
              <Input aria-label="Attribute name" placeholder="name" value={a.name} onChange={(e) => setAttr(a.id, { name: e.target.value })} className="mono flex-1" autoComplete="off" />
              <select aria-label="Attribute type" value={a.type} onChange={(e) => setAttr(a.id, { type: e.target.value as "String" | "Number" })} className={SELECT}>
                <option>String</option>
                <option>Number</option>
              </select>
              <Input aria-label="Attribute value" placeholder="value" value={a.value} onChange={(e) => setAttr(a.id, { value: e.target.value })} className="mono flex-1" autoComplete="off" />
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove attribute" onClick={() => set({ attrs: form.attrs.filter((x) => x.id !== a.id) })}><X /></Button>
            </div>
          ))}
        </div>

        {problem && form.body !== "" && <p role="alert" className="text-xs text-destructive">{problem}</p>}
        <CliPreview command={cli} />
        {send.error && <ErrorState compact error={send.error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>Cancel</Button>
          <Button type="submit" disabled={problem !== null || send.isPending}>Send message</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
