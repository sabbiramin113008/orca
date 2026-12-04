import { useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { buildCreateTable, newTableProblem, validateKeyName, validateTableName, type KeyType } from "@/features/dynamodb/keys"
import { useCreateTable, useDeleteTable } from "@/features/dynamodb/api"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

const SELECT = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm"

function KeyFields({ label, name, type, onName, onType, hint }: { label: string; name: string; type: KeyType; onName: (v: string) => void; onType: (t: KeyType) => void; hint: string | null }) {
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span>{label}</span>
      <div className="flex gap-2">
        <Input aria-label={`${label} name`} value={name} onChange={(e) => onName(e.target.value)} autoComplete="off" spellCheck={false} className="mono flex-1" aria-invalid={hint !== null} />
        <select aria-label={`${label} type`} value={type} onChange={(e) => onType(e.target.value as KeyType)} className={SELECT}>
          <option value="S">String</option>
          <option value="N">Number</option>
          <option value="B">Binary</option>
        </select>
      </div>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  )
}

export function CreateTableDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <CreateBody onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function CreateBody({ onClose }: { onClose: () => void }) {
  const { port, region } = useAws()
  const create = useCreateTable()
  const [name, setName] = useState("")
  const [pk, setPk] = useState("")
  const [pkType, setPkType] = useState<KeyType>("S")
  const [withSort, setWithSort] = useState(false)
  const [sk, setSk] = useState("")
  const [skType, setSkType] = useState<KeyType>("S")

  const table = { name, pk: { name: pk, type: pkType }, ...(withSort ? { sk: { name: sk, type: skType } } : {}) }
  const problem = newTableProblem(table)
  const cli = toCliCommand({
    service: "dynamodb",
    operation: "CreateTable",
    port,
    region,
    params: buildCreateTable({ name: name || "TABLE_NAME", pk: { name: pk || "PK", type: pkType }, ...(withSort ? { sk: { name: sk || "SK", type: skType } } : {}) }) as unknown as Record<string, unknown>,
  })

  return (
    <DialogContent>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!problem) create.mutate(table, { onSuccess: onClose })
        }}
      >
        <DialogHeader>
          <DialogTitle>Create table</DialogTitle>
          <DialogDescription>Tables are on-demand (pay per request), the only mode Orca creates.</DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-1.5 text-sm">
          Table name
          <Input autoFocus aria-label="Table name" aria-describedby="table-name-hint" value={name} onChange={(e) => { setName(e.target.value); create.reset() }} autoComplete="off" spellCheck={false} className="mono" aria-invalid={validateTableName(name) !== null} />
          <span id="table-name-hint" className="min-h-4 text-xs text-muted-foreground">{validateTableName(name) ?? "3 to 255 characters: letters, digits, underscores, dots and hyphens."}</span>
        </label>
        <KeyFields label="Partition key" name={pk} type={pkType} onName={setPk} onType={setPkType} hint={validateKeyName(pk)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={withSort} onChange={(e) => setWithSort(e.target.checked)} /> Add a sort key
        </label>
        {withSort && <KeyFields label="Sort key" name={sk} type={skType} onName={setSk} onType={setSkType} hint={validateKeyName(sk)} />}
        <CliPreview command={cli} />
        {create.error && <ErrorState compact error={create.error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" disabled={problem !== null || create.isPending}>Create table</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Deleting a table needs its name typed (§5.7). */
export function DeleteTableDialog({ table, onClose, onDeleted }: { table: string | null; onClose: () => void; onDeleted?: () => void }) {
  const { port, region } = useAws()
  const del = useDeleteTable()
  if (table === null) return null
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Delete table"
      description={`This permanently deletes the table “${table}” and every item in it. It cannot be undone.`}
      confirmLabel="Delete table"
      destructive
      confirmText={table}
      cli={toCliCommand({ service: "dynamodb", operation: "DeleteTable", params: { TableName: table }, port, region })}
      onConfirm={async () => {
        await del.mutateAsync(table)
        onDeleted?.()
      }}
    />
  )
}
