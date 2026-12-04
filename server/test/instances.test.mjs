import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { InstanceRegistry, loadInstance, parseIni } from "../dist/instances.js";

function makeCert(dir) {
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${dir}/k.pem`, "-out", `${dir}/c.pem`, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  return { key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) };
}
function tmp() { return mkdtempSync(path.join(tmpdir(), "orca-test-")); }
function writeInstance(root, port, { akid = "AKIAFAKE", secret = "SECRETFAKE", ca, region = "us-east-1" }) {
  const d = path.join(root, String(port));
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "emulator_credentials"), `[default]\naws_access_key_id = ${akid}\naws_secret_access_key = ${secret}\n`);
  writeFileSync(path.join(d, "config"), `[default]\nregion = ${region}\nendpoint_url = https://127.0.0.1:${port}\nca_bundle = /container/path/ca.pem\n`);
  writeFileSync(path.join(d, "ca.pem"), ca);
}
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

test("parseIni reads keys and ignores sections", () => {
  assert.deepEqual(parseIni("[default]\na = 1\n b=two words \n#x\n"), { a: "1", b: "two words" });
});

test("loadInstance reads the default region from config, and falls back to us-east-1 when it is missing or odd", async () => {
  const root = tmp();
  const { cert } = makeCert(root);
  for (const [name, region, want] of [["a", "eu-west-1", "eu-west-1"], ["b", "ap-southeast-2", "ap-southeast-2"], ["c", "not a region", "us-east-1"], ["d", "", "us-east-1"]]) {
    writeInstance(root, 5000, { ca: cert, region });
    assert.equal((await loadInstance(path.join(root, "5000"))).region, want, name);
  }
});

test("loadInstance requires all three files with usable content", async () => {
  const root = tmp();
  assert.equal(await loadInstance(path.join(root, "nope")), null);
  mkdirSync(path.join(root, "9297")); // the empty folder the emulator leaves behind on stop
  assert.equal(await loadInstance(path.join(root, "9297")), null);
  writeInstance(root, 9298, { ca: "CA" });
  assert.ok(await loadInstance(path.join(root, "9298")));
  rmSync(path.join(root, "9298", "config"));
  assert.equal(await loadInstance(path.join(root, "9298")), null);
  writeInstance(root, 9299, { ca: "" });
  assert.equal(await loadInstance(path.join(root, "9299")), null);
  writeInstance(root, 9300, { akid: "", ca: "CA" });
  assert.equal(await loadInstance(path.join(root, "9300")), null);
});

test("registry: discovery, health, restart detection, removal, no secrets in public view", async (t) => {
  const certDir = tmp();
  const { key, cert } = makeCert(certDir);
  const emu = createServer({ key, cert }, (req, res) => {
    res.writeHead(req.url === "/__admin/health" ? 200 : 404, { "content-type": "text/plain" }).end("ok");
  });
  const port = await listen(emu);
  t.after(() => emu.close());

  const root = tmp();
  mkdirSync(path.join(root, "not-a-port"));
  mkdirSync(path.join(root, "70000"));
  writeInstance(root, port, { akid: "AKIAFIRST", secret: "SECRETFIRST", ca: cert });
  // A candidate whose server is not listening: starting first, stopped after the grace period.
  writeInstance(root, 1, { ca: cert });

  const reg = new InstanceRegistry({ dir: root, pollIntervalMs: 60000, startingGraceMs: 50 });
  const events = [];
  for (const e of ["added", "restart", "removed"]) reg.on(e, (p) => events.push(`${e}:${p}`));
  await reg.refresh();
  t.after(() => reg.stop());

  let byPort = Object.fromEntries(reg.list().map((i) => [i.port, i]));
  assert.deepEqual(Object.keys(byPort).map(Number).sort((a, b) => a - b), [1, port]);
  assert.equal(byPort[port].status, "running");
  assert.equal(byPort[port].generation, 1);
  assert.equal(byPort[1].status, "starting");
  await new Promise((r) => setTimeout(r, 80));
  await reg.refresh();
  assert.equal(reg.list().find((i) => i.port === 1).status, "stopped");
  assert.equal(reg.secrets(1), undefined, "no secrets for a stopped instance");

  const pub = JSON.stringify(reg.list());
  assert.ok(!pub.includes("AKIAFIRST") && !pub.includes("SECRETFIRST") && !pub.includes("BEGIN CERT"));
  assert.equal(reg.secrets(port).accessKeyId, "AKIAFIRST");

  // Restart: new keys in the same folder. Generation bumps, event fires, new keys are used.
  writeInstance(root, port, { akid: "AKIASECOND", secret: "SECRETSECOND", ca: cert });
  await reg.refresh();
  assert.equal(reg.list().find((i) => i.port === port).generation, 2);
  assert.ok(events.includes(`restart:${port}`));
  assert.equal(reg.secrets(port).accessKeyId, "AKIASECOND");
  assert.equal(reg.list().find((i) => i.port === port).status, "running");

  // A CA that does not match the server certificate must never be reported healthy.
  const other = makeCert(tmp());
  writeInstance(root, port, { akid: "AKIATHIRD", ca: other.cert });
  await reg.refresh();
  assert.notEqual(reg.list().find((i) => i.port === port).status, "running");
  assert.equal(reg.secrets(port), undefined);

  // Folder removed (emulator stopped cleanly): instance disappears.
  rmSync(path.join(root, String(port)), { recursive: true });
  await reg.refresh();
  assert.equal(reg.list().some((i) => i.port === port), false);
  assert.ok(events.includes(`removed:${port}`));

  // Stop then start (what a real emulator restart looks like): back with a higher generation.
  events.length = 0;
  writeInstance(root, port, { akid: "AKIAFOURTH", ca: cert });
  await reg.refresh();
  const back = reg.list().find((i) => i.port === port);
  assert.equal(back.generation, 4); // 1 first, 2 new keys, 3 swapped CA, 4 stop+start
  assert.equal(back.status, "running");
  assert.ok(events.includes(`restart:${port}`));
});

test("registry: missing emulator folder is fine and is picked up when it appears", async (t) => {
  const root = path.join(tmp(), "later");
  const reg = new InstanceRegistry({ dir: root, pollIntervalMs: 60000 });
  await reg.refresh();
  assert.deepEqual(reg.list(), []);
  const { key, cert } = makeCert(tmp());
  const emu = createServer({ key, cert }, (_q, res) => res.writeHead(200).end("ok"));
  const port = await listen(emu);
  t.after(() => emu.close());
  writeInstance(root, port, { ca: cert });
  await reg.refresh();
  assert.equal(reg.list()[0].status, "running");
});
