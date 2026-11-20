import { test } from "node:test";
import assert from "node:assert/strict";
import { isReadOnlyAllowed as ok } from "../dist/readonly.js";

const t = (service, op) => ({ service, method: "POST", target: `${{ dynamodb: "DynamoDB_20120810", sqs: "AmazonSQS", logs: "Logs_20140328" }[service]}.${op}` });

test("dynamodb: reads allowed, writes denied", () => {
  for (const op of ["GetItem", "Query", "Scan", "ListTables", "DescribeTable", "BatchGetItem"]) assert.ok(ok(t("dynamodb", op)), op);
  for (const op of ["PutItem", "UpdateItem", "DeleteItem", "CreateTable", "DeleteTable", "BatchWriteItem", "ExecuteStatement", "TransactWriteItems", "UpdateTable"]) assert.ok(!ok(t("dynamodb", op)), op);
});

test("sqs json protocol", () => {
  for (const op of ["ListQueues", "GetQueueAttributes", "GetQueueUrl", "ReceiveMessage"]) assert.ok(ok(t("sqs", op)), op);
  for (const op of ["SendMessage", "DeleteMessage", "DeleteQueue", "CreateQueue", "PurgeQueue", "SendMessageBatch", "SetQueueAttributes", "ChangeMessageVisibility"]) assert.ok(!ok(t("sqs", op)), op);
});

test("sqs query protocol uses Action", () => {
  assert.ok(ok({ service: "sqs", method: "POST", action: "ListQueues" }));
  assert.ok(!ok({ service: "sqs", method: "POST", action: "SendMessage" }));
  assert.ok(!ok({ service: "s3", method: "POST", action: "ListQueues" }));
});

test("logs", () => {
  for (const op of ["DescribeLogGroups", "DescribeLogStreams", "GetLogEvents", "FilterLogEvents"]) assert.ok(ok(t("logs", op)), op);
  for (const op of ["CreateLogGroup", "PutLogEvents", "DeleteLogGroup", "PutRetentionPolicy", "StartQuery"]) assert.ok(!ok(t("logs", op)), op);
});

test("s3 and lambda: GET/HEAD only", () => {
  for (const s of ["s3", "lambda"]) {
    assert.ok(ok({ service: s, method: "GET" }));
    assert.ok(ok({ service: s, method: "HEAD" }));
    for (const m of ["PUT", "POST", "DELETE", "PATCH"]) assert.ok(!ok({ service: s, method: m }), `${s} ${m}`);
  }
});

test("a target header must agree with the signed service (no smuggling a write past a GET-only service)", () => {
  assert.ok(!ok({ service: "s3", method: "GET", target: "DynamoDB_20120810.PutItem" }));
  assert.ok(!ok({ service: "lambda", method: "GET", target: "DynamoDB_20120810.PutItem" }));
  assert.ok(!ok({ service: "logs", method: "POST", target: "DynamoDB_20120810.GetItem" }), "read op but wrong service");
  assert.ok(!ok({ service: "dynamodb", method: "POST", target: "Unknown.GetItem" }));
  assert.ok(!ok({ service: "dynamodb", method: "POST", target: "GetItem" }));
});

test("unknown services and unclassifiable requests are denied", () => {
  assert.ok(!ok({ service: "iam", method: "GET" }));
  assert.ok(!ok({ service: "sns", method: "POST" }));
  assert.ok(!ok({ service: "dynamodb", method: "POST" }));
});
