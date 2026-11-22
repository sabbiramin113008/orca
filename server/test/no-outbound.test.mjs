// Static guard for PROJECT.md §7.6 / §7.7: the server may talk only to emulator instances on loopback.
// This does not replace the runtime checks in e2e/tests/no-outbound.spec.ts; it makes a NEW network call site
// fail the build the moment it is written, so someone has to justify it here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"));
const read = (f) => readFileSync(srcDir + f, "utf8");
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // ignore comments

// Anything that can open a connection or start a process.
const NETWORK = /\b(https?\.(request|get)|fetch\s*\(|net\.(connect|createConnection|Socket)|tls\.connect|dns\.|dgram|WebSocket|XMLHttpRequest|http2|undici|node-fetch|axios|got\()/;

test("only proxy.ts and instances.ts open outbound connections, and only with a hard-coded loopback host", () => {
  const offenders = files.filter((f) => NETWORK.test(code(f)) && !["proxy.ts", "instances.ts"].includes(f));
  assert.deepEqual(offenders, [], `network APIs found outside the two approved files: ${offenders}`);

  for (const f of ["proxy.ts", "instances.ts"]) {
    const src = code(f);
    const calls = [...src.matchAll(/https\.request\(\s*\{([^}]*)\}/g)];
    assert.ok(calls.length >= 1, `${f} has no https.request call (did this test go stale?)`);
    for (const c of calls) {
      assert.match(c[1], /host:\s*"127\.0\.0\.1"/, `${f}: https.request must use the literal host "127.0.0.1"`);
      assert.doesNotMatch(c[1], /hostname:|\bhref\b|\burl\b/, `${f}: https.request must not take a URL or hostname`);
    }
  }
});

test("the instance port comes from a discovered instance and is checked as a port number", () => {
  const proxy = code("proxy.ts");
  assert.match(proxy, /\^\\d\{1,5\}\$/, "x-console-instance must be validated as 1 to 5 digits");
  assert.match(proxy, /opts\.instances\.list\(\)\.find\(\(i\) => i\.port === port\)/, "the port must match a discovered instance");
  assert.match(proxy, /opts\.instances\.secrets\(port\)/, "keys come only from the discovered instance");
});

test("the only process the server starts is the browser opener, with fixed commands", () => {
  for (const f of files) {
    const src = code(f);
    // (RegExp#exec is not a process, so match the module and the spawning functions instead.)
    if (f !== "main.ts") assert.doesNotMatch(src, /child_process|(?<![.\w])(spawn|fork|execFile|execSync|spawnSync)\(/, `${f} must not start processes`);
  }
  const main = code("main.ts");
  assert.equal([...main.matchAll(/\bspawn\(/g)].length, 1, "main.ts should spawn exactly once (the browser opener)");
  assert.match(main, /"open"|"xdg-open"|"cmd"/);
  assert.match(main, /!values\["no-open"\]/, "opening the browser must be skippable");
});

test("the server binds to loopback only and offers no flag to change it", () => {
  const main = code("main.ts");
  assert.match(main, /server\.listen\(port,\s*"127\.0\.0\.1"/);
  assert.doesNotMatch(main, /0\.0\.0\.0|"::"|--host|--bind|\bhostname\b/);
});

test("runtime dependencies stay minimal: no HTTP client, telemetry or analytics library can sneak in", () => {
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ["@smithy/hash-node", "@smithy/signature-v4"]);
  assert.equal(pkg.scripts.postinstall ?? pkg.scripts.preinstall ?? pkg.scripts.install, undefined, "no install scripts (they would run on the user's machine)");
});
