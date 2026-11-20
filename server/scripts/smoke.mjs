// Smoke test: run the built server under each available runtime and hit it.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { request } from "node:http";
import { readdirSync } from "node:fs";

const entry = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const runtimes = ["node", "bun"].filter(
  (r) => r === "node" || spawnSync(r, ["--version"]).status === 0,
);

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, [entry, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
      if (out.includes("\n")) resolve({ p, firstLine: out.split("\n")[0] });
    });
    p.on("exit", (code) => reject(new Error(`${cmd} exited early (${code})`)));
  });
}

for (const rt of runtimes) {
  const { p, firstLine } = await run(rt, ["--port", "0", "--no-open"]);
  p.removeAllListeners("exit");
  try {
    assert.match(firstLine, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]{43}$/);
  const base = new URL(firstLine).origin + "/";
  // The launch URL swaps the token for a cookie and redirects.
  const swap = await fetch(firstLine, { redirect: "manual" });
  assert.equal(swap.status, 302);
  assert.match(swap.headers.get("set-cookie") ?? "", /HttpOnly; SameSite=Strict/);

  // SPA shell at / and on unknown extensionless routes (client-side routing).
  const root = await fetch(base);
  assert.equal(root.status, 200);
  assert.match(root.headers.get("content-type") ?? "", /text\/html/);
  const shell = await root.text();
  assert.match(shell, /<div id="root">/);
  // The page carries a fresh CSP nonce per response, so compare with the nonce blanked out.
  const blank = (html) => html.replace(/content="[A-Za-z0-9+/=]{20,}"/, 'content=""');
  assert.equal(blank(await (await fetch(base + "s3/buckets/foo")).text()), blank(shell));

  // A real hashed asset is served with the right type; a missing one is a 404, not the shell.
  const assets = fileURLToPath(new URL("../dist/web/assets/", import.meta.url));
  const js = readdirSync(assets).find((f) => f.endsWith(".js"));
  const jsRes = await fetch(base + "assets/" + js);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get("content-type") ?? "", /javascript/);
  assert.equal((await fetch(base + "assets/missing.js")).status, 404);
  assert.equal((await fetch(base + "api/nope")).status, 401);

  // Path traversal must never leak files outside dist/web.
  for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json", "/%00"]) {
    const { status, body } = await new Promise((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port: new URL(base).port, path: p }, (res) => {
        let b = "";
        res.on("data", (d) => (b += d));
        res.on("end", () => resolve({ status: res.statusCode, body: b }));
      });
      r.on("error", reject).end();
    });
    assert.notEqual(status, 200, `traversal ${p} returned 200`);
    assert.ok(!body.includes("orca-server"), `traversal ${p} leaked package.json`);
  }
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
  } finally {
    p.kill(); // never leave the server running, even when an assertion above failed
  }
  const bad = spawnSync(rt, [entry, "--port", "abc"]);
  assert.equal(bad.status, 2);
  console.log(`ok: ${rt}`);
}
