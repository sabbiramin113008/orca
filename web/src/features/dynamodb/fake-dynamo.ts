import type { AttributeValue } from "@aws-sdk/client-dynamodb"
import type { Item } from "@/features/dynamodb/dynamo-json"

export interface FakeTable {
  pk: [string, "S" | "N" | "B"]
  sk?: [string, "S" | "N" | "B"]
  status: string
  items: Item[]
}

/** In-memory DynamoDB answering the calls Orca makes, with the emulator's habits (async CREATING, paging). */
export const ddb = {
  tables: new Map<string, unknown>(),
  calls: [] as { name: string; input: Record<string, any> }[], // eslint-disable-line @typescript-eslint/no-explicit-any
  createStatus: "ACTIVE",
  listPage: 100,
  failList: false,
}
export const calls = (n: string) => ddb.calls.filter((c) => c.name === n)
const tbl = (n: string) => ddb.tables.get(n) as FakeTable | undefined
const must = (n: string): FakeTable => {
  const t = tbl(n)
  if (!t) throw err("ResourceNotFoundException", "Requested resource not found")
  return t
}
const err = (name: string, message: string, status = 400) => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, requestId: "R" } })
const val = (a: AttributeValue | undefined): string => (a ? Object.values(a)[0] as string : "")
const cmp = (t: "S" | "N" | "B", a: string, b: string) => (t === "N" ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0)

export function describe(name: string) {
  const t = tbl(name)
  if (!t) throw err("ResourceNotFoundException", "Requested resource not found")
  return {
    Table: {
      TableName: name,
      TableStatus: t.status,
      KeySchema: [{ AttributeName: t.pk[0], KeyType: "HASH" }, ...(t.sk ? [{ AttributeName: t.sk[0], KeyType: "RANGE" }] : [])],
      AttributeDefinitions: [{ AttributeName: t.pk[0], AttributeType: t.pk[1] }, ...(t.sk ? [{ AttributeName: t.sk[0], AttributeType: t.sk[1] }] : [])],
      ItemCount: t.items.length,
      BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" },
      CreationDateTime: new Date("2026-11-20T10:00:00Z"),
      TableArn: `arn:aws:dynamodb:us-east-1:000000000000:table/${name}`,
    },
  }
}
const keyId = (t: FakeTable, it: Item) => JSON.stringify([it[t.pk[0]], t.sk ? it[t.sk[0]] : null])

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function send(cmd: { constructor: { name: string }; input: Record<string, any> }): Promise<unknown> {
  const name = cmd.constructor.name
  const i = cmd.input
  ddb.calls.push({ name, input: i })
  switch (name) {
    case "ListTablesCommand": {
      if (ddb.failList) throw err("InternalServerError", "Internal server error", 500)
      const all = [...ddb.tables.keys()].sort()
      const start = i.ExclusiveStartTableName ? all.indexOf(i.ExclusiveStartTableName) + 1 : 0
      const page = all.slice(start, start + ddb.listPage)
      return { TableNames: page, LastEvaluatedTableName: start + page.length < all.length ? page.at(-1) : undefined }
    }
    case "DescribeTableCommand":
      return describe(i.TableName)
    case "CreateTableCommand": {
      if (tbl(i.TableName)) throw err("ResourceInUseException", `Table already exists: ${i.TableName}`)
      const hash = i.KeySchema.find((k: { KeyType: string }) => k.KeyType === "HASH").AttributeName
      const range = i.KeySchema.find((k: { KeyType: string }) => k.KeyType === "RANGE")?.AttributeName
      const type = (n: string) => i.AttributeDefinitions.find((a: { AttributeName: string }) => a.AttributeName === n).AttributeType
      ddb.tables.set(i.TableName, { pk: [hash, type(hash)], ...(range ? { sk: [range, type(range)] } : {}), status: ddb.createStatus, items: [] } satisfies FakeTable)
      return { TableDescription: describe(i.TableName).Table }
    }
    case "DeleteTableCommand":
      describe(i.TableName)
      ddb.tables.delete(i.TableName)
      return {}
    case "ScanCommand":
    case "QueryCommand": {
      const t = must(i.TableName)
      if (t.status !== "ACTIVE") throw err("ResourceNotFoundException", "Requested resource not found")
      let items = [...t.items].sort((a, b) => cmp(t.pk[1], val(a[t.pk[0]]), val(b[t.pk[0]])) || (t.sk ? cmp(t.sk[1], val(a[t.sk[0]]), val(b[t.sk[0]])) : 0))
      if (name === "QueryCommand") {
        const v = i.ExpressionAttributeValues
        const expr: string = i.KeyConditionExpression
        items = items.filter((it) => {
          if (val(it[t.pk[0]]) !== val(v[":pk"])) return false
          if (!t.sk) return true
          const s = val(it[t.sk[0]])
          const sv = val(v[":sk"])
          if (expr.includes("begins_with")) return s.startsWith(sv)
          if (expr.includes("BETWEEN")) return cmp(t.sk[1], s, sv) >= 0 && cmp(t.sk[1], s, val(v[":sk2"])) <= 0
          if (expr.includes("#sk <=")) return cmp(t.sk[1], s, sv) <= 0
          if (expr.includes("#sk >=")) return cmp(t.sk[1], s, sv) >= 0
          if (expr.includes("#sk <")) return cmp(t.sk[1], s, sv) < 0
          if (expr.includes("#sk >")) return cmp(t.sk[1], s, sv) > 0
          if (expr.includes("#sk =")) return cmp(t.sk[1], s, sv) === 0
          return true
        })
      }
      const startIdx = i.ExclusiveStartKey ? items.findIndex((it) => keyId(t, it) === JSON.stringify([i.ExclusiveStartKey[t.pk[0]], t.sk ? i.ExclusiveStartKey[t.sk[0]] : null])) + 1 : 0
      const page = items.slice(startIdx, startIdx + (i.Limit ?? 1000))
      const more = startIdx + page.length < items.length
      const last = page.at(-1)
      return { Items: page, Count: page.length, LastEvaluatedKey: more && last ? { [t.pk[0]]: last[t.pk[0]], ...(t.sk ? { [t.sk[0]]: last[t.sk[0]] } : {}) } : undefined }
    }
    case "PutItemCommand": {
      const t = must(i.TableName)
      t.items = [...t.items.filter((it) => keyId(t, it) !== keyId(t, i.Item)), i.Item]
      return {}
    }
    case "DeleteItemCommand": {
      const t = must(i.TableName)
      t.items = t.items.filter((it) => keyId(t, it) !== keyId(t, i.Key))
      return {}
    }
    case "BatchWriteItemCommand": {
      const t = must(Object.keys(i.RequestItems)[0]!)
      for (const r of Object.values(i.RequestItems)[0] as { DeleteRequest: { Key: Item } }[]) t.items = t.items.filter((it) => keyId(t, it) !== keyId(t, r.DeleteRequest.Key))
      return { UnprocessedItems: {} }
    }
  }
  throw new Error("unexpected " + name)
}

export function reset() {
  ddb.tables = new Map()
  ddb.calls = []
  ddb.createStatus = "ACTIVE"
  ddb.listPage = 100
  ddb.failList = false
}
export const addTable = (name: string, t: Partial<FakeTable> & Pick<FakeTable, "pk">) => ddb.tables.set(name, { status: "ACTIVE", items: [], ...t } satisfies FakeTable)
export const S = (v: string): AttributeValue => ({ S: v })
export const N = (v: string | number): AttributeValue => ({ N: String(v) })
