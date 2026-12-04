/**
 * "Copy as AWS CLI" (§5.6): turn an SDK-style operation + params into the equivalent `aws` command,
 * prefixed with the emulator's config and credentials files so it runs against the same instance.
 */

export type CliService = "s3" | "dynamodb" | "sqs" | "lambda" | "logs"

const CLI_NAME: Record<CliService, string> = {
  s3: "s3api",
  dynamodb: "dynamodb",
  sqs: "sqs",
  lambda: "lambda",
  logs: "logs",
}

/** `CreateBucket` -> `create-bucket`, `TableName` -> `table-name`, `DBInstance` -> `db-instance`. */
export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
}

/** POSIX single-quote a value unless it is plainly safe. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function argValue(v: unknown): string {
  return typeof v === "string" ? shellQuote(v) : shellQuote(JSON.stringify(v))
}

export interface CliInput {
  service: CliService
  /** SDK operation name, e.g. `CreateBucket`. */
  operation: string
  /** SDK-style params, e.g. `{ Bucket: "photos" }`. `undefined` values are skipped. */
  params?: Record<string, unknown>
  /** Emulator port the command should target. */
  port: number
  /** Region the command should target (adds `--region`). */
  region?: string
}

export function toCliCommand({ service, operation, params = {}, port, region }: CliInput): string {
  const env =
    `AWS_CONFIG_FILE="$HOME/.aws/emulator/${port}/config" ` +
    `AWS_SHARED_CREDENTIALS_FILE="$HOME/.aws/emulator/${port}/emulator_credentials"`
  const parts = [env, "aws", CLI_NAME[service], kebab(operation)]
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    const flag = `--${kebab(key)}`
    if (typeof value === "boolean") {
      parts.push(value ? flag : `--no-${kebab(key)}`)
    } else if (Array.isArray(value) && value.every((x) => typeof x === "string" || typeof x === "number")) {
      parts.push(flag, ...value.map((x) => shellQuote(String(x))))
    } else if (typeof value === "number") {
      parts.push(flag, String(value))
    } else {
      parts.push(flag, argValue(value))
    }
  }
  if (region) parts.push("--region", region)
  return parts.join(" ")
}
