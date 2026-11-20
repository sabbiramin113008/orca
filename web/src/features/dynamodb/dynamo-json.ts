import type { AttributeValue } from "@aws-sdk/client-dynamodb"

export type Item = Record<string, AttributeValue>

/**
 * Two JSON views of an item (§5.3):
 *  - **plain JSON**: `{"pk": "a", "n": 42, "tags": ["x"]}`; friendly, but only for values it can hold exactly;
 *  - **DynamoDB JSON**: the wire format `{"pk": {"S": "a"}, "n": {"N": "42"}}`; lossless, supports every type.
 * Plain JSON is offered only when the conversion is exact, so editing in it can never silently change a type.
 */

export type Conversion<T> = { ok: true; value: T } | { ok: false; reason: string }
const ok = <T,>(value: T): Conversion<T> => ({ ok: true, value })
const fail = (reason: string): Conversion<never> => ({ ok: false, reason })

type Kind = "S" | "N" | "B" | "SS" | "NS" | "BS" | "BOOL" | "NULL" | "L" | "M"
const KINDS: readonly Kind[] = ["S", "N", "B", "SS", "NS", "BS", "BOOL", "NULL", "L", "M"]

function kindOf(av: AttributeValue): Kind | undefined {
  return KINDS.find((k) => k in av && (av as unknown as Record<string, unknown>)[k] !== undefined)
}

// ---------------------------------------------------------------- plain JSON

function avToPlain(av: AttributeValue, path: string): Conversion<unknown> {
  const kind = kindOf(av)
  switch (kind) {
    case "S":
      return ok((av as { S: string }).S)
    case "N": {
      const raw = (av as { N: string }).N
      const n = Number(raw)
      // Only when the JSON number would print back as exactly the same digits.
      return Number.isFinite(n) && String(n) === raw ? ok(n) : fail(`${path}: the number ${raw} cannot be shown exactly as a JSON number`)
    }
    case "BOOL":
      return ok((av as { BOOL: boolean }).BOOL)
    case "NULL":
      return ok(null)
    case "L": {
      const out: unknown[] = []
      for (const [i, v] of (av as { L: AttributeValue[] }).L.entries()) {
        const r = avToPlain(v, `${path}[${i}]`)
        if (!r.ok) return r
        out.push(r.value)
      }
      return ok(out)
    }
    case "M": {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries((av as { M: Record<string, AttributeValue> }).M)) {
        const r = avToPlain(v, `${path}.${k}`)
        if (!r.ok) return r
        out[k] = r.value
      }
      return ok(out)
    }
    case "B":
      return fail(`${path}: binary values need DynamoDB JSON`)
    case "SS":
    case "NS":
    case "BS":
      return fail(`${path}: sets (${kind}) need DynamoDB JSON`)
    default:
      return fail(`${path}: unknown attribute type`)
  }
}

export function itemToPlain(item: Item): Conversion<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(item)) {
    const r = avToPlain(v, k)
    if (!r.ok) return r
    out[k] = r.value
  }
  return ok(out)
}

function plainToAv(v: unknown, path: string): Conversion<AttributeValue> {
  if (v === null) return ok({ NULL: true })
  if (typeof v === "string") return ok({ S: v })
  if (typeof v === "boolean") return ok({ BOOL: v })
  if (typeof v === "number") return Number.isFinite(v) ? ok({ N: String(v) }) : fail(`${path}: numbers must be finite`)
  if (Array.isArray(v)) {
    const L: AttributeValue[] = []
    for (const [i, x] of v.entries()) {
      const r = plainToAv(x, `${path}[${i}]`)
      if (!r.ok) return r
      L.push(r.value)
    }
    return ok({ L })
  }
  if (typeof v === "object") {
    const M: Record<string, AttributeValue> = {}
    for (const [k, x] of Object.entries(v)) {
      const r = plainToAv(x, `${path}.${k}`)
      if (!r.ok) return r
      M[k] = r.value
    }
    return ok({ M })
  }
  return fail(`${path}: unsupported value`)
}

function parseJson(text: string): Conversion<unknown> {
  try {
    return ok(JSON.parse(text) as unknown)
  } catch (e) {
    return fail(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export function itemFromPlainText(text: string): Conversion<Item> {
  const parsed = parseJson(text)
  if (!parsed.ok) return parsed
  if (typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) return fail("An item must be a JSON object.")
  const item: Item = {}
  for (const [k, v] of Object.entries(parsed.value)) {
    const r = plainToAv(v, k)
    if (!r.ok) return r
    item[k] = r.value
  }
  return ok(item)
}

// ---------------------------------------------------------------- DynamoDB JSON (wire format)

const toB64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))
const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

function avToWire(av: AttributeValue): unknown {
  const kind = kindOf(av)
  const a = av as unknown as Record<string, unknown>
  switch (kind) {
    case "B":
      return { B: toB64(a["B"] as Uint8Array) }
    case "BS":
      return { BS: (a["BS"] as Uint8Array[]).map(toB64) }
    case "L":
      return { L: (a["L"] as AttributeValue[]).map(avToWire) }
    case "M":
      return { M: Object.fromEntries(Object.entries(a["M"] as Record<string, AttributeValue>).map(([k, v]) => [k, avToWire(v)])) }
    case undefined:
      return av
    default:
      return { [kind]: a[kind] }
  }
}

export const itemToDynamoJson = (item: Item): string =>
  JSON.stringify(Object.fromEntries(Object.entries(item).map(([k, v]) => [k, avToWire(v)])), null, 2)

const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function wireToAv(v: unknown, path: string): Conversion<AttributeValue> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(`${path}: expected an object like {"S": "text"}`)
  const keys = Object.keys(v)
  if (keys.length !== 1) return fail(`${path}: an attribute value has exactly one type key (found ${keys.length ? keys.join(", ") : "none"})`)
  const kind = keys[0] as string
  const x = (v as Record<string, unknown>)[kind]
  const isStr = (y: unknown): y is string => typeof y === "string"
  switch (kind) {
    case "S":
      return isStr(x) ? ok({ S: x }) : fail(`${path}.S must be a string`)
    case "N":
      return isStr(x) && NUMBER.test(x) ? ok({ N: x }) : fail(`${path}.N must be a number written as a string, like "42"`)
    case "B":
      try {
        return isStr(x) ? ok({ B: fromB64(x) }) : fail(`${path}.B must be a base64 string`)
      } catch {
        return fail(`${path}.B is not valid base64`)
      }
    case "BOOL":
      return typeof x === "boolean" ? ok({ BOOL: x }) : fail(`${path}.BOOL must be true or false`)
    case "NULL":
      return x === true ? ok({ NULL: true }) : fail(`${path}.NULL must be true`)
    case "SS":
      return Array.isArray(x) && x.every(isStr) ? ok({ SS: x }) : fail(`${path}.SS must be an array of strings`)
    case "NS":
      return Array.isArray(x) && x.every((y) => isStr(y) && NUMBER.test(y)) ? ok({ NS: x as string[] }) : fail(`${path}.NS must be an array of numbers written as strings`)
    case "BS":
      try {
        return Array.isArray(x) && x.every(isStr) ? ok({ BS: x.map(fromB64) }) : fail(`${path}.BS must be an array of base64 strings`)
      } catch {
        return fail(`${path}.BS contains invalid base64`)
      }
    case "L": {
      if (!Array.isArray(x)) return fail(`${path}.L must be an array`)
      const L: AttributeValue[] = []
      for (const [i, e] of x.entries()) {
        const r = wireToAv(e, `${path}.L[${i}]`)
        if (!r.ok) return r
        L.push(r.value)
      }
      return ok({ L })
    }
    case "M": {
      if (typeof x !== "object" || x === null || Array.isArray(x)) return fail(`${path}.M must be an object`)
      const M: Record<string, AttributeValue> = {}
      for (const [k, e] of Object.entries(x)) {
        const r = wireToAv(e, `${path}.M.${k}`)
        if (!r.ok) return r
        M[k] = r.value
      }
      return ok({ M })
    }
    default:
      return fail(`${path}: unknown type "${kind}" (use S, N, B, BOOL, NULL, SS, NS, BS, L or M)`)
  }
}

export function itemFromDynamoJsonText(text: string): Conversion<Item> {
  const parsed = parseJson(text)
  if (!parsed.ok) return parsed
  if (typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) return fail("An item must be a JSON object.")
  const item: Item = {}
  for (const [k, v] of Object.entries(parsed.value)) {
    const r = wireToAv(v, k)
    if (!r.ok) return r
    item[k] = r.value
  }
  return ok(item)
}

// ---------------------------------------------------------------- display helpers

/** Short one-line text for a table cell. */
export function summarize(av: AttributeValue | undefined): string {
  if (!av) return ""
  const kind = kindOf(av)
  const a = av as unknown as Record<string, unknown>
  switch (kind) {
    case "S":
      return a["S"] as string
    case "N":
      return a["N"] as string
    case "BOOL":
      return String(a["BOOL"])
    case "NULL":
      return "null"
    case "B":
      return `<binary ${(a["B"] as Uint8Array).length} B>`
    case "SS":
    case "NS":
      return `{${(a[kind] as string[]).join(", ")}}`
    case "BS":
      return `<${(a["BS"] as Uint8Array[]).length} binary values>`
    case "L":
      return `[${(a["L"] as AttributeValue[]).length} items]`
    case "M":
      return `{${Object.keys(a["M"] as object).length} attributes}`
    default:
      return ""
  }
}

/** Do two items agree on every key attribute? Used to stop an edit from silently creating a different item. */
export function sameKey(a: Item, b: Item, keyNames: string[]): boolean {
  return keyNames.every((k) => JSON.stringify(avToWire(a[k] ?? { NULL: true })) === JSON.stringify(avToWire(b[k] ?? { NULL: true })))
}
