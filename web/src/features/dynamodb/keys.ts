import type { AttributeValue, CreateTableCommandInput, QueryCommandInput, TableDescription } from "@aws-sdk/client-dynamodb"
import type { Item } from "@/features/dynamodb/dynamo-json"

export type KeyType = "S" | "N" | "B"
export interface KeyInfo {
  name: string
  type: KeyType
}
export interface TableKeys {
  pk?: KeyInfo
  sk?: KeyInfo
}

/** Partition and sort key (name and type) from a DescribeTable result. */
export function keysOf(t: Pick<TableDescription, "KeySchema" | "AttributeDefinitions"> | undefined): TableKeys {
  const typeOf = (name: string): KeyType => {
    const t0 = t?.AttributeDefinitions?.find((a) => a.AttributeName === name)?.AttributeType
    return t0 === "N" || t0 === "B" ? t0 : "S"
  }
  const hash = t?.KeySchema?.find((k) => k.KeyType === "HASH")?.AttributeName
  const range = t?.KeySchema?.find((k) => k.KeyType === "RANGE")?.AttributeName
  return { ...(hash ? { pk: { name: hash, type: typeOf(hash) } } : {}), ...(range ? { sk: { name: range, type: typeOf(range) } } : {}) }
}

export const keyNames = (k: TableKeys): string[] => [k.pk?.name, k.sk?.name].filter((x): x is string => !!x)

/** Only the key attributes of an item (what DeleteItem needs). */
export function keyOf(item: Item, keys: TableKeys): Item {
  const out: Item = {}
  for (const n of keyNames(keys)) if (item[n]) out[n] = item[n]
  return out
}

/** A stable id for a row: the key attributes, serialised. */
export const rowId = (item: Item, keys: TableKeys): string => JSON.stringify(keyNames(keys).map((n) => item[n]))

// ---------------------------------------------------------------- create table

const NAME_RE = /^[A-Za-z0-9_.-]+$/

export function validateTableName(name: string): string | null {
  if (name.length === 0) return null
  if (name.length < 3) return "Use at least 3 characters."
  if (name.length > 255) return "Use at most 255 characters."
  if (!NAME_RE.test(name)) return "Use only letters, digits, underscores, dots and hyphens."
  return null
}

export function validateKeyName(name: string): string | null {
  if (name.length === 0) return null
  if (name.length > 255) return "Use at most 255 characters."
  return null
}

export interface NewTable {
  name: string
  pk: KeyInfo
  sk?: KeyInfo | undefined
}

/** Whether the form is complete and consistent (the emulator still has the final say). */
export function newTableProblem(t: NewTable): string | null {
  if (!t.name || validateTableName(t.name)) return validateTableName(t.name) ?? "Enter a table name."
  if (!t.pk.name) return "Enter a partition key name."
  if (t.sk && !t.sk.name) return "Enter a sort key name or remove the sort key."
  if (t.sk && t.sk.name === t.pk.name) return "The sort key must be a different attribute from the partition key."
  return null
}

/** On-demand tables only in v1 (§8.2): `PAY_PER_REQUEST`, no provisioned capacity, no indexes. */
export function buildCreateTable(t: NewTable): CreateTableCommandInput {
  return {
    TableName: t.name,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [{ AttributeName: t.pk.name, AttributeType: t.pk.type }, ...(t.sk ? [{ AttributeName: t.sk.name, AttributeType: t.sk.type }] : [])],
    KeySchema: [{ AttributeName: t.pk.name, KeyType: "HASH" }, ...(t.sk ? [{ AttributeName: t.sk.name, KeyType: "RANGE" as const }] : [])],
  }
}

// ---------------------------------------------------------------- query

export type SortOp = "eq" | "lt" | "le" | "gt" | "ge" | "begins_with" | "between"
export const SORT_OPS: { value: SortOp; label: string }[] = [
  { value: "eq", label: "=" },
  { value: "lt", label: "<" },
  { value: "le", label: "<=" },
  { value: "gt", label: ">" },
  { value: "ge", label: ">=" },
  { value: "begins_with", label: "begins with" },
  { value: "between", label: "between" },
]
export interface QueryParams {
  pk: string
  op: SortOp
  sk?: string | undefined
  sk2?: string | undefined
}

const SYMBOL: Record<Exclude<SortOp, "begins_with" | "between">, string> = { eq: "=", lt: "<", le: "<=", gt: ">", ge: ">=" }

function typed(type: KeyType, value: string, label: string): { value: AttributeValue } | { error: string } {
  if (type === "B") return { error: `${label} is a binary key; querying by binary keys is not supported here. Use the AWS CLI.` }
  if (type === "N") return /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value) ? { value: { N: value } } : { error: `${label} must be a number.` }
  return { value: { S: value } }
}

export type BuiltQuery = { ok: true; input: Omit<QueryCommandInput, "Limit" | "ExclusiveStartKey"> } | { ok: false; reason: string }

/** Build a Query from the form: `pk = :pk` plus an optional condition on the sort key. */
export function buildQuery(table: string, keys: TableKeys, p: QueryParams): BuiltQuery {
  if (!keys.pk) return { ok: false, reason: "Loading the table's keys…" }
  if (p.pk === "") return { ok: false, reason: `Enter a value for ${keys.pk.name}.` }
  const pkv = typed(keys.pk.type, p.pk, keys.pk.name)
  if ("error" in pkv) return { ok: false, reason: pkv.error }

  const names: Record<string, string> = { "#pk": keys.pk.name }
  const values: Record<string, AttributeValue> = { ":pk": pkv.value }
  let expr = "#pk = :pk"

  const hasSk = keys.sk && p.sk !== undefined && p.sk !== ""
  if (keys.sk && hasSk) {
    if (p.op === "begins_with" && keys.sk.type === "N") return { ok: false, reason: `${keys.sk.name} is a number; "begins with" works on strings only.` }
    const skv = typed(keys.sk.type, p.sk!, keys.sk.name)
    if ("error" in skv) return { ok: false, reason: skv.error }
    names["#sk"] = keys.sk.name
    values[":sk"] = skv.value
    if (p.op === "begins_with") expr += " AND begins_with(#sk, :sk)"
    else if (p.op === "between") {
      if (!p.sk2) return { ok: false, reason: `Enter the upper bound for ${keys.sk.name}.` }
      const sk2 = typed(keys.sk.type, p.sk2, keys.sk.name)
      if ("error" in sk2) return { ok: false, reason: sk2.error }
      values[":sk2"] = sk2.value
      expr += " AND #sk BETWEEN :sk AND :sk2"
    } else expr += ` AND #sk ${SYMBOL[p.op]} :sk`
  }
  return { ok: true, input: { TableName: table, KeyConditionExpression: expr, ExpressionAttributeNames: names, ExpressionAttributeValues: values } }
}
