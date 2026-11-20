import type { AttributeValue } from "@aws-sdk/client-dynamodb"
import { describe, expect, it } from "vitest"
import { itemFromDynamoJsonText, itemFromPlainText, itemToDynamoJson, itemToPlain, sameKey, summarize, type Item } from "./dynamo-json"

const item: Item = {
  pk: { S: "user#1" },
  age: { N: "42" },
  score: { N: "1.5" },
  active: { BOOL: true },
  nothing: { NULL: true },
  tags: { L: [{ S: "a" }, { N: "2" }, { BOOL: false }] },
  profile: { M: { name: { S: "Ann" }, address: { M: { zip: { S: "12345" } } } } },
  empty: { S: "" },
}
const plain = { pk: "user#1", age: 42, score: 1.5, active: true, nothing: null, tags: ["a", 2, false], profile: { name: "Ann", address: { zip: "12345" } }, empty: "" }

describe("plain JSON", () => {
  it("converts every plain-representable type", () => {
    expect(itemToPlain(item)).toEqual({ ok: true, value: plain })
  })
  it("round-trips: item -> plain text -> item is the same item", () => {
    const r = itemToPlain(item)
    expect(r.ok && itemFromPlainText(JSON.stringify(r.value))).toEqual({ ok: true, value: item })
  })
  it("refuses values plain JSON cannot hold exactly, naming the attribute", () => {
    const cases: [Item, RegExp][] = [
      [{ pk: { S: "a" }, big: { N: "12345678901234567890" } }, /big: the number 12345678901234567890 cannot be shown exactly/],
      [{ pk: { S: "a" }, trailing: { N: "1.50" } }, /trailing: the number 1\.50/],
      [{ pk: { S: "a" }, s: { SS: ["x"] } }, /s: sets \(SS\) need DynamoDB JSON/],
      [{ pk: { S: "a" }, n: { NS: ["1"] } }, /sets \(NS\)/],
      [{ pk: { S: "a" }, b: { B: new Uint8Array([1]) } }, /b: binary values need DynamoDB JSON/],
      [{ pk: { S: "a" }, deep: { M: { list: { L: [{ BS: [new Uint8Array([1])] }] } } } }, /deep\.list\[0\]: sets \(BS\)/],
    ]
    for (const [it, re] of cases) {
      const r = itemToPlain(it)
      expect(r.ok).toBe(false)
      expect(!r.ok && r.reason).toMatch(re)
    }
  })
  it("rejects bad input with a clear message", () => {
    expect(itemFromPlainText("{oops")).toMatchObject({ ok: false, reason: expect.stringMatching(/^Not valid JSON/) })
    expect(itemFromPlainText("[1,2]")).toEqual({ ok: false, reason: "An item must be a JSON object." })
    expect(itemFromPlainText('"x"')).toEqual({ ok: false, reason: "An item must be a JSON object." })
    expect(itemFromPlainText("null")).toEqual({ ok: false, reason: "An item must be a JSON object." })
  })
  it("maps JSON types to DynamoDB types", () => {
    expect(itemFromPlainText('{"a":"x","b":-3,"c":1e21,"d":null,"e":[],"f":{}}')).toEqual({
      ok: true,
      value: { a: { S: "x" }, b: { N: "-3" }, c: { N: "1e+21" }, d: { NULL: true }, e: { L: [] }, f: { M: {} } },
    })
  })
})

describe("DynamoDB JSON", () => {
  const all: Item = {
    ...item,
    bin: { B: new Uint8Array([0, 1, 255]) },
    ss: { SS: ["a", "b"] },
    ns: { NS: ["1", "2.5"] },
    bs: { BS: [new Uint8Array([1]), new Uint8Array([2, 3])] },
    nested: { L: [{ M: { b: { B: new Uint8Array([9]) } } }] },
    big: { N: "12345678901234567890" },
  }
  it("round-trips every type losslessly, including binary and big numbers", () => {
    const text = itemToDynamoJson(all)
    const r = itemFromDynamoJsonText(text)
    expect(r).toEqual({ ok: true, value: all })
    expect(JSON.parse(text).bin).toEqual({ B: "AAH/" })
    expect(JSON.parse(text).big).toEqual({ N: "12345678901234567890" })
  })
  it("is the wire format", () => {
    expect(JSON.parse(itemToDynamoJson({ pk: { S: "a" }, n: { N: "1" } }))).toEqual({ pk: { S: "a" }, n: { N: "1" } })
  })
  it.each([
    ['{"a":"plain"}', /a: expected an object like/],
    ['{"a":{}}', /a: an attribute value has exactly one type key \(found none\)/],
    ['{"a":{"S":"x","N":"1"}}', /exactly one type key \(found S, N\)/],
    ['{"a":{"S":1}}', /a\.S must be a string/],
    ['{"a":{"N":42}}', /a\.N must be a number written as a string/],
    ['{"a":{"N":"abc"}}', /a\.N must be a number/],
    ['{"a":{"BOOL":"true"}}', /a\.BOOL must be true or false/],
    ['{"a":{"NULL":false}}', /a\.NULL must be true/],
    ['{"a":{"SS":[1]}}', /a\.SS must be an array of strings/],
    ['{"a":{"NS":["x"]}}', /a\.NS/],
    ['{"a":{"B":"***"}}', /a\.B is not valid base64/],
    ['{"a":{"L":[{"X":1}]}}', /a\.L\[0\]: unknown type "X"/],
    ['{"a":{"M":{"k":{"S":5}}}}', /a\.M\.k\.S must be a string/],
    ['{"a":{"Q":"1"}}', /unknown type "Q"/],
    ["[]", /An item must be a JSON object/],
    ["{", /Not valid JSON/],
  ])("rejects %s", (text, re) => {
    const r = itemFromDynamoJsonText(text)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason).toMatch(re)
  })
  it("accepts numbers in scientific notation and negatives", () => {
    expect(itemFromDynamoJsonText('{"a":{"N":"-1.5e-3"},"b":{"N":".5"}}').ok).toBe(true)
  })
})

describe("helpers", () => {
  it("summarize", () => {
    const s = (av: AttributeValue) => summarize(av)
    expect(s({ S: "hi" })).toBe("hi")
    expect(s({ N: "7" })).toBe("7")
    expect(s({ BOOL: false })).toBe("false")
    expect(s({ NULL: true })).toBe("null")
    expect(s({ B: new Uint8Array(3) })).toBe("<binary 3 B>")
    expect(s({ SS: ["a", "b"] })).toBe("{a, b}")
    expect(s({ L: [{ S: "a" }] })).toBe("[1 items]")
    expect(s({ M: { a: { S: "1" }, b: { S: "2" } } })).toBe("{2 attributes}")
    expect(summarize(undefined)).toBe("")
  })
  it("sameKey compares only key attributes", () => {
    expect(sameKey({ pk: { S: "a" }, x: { N: "1" } }, { pk: { S: "a" }, x: { N: "2" } }, ["pk"])).toBe(true)
    expect(sameKey({ pk: { S: "a" } }, { pk: { S: "b" } }, ["pk"])).toBe(false)
    expect(sameKey({ pk: { S: "a" }, sk: { N: "1" } }, { pk: { S: "a" }, sk: { N: "2" } }, ["pk", "sk"])).toBe(false)
    expect(sameKey({ pk: { S: "1" } }, { pk: { N: "1" } }, ["pk"])).toBe(false)
  })
})
