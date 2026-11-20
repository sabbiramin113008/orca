import { describe, expect, it } from "vitest"
import { parseAwsError } from "./awsError"

describe("parseAwsError", () => {
  it("keeps AWS code and message verbatim", () => {
    const e = Object.assign(new Error("The specified bucket does not exist"), { name: "NoSuchBucket", $metadata: { httpStatusCode: 404, requestId: "R1" } })
    expect(parseAwsError(e)).toEqual({ code: "NoSuchBucket", message: "The specified bucket does not exist", status: 404, requestId: "R1", source: "aws" })
  })
  it("falls back to UnknownError when nothing is known", () => {
    expect(parseAwsError({}).code).toBe("UnknownError")
    expect(parseAwsError(new Error("boom")).code).toBe("UnknownError")
  })
  it("marks errors produced by Orca's proxy", () => {
    const e = Object.assign(new Error("UnknownError"), { name: "UnknownError", $metadata: { httpStatusCode: 503 }, $response: { headers: { "x-orca-error": "instance_not_running" } } })
    const info = parseAwsError(e)
    expect(info.source).toBe("orca")
    expect(info.code).toBe("instance_not_running")
    expect(info.message).toMatch(/restarting/)
  })
  it("keeps the AWS-shaped code and message for read-only denials", () => {
    const e = Object.assign(new Error("Orca is running in read-only mode; PutObject is not allowed."), { name: "AccessDenied", $metadata: { httpStatusCode: 403 }, $response: { headers: { "x-orca-error": "read-only" } } })
    expect(parseAwsError(e)).toMatchObject({ code: "AccessDenied", source: "orca", message: "Orca is running in read-only mode; PutObject is not allowed." })
  })
  it("reports a network failure as such", () => {
    expect(parseAwsError(new TypeError("Failed to fetch"))).toMatchObject({ source: "network", code: "NetworkError" })
  })
})
