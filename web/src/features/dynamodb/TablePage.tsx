import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ChevronRight, Plus, RotateCw, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { CopyButton } from "@/components/CopyButton"
import { DataTable } from "@/components/DataTable"
import { ErrorState } from "@/components/ErrorState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useDeleteItems, useItems, useTable, type ItemsMode } from "@/features/dynamodb/api"
import { itemToDynamoJson, summarize, type Item } from "@/features/dynamodb/dynamo-json"
import { ItemDialog } from "@/features/dynamodb/ItemDialog"
import { buildQuery, keyNames, keysOf, rowId, SORT_OPS, type QueryParams, type SortOp } from "@/features/dynamodb/keys"
import { DeleteTableDialog } from "@/features/dynamodb/TableDialogs"
import { StatusText } from "@/features/dynamodb/TablesPage"
import { toCliCommand } from "@/lib/cli"
import { useAws } from "@/lib/queries"

/** Everything the page keeps in the URL (§6.2.7). */
export interface TableSearch {
  /** Absent means scan. */
  mode?: "query"
  pk?: string
  op?: SortOp
  sk?: string
  sk2?: string
  q?: string
}

/** The query inputs stay local until "Run query", which moves them into the URL. */
function QueryForm({ table, keys, applied, onRun }: { table: string; keys: ReturnType<typeof keysOf>; applied: QueryParams; onRun: (f: QueryParams) => void }) {
  const [form, setForm] = useState<QueryParams>(applied)
  const built = buildQuery(table, keys, form)
  if (!keys.pk) return null
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (built.ok) onRun(form) }}>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{keys.pk.name} =</span>
        <Input className="mono h-7 w-44" value={form.pk} onChange={(e) => setForm({ ...form, pk: e.target.value })} aria-label={`${keys.pk.name} value`} autoComplete="off" spellCheck={false} />
      </label>
      {keys.sk && (
        <>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{keys.sk.name}</span>
            <select className="h-7 rounded-lg border border-input bg-transparent px-1.5 text-xs" value={form.op} onChange={(e) => setForm({ ...form, op: e.target.value as SortOp })} aria-label={`${keys.sk.name} condition`}>
              {SORT_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <Input className="mono h-7 w-36" value={form.sk ?? ""} onChange={(e) => setForm({ ...form, sk: e.target.value })} aria-label={`${keys.sk.name} value`} placeholder="any" autoComplete="off" spellCheck={false} />
          {form.op === "between" && <Input className="mono h-7 w-36" value={form.sk2 ?? ""} onChange={(e) => setForm({ ...form, sk2: e.target.value })} aria-label={`${keys.sk.name} upper bound`} autoComplete="off" spellCheck={false} />}
        </>
      )}
      <Button type="submit" size="sm" disabled={!built.ok}>Run query</Button>
      {!built.ok && form.pk !== "" && <span className="text-xs text-muted-foreground">{built.reason}</span>}
    </form>
  )
}

const MAX_COLUMNS = 12
const wire = (item: Item): unknown => JSON.parse(itemToDynamoJson(item))

export function TablePage({ table, search, onSearchChange, onDeleted }: { table: string; search: TableSearch; onSearchChange: (patch: Partial<TableSearch>) => void; onDeleted: () => void }) {
  const { port, region, readOnly } = useAws()
  const desc = useTable(table)
  const keys = useMemo(() => keysOf(desc.data), [desc.data])
  const active = desc.data?.TableStatus === "ACTIVE" || (desc.data !== undefined && desc.data.TableStatus === undefined)

  const queryMode = search.mode === "query"
  const built = useMemo(
    () => (queryMode ? buildQuery(table, keys, { pk: search.pk ?? "", op: search.op ?? "eq", sk: search.sk, sk2: search.sk2 }) : null),
    [queryMode, table, keys, search.pk, search.op, search.sk, search.sk2],
  )
  const mode: ItemsMode | null = !queryMode ? { kind: "scan" } : built?.ok ? { kind: "query", input: built.input } : null
  const items = useItems(table, mode ?? { kind: "scan" }, active && mode !== null)

  const rows = useMemo(() => items.data?.pages.flatMap((p) => p.items) ?? [], [items.data])
  const [selected, setSelected] = useState<Item[]>([])
  const [target, setTarget] = useState<Item | "new" | null>(null)
  const [deleteItems, setDeleteItems] = useState<Item[] | null>(null)
  const [deleteTable, setDeleteTable] = useState(false)
  const del = useDeleteItems(table, keys)

  const columns = useMemo<ColumnDef<Item, unknown>[]>(() => {
    const names: string[] = [...keyNames(keys)]
    for (const it of rows) for (const n of Object.keys(it)) if (!names.includes(n) && names.length < MAX_COLUMNS) names.push(n)
    return names.map((n, i) => ({
      id: n,
      accessorFn: (it: Item) => summarize(it[n]),
      header: n,
      meta: { width: i < 2 ? "minmax(160px, 2fr)" : "minmax(120px, 1.5fr)" },
      cell: ({ row }) => <span className="mono text-xs" title={summarize(row.original[n])}>{summarize(row.original[n])}</span>,
    }))
  }, [rows, keys])

  const cliBase = queryMode && built?.ok
    ? toCliCommand({ service: "dynamodb", operation: "Query", port, region, params: { TableName: table, KeyConditionExpression: built.input.KeyConditionExpression, ExpressionAttributeNames: built.input.ExpressionAttributeNames, ExpressionAttributeValues: Object.fromEntries(Object.entries(built.input.ExpressionAttributeValues ?? {}).map(([k, v]) => [k, v])) } })
    : toCliCommand({ service: "dynamodb", operation: "Scan", port, region, params: { TableName: table } })

  const deleteCli = (list: Item[]) =>
    list.length === 1
      ? toCliCommand({ service: "dynamodb", operation: "DeleteItem", port, region, params: { TableName: table, Key: wire(Object.fromEntries(keyNames(keys).map((n) => [n, list[0]![n]!]))) } })
      : toCliCommand({ service: "dynamodb", operation: "BatchWriteItem", port, region, params: { RequestItems: { [table]: list.map((it) => ({ DeleteRequest: { Key: wire(Object.fromEntries(keyNames(keys).map((n) => [n, it[n]!]))) } })) } } })

  const d = desc.data
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b px-4 py-3 text-sm">
        <Link to="/dynamodb" search={(prev) => ({ ...(prev.instance !== undefined ? { instance: prev.instance } : {}) })} className="text-muted-foreground hover:text-foreground">Tables</Link>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <h1 className="mono font-medium">{table}</h1>
        <CopyButton value={table} label="Copy table name" />
        <div className="ml-auto flex gap-2">
          {!readOnly && <Button variant="outline" size="sm" className="text-destructive" onClick={() => setDeleteTable(true)}><Trash2 /> Delete table</Button>}
        </div>
      </div>

      <section aria-label="Table details" className="border-b px-4 py-3 text-sm">
        {desc.isLoading && <Skeleton className="h-10 w-2/3" />}
        {desc.error && <ErrorState compact error={desc.error} onRetry={() => void desc.refetch()} />}
        {d && (
          <dl className="grid grid-cols-[auto_1fr_auto_1fr_auto_1fr] items-baseline gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Status</dt><dd><StatusText status={d.TableStatus} /></dd>
            <dt className="text-muted-foreground">Partition key</dt><dd className="mono text-xs">{keys.pk ? `${keys.pk.name} (${keys.pk.type})` : "-"}</dd>
            <dt className="text-muted-foreground">Sort key</dt><dd className="mono text-xs">{keys.sk ? `${keys.sk.name} (${keys.sk.type})` : "none"}</dd>
            <dt className="text-muted-foreground">Items</dt><dd className="mono text-xs">{d.ItemCount ?? "-"} <span className="text-muted-foreground">(approximate)</span></dd>
            <dt className="text-muted-foreground">Billing</dt><dd className="mono text-xs">{d.BillingModeSummary?.BillingMode ?? "-"}</dd>
            <dt className="text-muted-foreground">Indexes</dt>
            <dd className="mono text-xs">{[...(d.GlobalSecondaryIndexes ?? []).map((i) => `${i.IndexName} (GSI)`), ...(d.LocalSecondaryIndexes ?? []).map((i) => `${i.IndexName} (LSI)`)].join(", ") || "none"}</dd>
            {d.TableArn && (<><dt className="text-muted-foreground">ARN</dt><dd className="col-span-5 flex items-center gap-1"><span className="mono break-all text-xs">{d.TableArn}</span><CopyButton value={d.TableArn} label="Copy ARN" /></dd></>)}
          </dl>
        )}
      </section>

      {d && !active ? (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">
          This table is {d.TableStatus}. Items are available once it is ACTIVE; this page checks again every couple of seconds.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 border-b px-4 py-2">
            <div role="group" aria-label="Read mode" className="inline-flex rounded-md border p-0.5 text-xs">
              {(["scan", "query"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={(search.mode ?? "scan") === m} onClick={() => onSearchChange({ mode: m === "scan" ? undefined : m })} className={`rounded px-2 py-1 ${(search.mode ?? "scan") === m ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground"}`}>
                  {m === "scan" ? "Scan" : "Query"}
                </button>
              ))}
            </div>
            {queryMode && keys.pk && (
              <QueryForm
                key={JSON.stringify([search.pk, search.op, search.sk, search.sk2])}
                table={table}
                keys={keys}
                applied={{ pk: search.pk ?? "", op: search.op ?? "eq", sk: search.sk ?? "", sk2: search.sk2 ?? "" }}
                onRun={(f) => onSearchChange({ mode: "query", pk: f.pk, op: f.op, sk: f.sk || undefined, sk2: f.sk2 || undefined })}
              />
            )}
            <div className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
              <span>Same read with the AWS CLI</span>
              <CopyButton value={cliBase} label="Copy as AWS CLI" />
            </div>
          </div>

          <div className="min-h-0 flex-1">
            {queryMode && mode === null ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">{built && !built.ok ? built.reason : ""} Enter the key and run the query.</p>
            ) : (
              <DataTable
                ariaLabel={`Items in ${table}`}
                columns={columns}
                data={items.isLoading || items.error ? undefined : rows}
                isLoading={items.isLoading}
                error={items.error}
                onRetry={() => void items.refetch()}
                getRowId={(r) => rowId(r, keys)}
                selectable={!readOnly}
                onSelectionChange={setSelected}
                onRowClick={(r) => setTarget(r)}
                filter={search.q ?? ""}
                onFilterChange={(v) => onSearchChange({ q: v || undefined })}
                filterPlaceholder="Filter loaded items"
                empty={{
                  title: queryMode ? "No items match this query" : "This table has no items",
                  description: readOnly ? "Orca is in read-only mode, so items cannot be created here." : queryMode ? "Try a different key." : "Create an item to get started.",
                  ...(readOnly || queryMode ? {} : { action: <Button onClick={() => setTarget("new")}><Plus /> Create item</Button> }),
                  cli: toCliCommand({ service: "dynamodb", operation: "PutItem", port, region, params: { TableName: table, Item: { [keys.pk?.name ?? "PK"]: { [keys.pk?.type ?? "S"]: "VALUE" } } } }),
                }}
                toolbar={
                  <>
                    {!readOnly && selected.length > 0 && <Button variant="outline" size="sm" className="text-destructive" onClick={() => setDeleteItems(selected)}><Trash2 /> Delete {selected.length} selected</Button>}
                    <Button variant="outline" size="sm" onClick={() => void items.refetch()} disabled={items.isFetching} aria-label="Refresh items"><RotateCw className={items.isFetching ? "animate-spin" : ""} /></Button>
                    {!readOnly && <Button size="sm" onClick={() => setTarget("new")}><Plus /> Create item</Button>}
                  </>
                }
              />
            )}
          </div>
          {items.hasNextPage && (
            <div className="flex justify-center border-t p-2">
              <Button variant="outline" size="sm" onClick={() => void items.fetchNextPage()} disabled={items.isFetchingNextPage}>{items.isFetchingNextPage ? "Loading…" : "Load more"}</Button>
            </div>
          )}
        </>
      )}

      <ItemDialog table={table} keys={keys} target={target} readOnly={readOnly} onClose={() => setTarget(null)} onDelete={(it) => { setTarget(null); setDeleteItems([it]) }} />
      <ConfirmDialog
        open={deleteItems !== null}
        onOpenChange={(o) => !o && setDeleteItems(null)}
        title={deleteItems?.length === 1 ? "Delete item" : `Delete ${deleteItems?.length ?? 0} items`}
        description={deleteItems?.length === 1 ? "This permanently deletes the item. It cannot be undone." : `This permanently deletes ${deleteItems?.length ?? 0} items. It cannot be undone.`}
        confirmLabel={deleteItems?.length === 1 ? "Delete item" : "Delete items"}
        destructive
        {...(deleteItems ? { cli: deleteCli(deleteItems) } : {})}
        onConfirm={async () => {
          await del.mutateAsync(deleteItems!)
          setSelected([])
        }}
      />
      <DeleteTableDialog table={deleteTable ? table : null} onClose={() => setDeleteTable(false)} onDeleted={onDeleted} />
    </div>
  )
}
