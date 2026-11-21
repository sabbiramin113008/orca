import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs"
import { DynamoDBClient } from "@aws-sdk/client-dynamodb"
import { LambdaClient } from "@aws-sdk/client-lambda"
import { S3Client } from "@aws-sdk/client-s3"
import { SQSClient } from "@aws-sdk/client-sqs"
import { NodeHttpHandler } from "@smithy/node-http-handler"
import https from "node:https"
import type { Stack } from "./stack"

/**
 * SDK clients that talk to the emulator directly (not through Orca), for creating test data Orca cannot
 * create itself (Lambda functions, log events). Keys and CA are read fresh, so this works after a restart.
 */
export interface EmulatorClients {
  s3: S3Client
  dynamodb: DynamoDBClient
  sqs: SQSClient
  lambda: LambdaClient
  logs: CloudWatchLogsClient
}

export function emulatorClients(stack: Stack): EmulatorClients {
  const c = stack.credentials()
  const config = {
    region: "us-east-1",
    endpoint: `https://127.0.0.1:${stack.port}`,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    requestHandler: new NodeHttpHandler({ httpsAgent: new https.Agent({ ca: c.ca }) }),
  }
  return {
    s3: new S3Client({ ...config, forcePathStyle: true, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" }),
    dynamodb: new DynamoDBClient(config),
    sqs: new SQSClient({ ...config, useQueueUrlAsEndpoint: false }),
    lambda: new LambdaClient(config),
    logs: new CloudWatchLogsClient(config),
  }
}
