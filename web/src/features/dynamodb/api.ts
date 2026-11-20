import {
  BatchWriteItemCommand,
  CreateTableCommand,
  DeleteItemCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  ListTablesCommand,
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  type AttributeValue,
  type QueryCommandInput,
  type TableDescription,
} from "@aws-sdk/client-dynamodb"
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Item } from "@/features/dynamodb/dynamo-json"
import { buildCreateTable, keyOf, keysOf, type KeyInfo, type NewTable, type TableKeys } from "@/features/dynamodb/keys"
import { awsKey, useAws } from "@/lib/queries"

export interface TableRow {
  name: string
  status: string | undefined
  pk: KeyInfo | undefined
  sk: KeyInfo | undefined
  items: number | undefined
  billing: string | undefined
  created: Date | undefined
  /** DescribeTable failed for this table (e.g. it was just deleted). */
  describeError?: unknown
}

const settled = (s: string | undefined) => s === undefined || s === "ACTIVE"

function toRow(name: string, t: TableDescription | undefined, describeError?: unknown): TableRow {
  const k = keysOf(t)
  return {
    name,
    status: t?.TableStatus,
    pk: k.pk,
    sk: k.sk,
    items: t?.ItemCount,
    billing: t?.BillingModeSummary?.BillingMode ?? (t?.ProvisionedThroughput ? "PROVISIONED" : undefined),
    created: t?.CreationDateTime,
    ...(describeError ? { describeError } : {}),
  }
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

/** All tables with their status and keys. Polls while any table is still being created or deleted. */
export function useTables() {
  const { port, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, "dynamodb", "tables"),
    queryFn: async ({ signal }): Promise<TableRow[]> => {
      const names: string[] = []
      let start: string | undefined
      do {
        const out = await clients.dynamodb.send(new ListTablesCommand({ ExclusiveStartTableName: start }), { abortSignal: signal })
        names.push(...(out.TableNames ?? []))
        start = out.LastEvaluatedTableName
      } while (start)
      return mapLimit(names, 6, async (name) => {
        try {
          const d = await clients.dynamodb.send(new DescribeTableCommand({ TableName: name }), { abortSignal: signal })
          return toRow(name, d.Table)
        } catch (e) {
          return toRow(name, undefined, e)
        }
      })
    },
    refetchInterval: (q) => (q.state.data?.some((t) => !settled(t.status)) ? 2000 : false),
  })
}

export function useTable(name: string) {
  const { port, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, "dynamodb", "table", name),
    queryFn: async ({ signal }) => (await clients.dynamodb.send(new DescribeTableCommand({ TableName: name }), { abortSignal: signal })).Table!,
    refetchInterval: (q) => (settled(q.state.data?.TableStatus) ? false : 2000),
  })
}

export function useCreateTable() {
  const { port, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (t: NewTable) => clients.dynamodb.send(new CreateTableCommand(buildCreateTable(t))),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, "dynamodb", "tables") }),
  })
}

export function useDeleteTable() {
  const { port, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => clients.dynamodb.send(new DeleteTableCommand({ TableName: name })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, "dynamodb", "tables") }),
  })
}

// ---------------------------------------------------------------- items

export const PAGE_SIZE = 50

export type ItemsMode = { kind: "scan" } | { kind: "query"; input: Omit<QueryCommandInput, "Limit" | "ExclusiveStartKey"> }

/** Scan or query a table a page at a time (§5.3). Disabled until the table is ACTIVE. */
export function useItems(table: string, mode: ItemsMode, enabled: boolean) {
  const { port, clients } = useAws()
  return useInfiniteQuery({
    enabled,
    queryKey: awsKey(port, "dynamodb", "items", table, mode),
    initialPageParam: undefined as Record<string, AttributeValue> | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const out =
        mode.kind === "scan"
          ? await clients.dynamodb.send(new ScanCommand({ TableName: table, Limit: PAGE_SIZE, ExclusiveStartKey: pageParam }), { abortSignal: signal })
          : await clients.dynamodb.send(new QueryCommand({ ...mode.input, Limit: PAGE_SIZE, ExclusiveStartKey: pageParam }), { abortSignal: signal })
      return { items: (out.Items ?? []) as Item[], next: out.LastEvaluatedKey }
    },
    getNextPageParam: (last) => last.next,
  })
}

export function usePutItem(table: string) {
  const { port, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (item: Item) => clients.dynamodb.send(new PutItemCommand({ TableName: table, Item: item })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, "dynamodb", "items", table) }),
  })
}

export function useDeleteItems(table: string, keys: TableKeys) {
  const { port, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (items: Item[]) => {
      const ks = items.map((i) => keyOf(i, keys))
      if (ks.length === 1) {
        await clients.dynamodb.send(new DeleteItemCommand({ TableName: table, Key: ks[0]! }))
        return
      }
      // BatchWriteItem takes up to 25 requests per call; anything unprocessed is reported, not dropped.
      for (let i = 0; i < ks.length; i += 25) {
        const out = await clients.dynamodb.send(
          new BatchWriteItemCommand({ RequestItems: { [table]: ks.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) } }),
        )
        const left = out.UnprocessedItems?.[table]?.length ?? 0
        if (left > 0) throw Object.assign(new Error(`${left} item${left === 1 ? " was" : "s were"} not deleted (the emulator returned them as unprocessed). Try again.`), { name: "UnprocessedItems", $metadata: {} })
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: awsKey(port, "dynamodb", "items", table) }),
  })
}
