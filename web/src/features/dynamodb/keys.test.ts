import { describe, expect, it } from "vitest"
import { buildCreateTable, buildQuery, keyOf, keysOf, newTableProblem, rowId, validateKeyName, validateTableName, type TableKeys } from "./keys"

const desc = (pk: [string, "S" | "N" | "B"], sk?: [string, "S" | "N" | "B"]) => ({
  KeySchema: [{ AttributeName: pk[0], KeyType: "HASH" as const }, ...(sk ? [{ AttributeName: sk[0], KeyType: "RANGE" as const }] : [])],
  AttributeDefinitions: [{ AttributeName: pk[0], AttributeType: pk[1] }, ...(sk ? [{ AttributeName: sk[0], AttributeType: sk[1] }] : []), { AttributeName: "gsi", AttributeType: "S" as const }],
})

describe("keysOf / keyOf / rowId", () => {
  it("reads names and types from DescribeTable, ignoring index-only attributes", () => {
    expect(keysOf(desc(["id", "S"], ["ts", "N"]))).toEqual({ pk: { name: "id", type: "S" }, sk: { name: "ts", type: "N" } })
    expect(keysOf(desc(["id", "B"]))).toEqual({ pk: { name: "id", type: "B" } })
    expect(keysOf(undefined)).toEqual({})
  })
  it("keyOf keeps only key attributes; rowId is stable and distinguishes types", () => {
    const k: TableKeys = { pk: { name: "id", type: "S" }, sk: { name: "ts", type: "N" } }
    const item = { id: { S: "a" }, ts: { N: "1" }, extra: { S: "x" } }
    expect(keyOf(item, k)).toEqual({ id: { S: "a" }, ts: { N: "1" } })
    expect(rowId(item, k)).toBe(rowId({ ...item, extra: { S: "y" } }, k))
    expect(rowId(item, k)).not.toBe(rowId({ id: { S: "a" }, ts: { N: "2" } }, k))
    expect(rowId({ id: { S: "1" } }, { pk: k.pk! })).not.toBe(rowId({ id: { N: "1" } }, { pk: k.pk! }))
  })
})

describe("create table", () => {
  it.each([["", null], ["ab", "Use at least 3 characters."], ["a".repeat(256), "Use at most 255 characters."], ["bad name", "Use only letters, digits, underscores, dots and hyphens."], ["Users_2026.v1-a", null]])("table name %j", (n, out) => expect(validateTableName(n)).toBe(out))
  it("key name", () => {
    expect(validateKeyName("")).toBeNull()
    expect(validateKeyName("pk")).toBeNull()
    expect(validateKeyName("x".repeat(256))).toBe("Use at most 255 characters.")
  })
  it("reports what is missing or inconsistent", () => {
    const base = { name: "users", pk: { name: "id", type: "S" as const } }
    expect(newTableProblem(base)).toBeNull()
    expect(newTableProblem({ ...base, name: "" })).toBe("Enter a table name.")
    expect(newTableProblem({ ...base, name: "x" })).toBe("Use at least 3 characters.")
    expect(newTableProblem({ ...base, pk: { name: "", type: "S" } })).toBe("Enter a partition key name.")
    expect(newTableProblem({ ...base, sk: { name: "", type: "N" } })).toBe("Enter a sort key name or remove the sort key.")
    expect(newTableProblem({ ...base, sk: { name: "id", type: "N" } })).toBe("The sort key must be a different attribute from the partition key.")
    expect(newTableProblem({ ...base, sk: { name: "ts", type: "N" } })).toBeNull()
  })
  it("builds an on-demand table with no provisioned capacity", () => {
    expect(buildCreateTable({ name: "users", pk: { name: "id", type: "S" } })).toEqual({
      TableName: "users",
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    })
    const withSort = buildCreateTable({ name: "events", pk: { name: "id", type: "S" }, sk: { name: "ts", type: "N" } })
    expect(withSort.KeySchema).toEqual([{ AttributeName: "id", KeyType: "HASH" }, { AttributeName: "ts", KeyType: "RANGE" }])
    expect(withSort.AttributeDefinitions).toHaveLength(2)
    expect(withSort).not.toHaveProperty("ProvisionedThroughput")
  })
})

describe("buildQuery", () => {
  const pkOnly: TableKeys = { pk: { name: "id", type: "S" } }
  const both: TableKeys = { pk: { name: "id", type: "S" }, sk: { name: "ts", type: "N" } }
  const strSort: TableKeys = { pk: { name: "id", type: "S" }, sk: { name: "name", type: "S" } }
  const input = (r: ReturnType<typeof buildQuery>) => (r.ok ? r.input : r.reason)

  it("partition key only", () => {
    expect(input(buildQuery("t", pkOnly, { pk: "u1", op: "eq" }))).toEqual({
      TableName: "t", KeyConditionExpression: "#pk = :pk", ExpressionAttributeNames: { "#pk": "id" }, ExpressionAttributeValues: { ":pk": { S: "u1" } },
    })
  })
  it("every sort-key operator", () => {
    const expr = (op: Parameters<typeof buildQuery>[2]["op"], extra = {}) => {
      const r = buildQuery("t", both, { pk: "u1", op, sk: "5", ...extra })
      return r.ok ? r.input.KeyConditionExpression : r.reason
    }
    expect(expr("eq")).toBe("#pk = :pk AND #sk = :sk")
    expect(expr("lt")).toBe("#pk = :pk AND #sk < :sk")
    expect(expr("le")).toBe("#pk = :pk AND #sk <= :sk")
    expect(expr("gt")).toBe("#pk = :pk AND #sk > :sk")
    expect(expr("ge")).toBe("#pk = :pk AND #sk >= :sk")
    expect(expr("between", { sk2: "9" })).toBe("#pk = :pk AND #sk BETWEEN :sk AND :sk2")
    const r = buildQuery("t", both, { pk: "u1", op: "between", sk: "5", sk2: "9" })
    expect(r.ok && r.input.ExpressionAttributeValues).toEqual({ ":pk": { S: "u1" }, ":sk": { N: "5" }, ":sk2": { N: "9" } })
  })
  it("begins_with on a string sort key", () => {
    const r = buildQuery("t", strSort, { pk: "u1", op: "begins_with", sk: "ab" })
    expect(r.ok && r.input.KeyConditionExpression).toBe("#pk = :pk AND begins_with(#sk, :sk)")
  })
  it("an empty sort value means partition-only", () => {
    const r = buildQuery("t", both, { pk: "u1", op: "gt", sk: "" })
    expect(r.ok && r.input.KeyConditionExpression).toBe("#pk = :pk")
    expect(r.ok && r.input.ExpressionAttributeNames).toEqual({ "#pk": "id" })
  })
  it("uses attribute-name placeholders so reserved words and odd names are safe", () => {
    const r = buildQuery("t", { pk: { name: "name", type: "S" }, sk: { name: "order-id", type: "S" } }, { pk: "x", op: "eq", sk: "y" })
    expect(r.ok && r.input.ExpressionAttributeNames).toEqual({ "#pk": "name", "#sk": "order-id" })
  })
  it("explains problems instead of sending a bad request", () => {
    expect(input(buildQuery("t", {}, { pk: "x", op: "eq" }))).toMatch(/Loading/)
    expect(input(buildQuery("t", pkOnly, { pk: "", op: "eq" }))).toBe("Enter a value for id.")
    expect(input(buildQuery("t", { pk: { name: "n", type: "N" } }, { pk: "abc", op: "eq" }))).toBe("n must be a number.")
    expect(input(buildQuery("t", both, { pk: "u", op: "eq", sk: "abc" }))).toBe("ts must be a number.")
    expect(input(buildQuery("t", both, { pk: "u", op: "begins_with", sk: "1" }))).toMatch(/strings only/)
    expect(input(buildQuery("t", both, { pk: "u", op: "between", sk: "1" }))).toBe("Enter the upper bound for ts.")
    expect(input(buildQuery("t", { pk: { name: "b", type: "B" } }, { pk: "x", op: "eq" }))).toMatch(/binary key/)
  })
})
