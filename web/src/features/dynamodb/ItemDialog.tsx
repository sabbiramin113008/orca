import { useMemo, useState } from "react"
import { CliPreview } from "@/components/CliPreview"
import { ErrorState } from "@/components/ErrorState"
import { JsonEditor } from "@/components/JsonEditor"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { usePutItem } from "@/features/dynamodb/api"
import { itemFromDynamoJsonText, itemFromPlainText, itemToDynamoJson, itemToPlain, sameKey, type Item } from "@/features/dynamodb/dynamo-json"
import { keyNames, type TableKeys } from "@/features/dynamodb/keys"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

type Format = "plain" | "dynamo"
const TYPE_NAME = { S: "a string", N: "a number", B: "binary" } as const

export interface ItemDialogProps {
  table: string
  keys: TableKeys
  /** `null` while closed. `"new"` to create; an item to view or edit. */
  target: Item | "new" | null
  readOnly: boolean
  onClose: () => void
  onDelete: (item: Item) => void
}

export function ItemDialog(p: ItemDialogProps) {
  return (
    <Dialog open={p.target !== null} onOpenChange={(o) => !o && p.onClose()}>
      {p.target !== null && <Body {...p} target={p.target} />}
    </Dialog>
  )
}

function templateFor(keys: TableKeys): { format: Format; text: string } {
  const list = [keys.pk, keys.sk].filter((k): k is NonNullable<typeof k> => !!k)
  if (list.some((k) => k.type === "B")) {
    // Binary keys cannot be written in plain JSON.
    return { format: "dynamo", text: JSON.stringify(Object.fromEntries(list.map((k) => [k.name, { [k.type]: k.type === "N" ? "0" : "" }])), null, 2) }
  }
  return { format: "plain", text: JSON.stringify(Object.fromEntries(list.map((k) => [k.name, k.type === "N" ? 0 : ""])), null, 2) }
}

function Body({ table, keys, target, readOnly, onDelete, onClose }: ItemDialogProps & { target: Item | "new" }) {
  const { port, region } = useAws()
  const put = usePutItem(table)
  const original = target === "new" ? null : target
  const names = keyNames(keys)

  const [{ format, text }, setDoc] = useState<{ format: Format; text: string }>(() => {
    if (original === null) return templateFor(keys)
    const plain = itemToPlain(original)
    return plain.ok ? { format: "plain", text: JSON.stringify(plain.value, null, 2) } : { format: "dynamo", text: itemToDynamoJson(original) }
  })
  const [switchError, setSwitchError] = useState<string | null>(null)

  const parsed = useMemo(() => (format === "plain" ? itemFromPlainText(text) : itemFromDynamoJsonText(text)), [format, text])

  const problem = useMemo((): string | null => {
    if (!parsed.ok) return parsed.reason
    for (const k of [keys.pk, keys.sk]) {
      if (!k) continue
      const av = parsed.value[k.name]
      if (!av) return `Missing the key attribute “${k.name}”.`
      if (!(k.type in av)) return `“${k.name}” must be ${TYPE_NAME[k.type]} (the table's key type).`
    }
    if (original && !sameKey(original, parsed.value, names)) {
      return "Key attributes cannot change when editing; that would create a different item. Delete this item and create a new one instead."
    }
    return null
  }, [parsed, keys, original, names])

  const changed = parsed.ok && (original === null || itemToDynamoJson(parsed.value) !== itemToDynamoJson(original))

  function switchTo(next: Format) {
    if (next === format) return
    if (!parsed.ok) return setSwitchError("Fix the JSON before switching format.")
    if (next === "plain") {
      const plain = itemToPlain(parsed.value)
      if (!plain.ok) return setSwitchError(`Plain JSON cannot show this item exactly. ${plain.reason}`)
      setDoc({ format: "plain", text: JSON.stringify(plain.value, null, 2) })
    } else {
      setDoc({ format: "dynamo", text: itemToDynamoJson(parsed.value) })
    }
    setSwitchError(null)
  }

  const cli = parsed.ok
    ? toCliCommand({ service: "dynamodb", operation: "PutItem", port, region, params: { TableName: table, Item: JSON.parse(itemToDynamoJson(parsed.value)) as unknown } })
    : null

  const title = original === null ? "Create item" : readOnly ? "Item" : "Edit item"
  return (
    <DialogContent className="max-h-[92vh] overflow-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {original === null ? `A new item in ${table}.` : readOnly ? `An item in ${table} (read-only mode).` : "Saving replaces the whole item (PutItem)."}
        </DialogDescription>
      </DialogHeader>

      <div role="group" aria-label="JSON format" className="inline-flex w-fit rounded-md border p-0.5 text-xs">
        {(["plain", "dynamo"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={format === f}
            onClick={() => switchTo(f)}
            className={`rounded px-2 py-1 ${format === f ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground"}`}
          >
            {f === "plain" ? "Plain JSON" : "DynamoDB JSON"}
          </button>
        ))}
      </div>
      {switchError && <p role="alert" className="text-xs text-destructive">{switchError}</p>}

      <JsonEditor value={text} onChange={(t) => { setDoc((d) => ({ ...d, text: t })); setSwitchError(null); put.reset() }} readOnly={readOnly} height="300px" ariaLabel={`Item as ${format === "plain" ? "plain" : "DynamoDB"} JSON`} />

      {!readOnly && problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      {!readOnly && cli && !problem && <CliPreview command={cli} />}
      {put.error && <ErrorState compact error={put.error} />}

      <DialogFooter className="sm:justify-between">
        <div>
          {original && !readOnly && (
            <Button type="button" variant="outline" className="text-destructive" onClick={() => onDelete(original)}>Delete item</Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={put.isPending}>{readOnly ? "Close" : "Cancel"}</Button>
          {!readOnly && (
            <Button type="button" disabled={problem !== null || !changed || put.isPending} onClick={() => parsed.ok && put.mutate(parsed.value, { onSuccess: onClose })}>
              {original === null ? "Create item" : "Save item"}
            </Button>
          )}
        </div>
      </DialogFooter>
    </DialogContent>
  )
}
