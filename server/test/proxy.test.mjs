import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttps } from "node:https";
import { createServer, request } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../dist/app.js";
import { ActivityLog } from "../dist/activity.js";
import { InstanceRegistry } from "../dist/instances.js";
import { newToken, COOKIE_NAME } from "../dist/security.js";

const tmp = () => mkdtempSync(path.join(tmpdir(), "orca-proxy-"));
function makeCert() {
  const d = tmp();
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${d}/k.pem`, "-out", `${d}/c.pem`, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  return { key: readFileSync(`${d}/k.pem`), cert: readFileSync(`${d}/c.pem`) };
}
function writeInstance(root, port, { akid, cert }) {
  const d = path.join(root, String(port));
  mkdirSync(d, { recursive: true });
  writeFileSync(`${d}/emulator_credentials`, `[default]\naws_access_key_id = ${akid}\naws_secret_access_key = SECRET${akid}\n`);
  writeFileSync(`${d}/config`, "[default]\nregion = us-east-1\n");
  writeFileSync(`${d}/ca.pem`, cert);
}

const token = newToken();
let fake, fakePort, orca, orcaPort, root, registry, activity, cert, received;
let roOrca, roPort;

before(async () => {
  const c = makeCert();
  cert = c.cert;
  received = [];
  fake = createHttps({ key: c.key, cert: c.cert }, (req, res) => {
    if (req.url === "/__admin/health") return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(200, { "content-type": "application/xml", "x-amz-request-id": "abc", "set-cookie": "evil=1", "content-security-policy": "default-src *" });
      res.end("<ok/>");
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  fakePort = fake.address().port;
  root = tmp();
  writeInstance(root, fakePort, { akid: "AKIAEMULATOR1", cert });
  registry = new InstanceRegistry({ dir: root, pollIntervalMs: 60000 });
  await registry.refresh();
  activity = new ActivityLog(500);
  const start = async (readOnly) => {
    let p;
    const handle = createApp({ token, getPort: () => p, instances: registry, activity, readOnly, version: "9.9.9" });
    const s = createServer((req, res) => handle(req, res));
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    p = s.address().port;
    return [s, p];
  };
  [orca, orcaPort] = await start(false);
  [roOrca, roPort] = await start(true);
});
after(() => { fake.close(); orca.close(); roOrca.close(); registry.stop(); });

function call(port, p, { method = "GET", headers = {}, body, instance = fakePort, cookie = true } = {}) {
  return new Promise((resolve, reject) => {
    const h = Object.fromEntries(Object.entries({ host: `127.0.0.1:${port}`, ...(cookie ? { cookie: `${COOKIE_NAME}=${token}` } : {}), ...(instance ? { "x-console-instance": String(instance) } : {}), ...headers }).filter(([, v]) => v !== undefined));
    const r = request({ host: "127.0.0.1", port, path: p, method, headers: h }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on("error", reject);
    if (body) r.end(body); else r.end();
  });
}
const s3Auth = "AWS4-HMAC-SHA256 Credential=console/20261120/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=deadbeef";
const ddbAuth = s3Auth.replace("/s3/", "/dynamodb/");
const S3 = (extra = {}) => ({ authorization: s3Auth, "x-amz-date": "20261120T000000Z", "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-security-token": "tok", origin: undefined, ...extra });

test("S3 request: path stripped, re-signed with the instance's keys, dummy auth and console headers removed", async () => {
  received.length = 0;
  const r = await call(orcaPort, "/aws/my-bucket/some%20key.txt?x-id=GetObject&versionId=1", { headers: S3({ "x-console-extra": "1", "x-amz-user-agent": "aws-sdk-js/3" }) });
  assert.equal(r.status, 200);
  const u = received.at(-1);
  assert.equal(u.url, "/my-bucket/some%20key.txt?x-id=GetObject&versionId=1");
  assert.match(u.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEMULATOR1\/\d{8}\/us-east-1\/s3\/aws4_request/);
  assert.doesNotMatch(JSON.stringify(u.headers), /console|SECRET|tok"/);
  assert.equal(u.headers["x-console-instance"], undefined);
  assert.equal(u.headers.cookie, undefined);
  assert.equal(u.headers.host, `127.0.0.1:${fakePort}`);
  assert.equal(u.headers["x-amz-user-agent"], "aws-sdk-js/3");
  assert.ok(u.headers["x-amz-date"] && u.headers["x-amz-date"] !== "20261120T000000Z", "date is re-generated");
  assert.equal(u.headers["x-amz-security-token"], undefined);
});

test("response passes through, except cookies and upstream security headers", async () => {
  const r = await call(orcaPort, "/aws/b", { headers: S3() });
  assert.equal(r.body.toString(), "<ok/>");
  assert.equal(r.headers["x-amz-request-id"], "abc");
  assert.equal(r.headers["set-cookie"], undefined);
  assert.match(r.headers["content-security-policy"], /default-src 'self'/);
  assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith("access-control-")), []);
});

test("S3 upload body is forwarded byte for byte and the client's payload hash is kept", async () => {
  received.length = 0;
  const body = Buffer.alloc(3 * 1024 * 1024, 7);
  const hash = "a".repeat(64);
  const r = await call(orcaPort, "/aws/b/big.bin?x-id=PutObject", { method: "PUT", body, headers: S3({ "x-amz-content-sha256": hash, "content-length": String(body.length) }) });
  assert.equal(r.status, 200);
  const u = received.at(-1);
  assert.ok(u.body.equals(body));
  assert.equal(u.headers["x-amz-content-sha256"], hash);
});

test("S3 write without a payload hash, and per-chunk-signed aws-chunked bodies, are refused clearly", async () => {
  const noHash = await call(orcaPort, "/aws/b/k", { method: "PUT", body: "x", headers: { ...S3(), "x-amz-content-sha256": undefined } });
  assert.equal(noHash.status, 400);
  assert.equal(noHash.headers["x-orca-error"], "missing_payload_hash");
  const chunked = await call(orcaPort, "/aws/b/k", { method: "PUT", body: "x", headers: S3({ "x-amz-content-sha256": "STREAMING-AWS4-HMAC-SHA256-PAYLOAD" }) });
  assert.equal(chunked.status, 501);
  // Trailer-style streaming signs a literal marker and is allowed through.
  const trailer = await call(orcaPort, "/aws/b/k", { method: "PUT", body: "x", headers: S3({ "x-amz-content-sha256": "STREAMING-UNSIGNED-PAYLOAD-TRAILER" }) });
  assert.equal(trailer.status, 200);
});

test("JSON service: body buffered and forwarded, service and region from the credential scope", async () => {
  received.length = 0;
  const body = JSON.stringify({ TableName: "t" });
  const r = await call(orcaPort, "/aws/", { method: "POST", body, headers: { authorization: ddbAuth, "x-amz-date": "20261120T000000Z", "x-amz-target": "DynamoDB_20120810.DescribeTable", "content-type": "application/x-amz-json-1.0" } });
  assert.equal(r.status, 200);
  const u = received.at(-1);
  assert.equal(u.url, "/");
  assert.equal(u.body.toString(), body);
  assert.equal(u.headers["content-length"], String(body.length));
  assert.match(u.headers.authorization, /AKIAEMULATOR1\/\d{8}\/us-east-1\/dynamodb\/aws4_request/);
  assert.equal(u.headers["x-amz-target"], "DynamoDB_20120810.DescribeTable");
});

test("rejections are Orca-shaped and marked, and nothing reaches the emulator", async () => {
  received.length = 0;
  const cases = [
    ["no instance header", "/aws/b", { instance: null, headers: S3() }, 400, "bad_instance"],
    ["bad instance header", "/aws/b", { instance: "abc", headers: S3() }, 400, "bad_instance"],
    ["unknown instance", "/aws/b", { instance: 1, headers: S3() }, 404, "unknown_instance"],
    ["orca's own port is not an instance", "/aws/b", { instance: orcaPort, headers: S3() }, 404, "unknown_instance"],
    ["unsigned request", "/aws/b", { headers: {} }, 400, "bad_credential_scope"],
    ["admin route", "/aws/__admin/health", { headers: S3() }, 404, "not_found"],
    ["encoded prefix", "/%61ws/b", { headers: S3() }, 404, "not_found"],
  ];
  for (const [name, p, o, status, code] of cases) {
    const r = await call(orcaPort, p, o);
    assert.equal(r.status, status, name);
    assert.equal(r.headers["x-orca-error"], code, name);
  }
  assert.equal((await call(orcaPort, "/aws/b", { headers: S3(), cookie: false })).status, 401);
  assert.equal(received.length, 0);
});

test("a stopped instance gives 503 and the emulator is not contacted", async () => {
  const other = tmp();
  writeInstance(other, 1, { akid: "AKIAX", cert }); // nothing listens on port 1
  const reg = new InstanceRegistry({ dir: other, pollIntervalMs: 60000, startingGraceMs: 0 });
  await reg.refresh();
  let p;
  const handle = createApp({ token, getPort: () => p, instances: reg, activity: new ActivityLog() });
  const s = createServer((a, b) => handle(a, b));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  p = s.address().port;
  const r = await call(p, "/aws/b", { headers: S3(), instance: 1 });
  s.close();
  assert.equal(r.status, 503);
  assert.equal(r.headers["x-orca-error"], "instance_not_running");
});

test("after a restart (new keys) the very next request is signed with the new keys", async () => {
  received.length = 0;
  writeInstance(root, fakePort, { akid: "AKIAEMULATOR2", cert });
  await registry.refresh();
  assert.equal((await call(orcaPort, "/aws/b", { headers: S3() })).status, 200);
  assert.match(received.at(-1).headers.authorization, /Credential=AKIAEMULATOR2\//);
});

test("read-only mode: reads pass, writes get AWS-shaped AccessDenied and never reach the emulator", async () => {
  received.length = 0;
  const get = await call(roPort, "/aws/b/k?x-id=GetObject", { headers: S3() });
  assert.equal(get.status, 200);
  assert.equal(received.length, 1);
  received.length = 0;

  const put = await call(roPort, "/aws/b/k?x-id=PutObject", { method: "PUT", body: "x", headers: S3() });
  assert.equal(put.status, 403);
  assert.match(put.body.toString(), /<Code>AccessDenied<\/Code>/);
  assert.match(put.body.toString(), /PutObject/);

  const ddbHeaders = (target) => ({ authorization: ddbAuth, "x-amz-target": `DynamoDB_20120810.${target}`, "content-type": "application/x-amz-json-1.0" });
  const putItem = await call(roPort, "/aws/", { method: "POST", body: "{}", headers: ddbHeaders("PutItem") });
  assert.equal(putItem.status, 400);
  assert.equal(JSON.parse(putItem.body).__type, "AccessDeniedException");
  assert.equal(putItem.headers["x-amzn-errortype"], "AccessDeniedException");

  const smuggle = await call(roPort, "/aws/b", { headers: S3({ "x-amz-target": "DynamoDB_20120810.PutItem" }) });
  assert.equal(smuggle.status, 403);

  const sqsAuth = s3Auth.replace("/s3/", "/sqs/");
  const form = { authorization: sqsAuth, "content-type": "application/x-www-form-urlencoded" };
  const send = await call(roPort, "/aws/", { method: "POST", body: "Action=SendMessage&QueueUrl=q&MessageBody=x", headers: form });
  assert.equal(send.status, 403);
  assert.match(send.body.toString(), /<ErrorResponse>/);
  assert.equal(received.length, 0, "no blocked request reached the emulator");

  const list = await call(roPort, "/aws/", { method: "POST", body: "Action=ListQueues", headers: form });
  assert.equal(list.status, 200);
  assert.equal(received.length, 1);

  const meta = JSON.parse((await call(roPort, "/api/meta", { instance: null })).body);
  assert.deepEqual(meta, { version: "9.9.9", readOnly: true });
});

test("every request is recorded in the activity log, including blocked and failed ones", async () => {
  const entries = activity.snapshot();
  assert.ok(entries.length >= 10);
  const ops = entries.map((e) => e.operation);
  assert.ok(ops.includes("GetObject"));
  assert.ok(ops.includes("PutObject"));
  assert.ok(ops.includes("DescribeTable"));
  assert.ok(ops.includes("SendMessage"));
  const blocked = entries.find((e) => e.operation === "PutObject" && e.status === 403);
  assert.match(blocked.error, /read-only/);
  assert.equal(blocked.service, "s3");
  const ok = entries.find((e) => e.operation === "DescribeTable");
  assert.equal(ok.status, 200);
  assert.equal(ok.service, "dynamodb");
  assert.equal(ok.instance, fakePort);
  assert.equal(typeof ok.durationMs, "number");
  assert.ok(entries.some((e) => e.status === 404 && e.error));
});

test("activity stream: snapshot first, then live entries (cookie required)", async () => {
  assert.equal((await call(orcaPort, "/api/activity/stream", { cookie: false, instance: null })).status, 401);
  const events = await new Promise((resolve, reject) => {
    const got = [];
    const r = request({ host: "127.0.0.1", port: orcaPort, path: "/api/activity/stream", headers: { host: `127.0.0.1:${orcaPort}`, cookie: `${COOKIE_NAME}=${token}` } }, (res) => {
      assert.match(res.headers["content-type"], /text\/event-stream/);
      let buf = "";
      res.on("data", (d) => {
        buf += d;
        const parts = buf.split("\n\n");
        buf = parts.pop();
        for (const p of parts) got.push(p);
        if (got.some((g) => g.startsWith("retry")) && got.length === 1) {
          call(orcaPort, "/aws/live", { headers: S3() });
        }
        if (got.length >= 2) { r.destroy(); resolve(got); }
      });
    });
    r.on("error", (e) => (e.code === "ECONNRESET" ? null : reject(e))).end();
    setTimeout(() => reject(new Error("SSE timeout")), 5000).unref();
  });
  assert.match(events[0], /event: snapshot/);
  assert.match(events[1], /event: entry/);
  assert.match(events[1], /"path":"\/aws\/live"/);
});
