import { test } from "node:test";
import assert from "node:assert/strict";
import { ActivityLog, operationName } from "../dist/activity.js";

const e = (n) => ({ time: "t", instance: 1, service: "s3", operation: `op${n}`, method: "GET", path: "/", status: 200, durationMs: 1 });

test("ring buffer keeps the newest 500 entries with increasing ids", () => {
  const log = new ActivityLog(500);
  const seen = [];
  log.on("entry", (x) => seen.push(x.id));
  for (let i = 0; i < 520; i++) log.add(e(i));
  const snap = log.snapshot();
  assert.equal(snap.length, 500);
  assert.equal(snap[0].operation, "op20");
  assert.equal(snap.at(-1).operation, "op519");
  assert.equal(snap[0].id, 21);
  assert.equal(seen.length, 520);
});

test("operation name: target, then Action, then x-id, then method + path", () => {
  assert.equal(operationName({ method: "POST", path: "/", target: "DynamoDB_20120810.PutItem" }), "PutItem");
  assert.equal(operationName({ method: "POST", path: "/", action: "SendMessage" }), "SendMessage");
  assert.equal(operationName({ method: "GET", path: "/b/k", xId: "GetObject" }), "GetObject");
  assert.equal(operationName({ method: "GET", path: "/2015-03-31/functions" }), "GET /2015-03-31/functions");
});
