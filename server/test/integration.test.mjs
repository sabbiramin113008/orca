// Drives the real proxy against a real AWS Emulator. Skipped unless ORCA_TEST_EMULATOR_BIN points at
// the `aws-emulator` binary (CI installs the Linux .deb; locally a wrapper script around Docker works).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { S3Client, CreateBucketCommand, PutObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, DeleteObjectCommand, DeleteBucketCommand, ListBucketsCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient, CreateTableCommand, PutItemCommand, GetItemCommand, ScanCommand, DeleteTableCommand, DescribeTableCommand, ListTablesCommand } from "@aws-sdk/client-dynamodb";
import { SQSClient, CreateQueueCommand, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand, DeleteQueueCommand } from "@aws-sdk/client-sqs";
import { CloudWatchLogsClient, CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand, GetLogEventsCommand, DescribeLogGroupsCommand, DeleteLogGroupCommand } from "@aws-sdk/client-cloudwatch-logs";
import { FetchHttpHandler } from "@smithy/fetch-http-handler";
import { createApp } from "../dist/app.js";
import { ActivityLog } from "../dist/activity.js";
import { InstanceRegistry } from "../dist/instances.js";
import { newToken, COOKIE_NAME } from "../dist/security.js";

const BIN = process.env.ORCA_TEST_EMULATOR_BIN;
const skip = BIN ? false : "set ORCA_TEST_EMULATOR_BIN to run against a real emulator";

const token = newToken();
let home, emuPort, emu, registry, activity, servers = [], rw, ro;

const freePort = () => new Promise((res) => { const s = netServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 40000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timeout waiting for ${what}`); await sleep(250); }
}
function startEmulator() {
  emu = spawn(BIN, ["-p", String(emuPort), "-t", "off"], { env: { ...process.env, HOME: home }, stdio: "ignore" });
}
async function stopEmulator() {
  if (!emu) return;
  const p = emu; emu = undefined;
  await new Promise((r) => { p.once("exit", r); p.kill("SIGTERM"); setTimeout(() => p.kill("SIGKILL"), 8000).unref(); });
}
async function serve(readOnly) {
  let port;
  const handle = createApp({ token, getPort: () => port, instances: registry, activity, readOnly });
  const s = createServer((a, b) => handle(a, b));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  port = s.address().port;
  servers.push(s);
  return `http://127.0.0.1:${port}`;
}
function sdk(base) {
  const common = { region: "us-east-1", endpoint: `${base}/aws`, credentials: { accessKeyId: "console", secretAccessKey: "console" }, requestHandler: new FetchHttpHandler(), maxAttempts: 1 };
  const wire = (c) => { c.middlewareStack.add((next) => async (args) => { args.request.headers["x-console-instance"] = String(emuPort); args.request.headers["cookie"] = `${COOKIE_NAME}=${token}`; return next(args); }, { step: "build", name: "orca" }); return c; };
  return {
    s3: wire(new S3Client({ ...common, forcePathStyle: true, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" })),
    ddb: wire(new DynamoDBClient(common)),
    // Without this the SDK sends queue operations straight to the queue URL (the emulator), bypassing the proxy.
    sqs: wire(new SQSClient({ ...common, useQueueUrlAsEndpoint: false })),
    logs: wire(new CloudWatchLogsClient(common)),
  };
}

before(async () => {
  if (skip) return;
  home = mkdtempSync(path.join(tmpdir(), "orca-int-"));
  emuPort = await freePort();
  startEmulator();
  registry = new InstanceRegistry({ dir: path.join(home, ".aws", "emulator"), pollIntervalMs: 500 });
  activity = new ActivityLog(500);
  await registry.start();
  await until(() => registry.list().some((i) => i.port === emuPort && i.status === "running"), "emulator running");
  rw = sdk(await serve(false));
  ro = sdk(await serve(true));
});
after(async () => {
  if (skip) return;
  registry.stop();
  servers.forEach((s) => s.close());
  await stopEmulator();
});

test("S3 through the proxy: create, 5 MB upload, head, list, download (hash matches), delete", { skip }, async () => {
  const Bucket = "int-" + Date.now();
  await rw.s3.send(new CreateBucketCommand({ Bucket }));
  const body = randomBytes(5 * 1024 * 1024);
  await rw.s3.send(new PutObjectCommand({ Bucket, Key: "dir/big.bin", Body: body, ContentType: "application/octet-stream" }));
  const head = await rw.s3.send(new HeadObjectCommand({ Bucket, Key: "dir/big.bin" }));
  assert.equal(head.ContentLength, body.length);
  const list = await rw.s3.send(new ListObjectsV2Command({ Bucket, Delimiter: "/" }));
  assert.deepEqual(list.CommonPrefixes?.map((p) => p.Prefix), ["dir/"]);
  const got = await (await rw.s3.send(new GetObjectCommand({ Bucket, Key: "dir/big.bin" }))).Body.transformToByteArray();
  assert.equal(createHash("sha256").update(got).digest("hex"), createHash("sha256").update(body).digest("hex"));
  await rw.s3.send(new DeleteObjectCommand({ Bucket, Key: "dir/big.bin" }));
  await rw.s3.send(new DeleteBucketCommand({ Bucket }));
});

test("S3 errors come back verbatim from the emulator", { skip }, async () => {
  await assert.rejects(rw.s3.send(new GetObjectCommand({ Bucket: "does-not-exist-" + Date.now(), Key: "k" })), (e) => {
    assert.equal(e.name, "NoSuchBucket");
    assert.equal(e.$metadata.httpStatusCode, 404);
    return true;
  });
});

test("DynamoDB through the proxy: create table, put, get, scan, delete", { skip }, async () => {
  const TableName = "int_" + Date.now();
  await rw.ddb.send(new CreateTableCommand({ TableName, BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }], KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }] }));
  assert.ok((await rw.ddb.send(new ListTablesCommand({}))).TableNames.includes(TableName));
  // The emulator creates tables asynchronously: writes during CREATING fail with ResourceNotFoundException
  // (same when calling the emulator directly), so wait for ACTIVE like a client would.
  await until(async () => (await rw.ddb.send(new DescribeTableCommand({ TableName }))).Table.TableStatus === "ACTIVE", "table ACTIVE");
  await rw.ddb.send(new PutItemCommand({ TableName, Item: { pk: { S: "a" }, n: { N: "42" } } }));
  assert.equal((await rw.ddb.send(new GetItemCommand({ TableName, Key: { pk: { S: "a" } } }))).Item.n.N, "42");
  assert.equal((await rw.ddb.send(new ScanCommand({ TableName }))).Count, 1);
  await rw.ddb.send(new DeleteTableCommand({ TableName }));
});

test("SQS through the proxy: create, send, receive, delete", { skip }, async () => {
  const { QueueUrl } = await rw.sqs.send(new CreateQueueCommand({ QueueName: "int-" + Date.now() }));
  await rw.sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "hello orca" }));
  const r = await rw.sqs.send(new ReceiveMessageCommand({ QueueUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: 1 }));
  assert.equal(r.Messages?.[0]?.Body, "hello orca");
  await rw.sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle: r.Messages[0].ReceiptHandle }));
  await rw.sqs.send(new DeleteQueueCommand({ QueueUrl }));
});

test("CloudWatch Logs through the proxy: group, stream, put and get events", { skip }, async () => {
  const logGroupName = "/int/" + Date.now(), logStreamName = "s1";
  await rw.logs.send(new CreateLogGroupCommand({ logGroupName }));
  await rw.logs.send(new CreateLogStreamCommand({ logGroupName, logStreamName }));
  await rw.logs.send(new PutLogEventsCommand({ logGroupName, logStreamName, logEvents: [{ timestamp: Date.now(), message: "line one" }] }));
  const ev = await rw.logs.send(new GetLogEventsCommand({ logGroupName, logStreamName }));
  assert.equal(ev.events?.[0]?.message, "line one");
  assert.ok((await rw.logs.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: logGroupName }))).logGroups.length === 1);
  await rw.logs.send(new DeleteLogGroupCommand({ logGroupName }));
});

test("activity log has every service, with real statuses", { skip }, () => {
  const e = activity.snapshot().filter((x) => x.instance === emuPort);
  for (const [svc, op] of [["s3", "PutObject"], ["s3", "GetObject"], ["dynamodb", "CreateTable"], ["dynamodb", "Scan"], ["sqs", "SendMessage"], ["logs", "PutLogEvents"]]) {
    assert.ok(e.some((x) => x.service === svc && x.operation === op && x.status === 200), `${svc} ${op}`);
  }
  assert.ok(e.some((x) => x.operation === "GetObject" && x.status === 404), "the NoSuchBucket error is recorded as 404");
});

test("read-only mode against the real emulator", { skip }, async () => {
  await ro.s3.send(new ListBucketsCommand({}));
  await ro.ddb.send(new ListTablesCommand({}));
  await assert.rejects(ro.s3.send(new CreateBucketCommand({ Bucket: "ro-" + Date.now() })), (e) => e.name === "AccessDenied" && e.$metadata.httpStatusCode === 403);
  await assert.rejects(ro.ddb.send(new PutItemCommand({ TableName: "x", Item: { pk: { S: "a" } } })), (e) => e.name === "AccessDeniedException");
  await assert.rejects(ro.sqs.send(new SendMessageCommand({ QueueUrl: `https://127.0.0.1:${emuPort}/000000000000/q`, MessageBody: "x" })), (e) => /AccessDenied/.test(e.name));
});

test("emulator restart mid-session: new keys and CA are picked up, old state is gone, same Orca keeps working", { skip }, async () => {
  const survivor = "survivor-" + Date.now();
  await rw.s3.send(new CreateBucketCommand({ Bucket: survivor }));
  assert.ok((await rw.s3.send(new ListBucketsCommand({}))).Buckets.some((b) => b.Name === survivor));
  const gen = registry.list().find((i) => i.port === emuPort).generation;

  await stopEmulator();
  // While it is down the proxy answers with a clear Orca error, not a hang or a crash.
  await until(() => !registry.list().some((i) => i.port === emuPort && i.status === "running"), "instance to leave running");
  await assert.rejects(rw.s3.send(new ListBucketsCommand({})), (e) => e.$metadata?.httpStatusCode === 404 || e.$metadata?.httpStatusCode === 503);

  startEmulator();
  await until(() => registry.list().some((i) => i.port === emuPort && i.status === "running" && i.generation > gen), "restarted instance");

  const after = await rw.s3.send(new ListBucketsCommand({}));
  assert.ok(!after.Buckets.some((b) => b.Name === survivor), "in-memory state was wiped by the restart");
  await rw.s3.send(new CreateBucketCommand({ Bucket: "after-" + Date.now() }));
});
