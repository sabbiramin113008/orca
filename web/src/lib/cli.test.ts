import { describe, expect, it } from "vitest"
import { kebab, shellQuote, toCliCommand } from "./cli"

const ENV = 'AWS_CONFIG_FILE="$HOME/.aws/emulator/9297/config" AWS_SHARED_CREDENTIALS_FILE="$HOME/.aws/emulator/9297/emulator_credentials"'

describe("kebab", () => {
  it("converts SDK names to CLI flags", () => {
    expect(kebab("CreateBucket")).toBe("create-bucket")
    expect(kebab("TableName")).toBe("table-name")
    expect(kebab("QueueUrl")).toBe("queue-url")
    expect(kebab("MaxNumberOfMessages")).toBe("max-number-of-messages")
    expect(kebab("DBInstanceId")).toBe("db-instance-id")
    expect(kebab("x-id")).toBe("x-id")
  })
})

describe("shellQuote", () => {
  it("leaves safe strings alone and quotes the rest", () => {
    expect(shellQuote("my-bucket")).toBe("my-bucket")
    expect(shellQuote("dir/file.txt")).toBe("dir/file.txt")
    expect(shellQuote("has space")).toBe("'has space'")
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
    expect(shellQuote("$(rm -rf /)")).toBe("'$(rm -rf /)'")
    expect(shellQuote("")).toBe("''")
  })
})

describe("toCliCommand", () => {
  it("S3 uses s3api and the emulator's files", () => {
    expect(toCliCommand({ service: "s3", operation: "CreateBucket", params: { Bucket: "photos" }, port: 9297 })).toBe(
      `${ENV} aws s3api create-bucket --bucket photos`,
    )
  })
  it("targets the chosen port", () => {
    expect(toCliCommand({ service: "sqs", operation: "ListQueues", port: 9300 })).toContain("/9300/config")
  })
  it("serialises objects as quoted JSON, numbers and booleans plainly", () => {
    const cmd = toCliCommand({
      service: "dynamodb",
      operation: "CreateTable",
      port: 9297,
      params: {
        TableName: "t",
        BillingMode: "PAY_PER_REQUEST",
        KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }],
      },
    })
    expect(cmd).toContain("aws dynamodb create-table --table-name t --billing-mode PAY_PER_REQUEST")
    expect(cmd).toContain(`--key-schema '[{"AttributeName":"pk","KeyType":"HASH"}]'`)
    const q = toCliCommand({ service: "sqs", operation: "ReceiveMessage", port: 9297, params: { QueueUrl: "https://x/q", MaxNumberOfMessages: 5, Flag: false } })
    expect(q).toContain("--queue-url https://x/q --max-number-of-messages 5 --no-flag")
  })
  it("skips undefined and null, and joins string arrays as repeated args", () => {
    const cmd = toCliCommand({ service: "lambda", operation: "Invoke", port: 9297, params: { FunctionName: "f", Payload: undefined, Qualifier: null, Names: ["a", "b c"] } })
    expect(cmd).toContain("aws lambda invoke --function-name f --names a 'b c'")
    expect(cmd).not.toContain("payload")
  })
})

describe("region", () => {
  it("adds --region only when one is given", () => {
    expect(toCliCommand({ service: "sqs", operation: "ListQueues", port: 9297 })).toBe(`${ENV} aws sqs list-queues`)
    expect(toCliCommand({ service: "sqs", operation: "ListQueues", port: 9297, region: "eu-west-1" })).toBe(`${ENV} aws sqs list-queues --region eu-west-1`)
  })
})
