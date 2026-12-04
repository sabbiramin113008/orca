import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs"
import { DynamoDBClient } from "@aws-sdk/client-dynamodb"
import { LambdaClient } from "@aws-sdk/client-lambda"
import { S3Client } from "@aws-sdk/client-s3"
import { SQSClient } from "@aws-sdk/client-sqs"

export const REGION = "us-east-1"

/** Commercial AWS regions offered in the selector. The emulator has no "list regions" call. */
export const REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2",
  "ca-central-1", "sa-east-1",
  "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1", "eu-south-1",
  "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "ap-northeast-2", "ap-northeast-3", "ap-east-1",
  "me-south-1", "af-south-1",
] as const

/** Shape of a region name, e.g. `eu-west-1`. Anything else is not accepted from the URL. */
export const REGION_PATTERN = /^[a-z]{2,}(?:-[a-z]+)+-\d$/
export const ACCOUNT_ID = "000000000000"
export const INSTANCE_HEADER = "x-console-instance"

export interface Clients {
  s3: S3Client
  dynamodb: DynamoDBClient
  sqs: SQSClient
  lambda: LambdaClient
  logs: CloudWatchLogsClient
}

export interface ClientOptions {
  /** Defaults to `<this origin>/aws` (the Orca proxy). */
  endpoint?: string
  /** Defaults to `us-east-1`. */
  region?: string
  /** For tests. */
  requestHandler?: S3Client["config"]["requestHandler"]
}

interface WithStack {
  middlewareStack: {
    add: (
      mw: (next: (args: { request: unknown }) => Promise<unknown>) => (args: { request: unknown }) => Promise<unknown>,
      opts: { step: "build"; name: string },
    ) => void
  }
}

/**
 * SDK clients that talk to the Orca proxy (§4.4). They hold only dummy credentials: the proxy
 * strips the signature and re-signs with the emulator's real keys, which never reach the browser.
 */
export function createClients(port: number, opts: ClientOptions = {}): Clients {
  const common = {
    region: opts.region ?? REGION,
    endpoint: opts.endpoint ?? `${window.location.origin}/aws`,
    credentials: { accessKeyId: "console", secretAccessKey: "console" },
    maxAttempts: 2,
    ...(opts.requestHandler ? { requestHandler: opts.requestHandler } : {}),
  }
  const wire = <T extends object>(client: T): T => {
    ;(client as unknown as WithStack).middlewareStack.add(
      (next) => (args) => {
        const req = args.request as { headers: Record<string, string> }
        req.headers[INSTANCE_HEADER] = String(port)
        return next(args)
      },
      { step: "build", name: "orcaInstance" },
    )
    return client
  }
  return {
    s3: wire(
      new S3Client({
        ...common,
        forcePathStyle: true,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      }),
    ),
    dynamodb: wire(new DynamoDBClient(common)),
    // Without this the SDK sends queue operations straight to the queue URL (the emulator), bypassing Orca.
    sqs: wire(new SQSClient({ ...common, useQueueUrlAsEndpoint: false })),
    lambda: wire(new LambdaClient(common)),
    logs: wire(new CloudWatchLogsClient(common)),
  }
}

const cache = new Map<string, Clients>()

/** One set of clients per emulator port and region. */
export function getClients(port: number, region: string = REGION): Clients {
  const k = `${port}/${region}`
  let c = cache.get(k)
  if (!c) {
    c = createClients(port, { region })
    cache.set(k, c)
  }
  return c
}

/** The regions to offer: the standard list, plus the current one and the instance default if they are not in it. */
export function regionChoices(current: string, fallback: string | undefined): string[] {
  const list: string[] = [...REGIONS]
  for (const r of [fallback, current]) if (r && !list.includes(r)) list.unshift(r)
  return list
}
