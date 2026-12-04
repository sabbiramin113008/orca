import { describe, expect, it } from "vitest"
import { bucketLocation } from "@/features/s3/validate"

describe("bucketLocation", () => {
  it("sends no location constraint in us-east-1 and one everywhere else", () => {
    expect(bucketLocation("us-east-1")).toEqual({})
    expect(bucketLocation("eu-west-1")).toEqual({ CreateBucketConfiguration: { LocationConstraint: "eu-west-1" } })
  })
})
