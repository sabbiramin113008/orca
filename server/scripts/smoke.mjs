// Smoke test: run the built server under each available runtime and hit it.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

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
  assert.match(firstLine, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(await (await fetch(firstLine)).text(), "orca: hello\n");
  p.kill();
  const bad = spawnSync(rt, [entry, "--port", "abc"]);
  assert.equal(bad.status, 2);
  console.log(`ok: ${rt}`);
}
