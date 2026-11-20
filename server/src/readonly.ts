import type { ServerResponse } from "node:http";

/**
 * `--read-only` allow-lists (§5.7). Anything not listed is denied, including every service the
 * v1 UI does not use. Deliberate choices:
 * - SQS `ReceiveMessage` is allowed: it is how messages are viewed, though it changes visibility (§5.4).
 * - Lambda `Invoke` is a POST, so it is blocked: invoking runs code.
 */
const DYNAMODB = new Set([
  "BatchGetItem", "DescribeBackup", "DescribeContinuousBackups", "DescribeEndpoints", "DescribeLimits",
  "DescribeTable", "DescribeTimeToLive", "GetItem", "ListBackups", "ListTables", "ListTagsOfResource",
  "Query", "Scan",
]);
const SQS = new Set([
  "GetQueueAttributes", "GetQueueUrl", "ListDeadLetterSourceQueues", "ListMessageMoveTasks",
  "ListQueues", "ListQueueTags", "ReceiveMessage",
]);
const LOGS = new Set([
  "DescribeLogGroups", "DescribeLogStreams", "DescribeMetricFilters", "DescribeSubscriptionFilters",
  "FilterLogEvents", "GetLogEvents", "GetLogGroupFields", "GetLogRecord", "ListTagsForResource",
  "ListTagsLogGroup",
]);

/** `X-Amz-Target` prefix -> service name. */
const TARGET_SERVICE: Record<string, string> = {
  DynamoDB_20120810: "dynamodb",
  AmazonSQS: "sqs",
  Logs_20140328: "logs",
};

export interface ReadOnlyCheck {
  /** Service from the credential scope. */
  service: string;
  method: string;
  /** Raw `X-Amz-Target` header, if any. */
  target?: string | undefined;
  /** Query-protocol `Action`, if the body was form-encoded. */
  action?: string | undefined;
}

export function isReadOnlyAllowed(c: ReadOnlyCheck): boolean {
  const method = c.method.toUpperCase();

  if (c.target !== undefined) {
    // The emulator may route on the target header, so it must agree with the signed service.
    const dot = c.target.lastIndexOf(".");
    const prefix = dot < 0 ? "" : c.target.slice(0, dot);
    const op = dot < 0 ? "" : c.target.slice(dot + 1);
    if (TARGET_SERVICE[prefix] !== c.service) return false;
    return allowedOp(c.service, op);
  }
  if (c.action !== undefined) return c.service === "sqs" && SQS.has(c.action);

  // REST services: reads are GET/HEAD.
  if (c.service === "s3" || c.service === "lambda") return method === "GET" || method === "HEAD";
  return false;
}

function allowedOp(service: string, op: string): boolean {
  if (service === "dynamodb") return DYNAMODB.has(op);
  if (service === "sqs") return SQS.has(op);
  if (service === "logs") return LOGS.has(op);
  return false;
}

/** An AWS-shaped `AccessDenied` for the protocol the client was using. */
export function sendReadOnlyDenied(
  res: ServerResponse,
  c: { service: string; contentType: string | undefined; operation: string },
): void {
  const message = `Orca is running in read-only mode; ${c.operation} is not allowed.`;
  const form = (c.contentType ?? "").startsWith("application/x-www-form-urlencoded");
  if (c.service === "s3" || form) {
    const xml =
      c.service === "s3"
        ? `<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>${message}</Message><RequestId>orca</RequestId></Error>`
        : `<?xml version="1.0"?><ErrorResponse><Error><Type>Sender</Type><Code>AccessDenied</Code><Message>${message}</Message></Error><RequestId>orca</RequestId></ErrorResponse>`;
    res.writeHead(403, { "content-type": "application/xml", "x-orca-error": "read-only" });
    res.end(xml);
    return;
  }
  if (c.service === "lambda") {
    res.writeHead(403, {
      "content-type": "application/json",
      "x-amzn-errortype": "AccessDeniedException",
      "x-orca-error": "read-only",
    });
    res.end(JSON.stringify({ Message: message }));
    return;
  }
  res.writeHead(400, {
    "content-type": c.service === "logs" ? "application/x-amz-json-1.1" : "application/x-amz-json-1.0",
    "x-amzn-errortype": "AccessDeniedException",
    "x-orca-error": "read-only",
  });
  res.end(JSON.stringify({ __type: "AccessDeniedException", message }));
}
