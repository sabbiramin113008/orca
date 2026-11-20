import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { newToken, COOKIE_NAME } from "../dist/security.js";

const token = newToken();
const webRoot = fileURLToPath(new URL("../dist/web/", import.meta.url));
let server, port;

before(async () => {
  const handle = createApp({ token, getPort: () => port, webRoot });
  server = createServer((req, res) => handle(req, res));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(() => server.close());

/** Raw request so tests control Host, Origin and the exact path. */
function req(path, { method = "GET", headers = {}, host = `127.0.0.1:${port}` } = {}) {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on("error", reject).end();
  });
}
const cookie = { cookie: `${COOKIE_NAME}=${token}` };

test("token is 32 random bytes, unique per call", () => {
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.notEqual(newToken(), newToken());
});

test("token swap: good token sets HttpOnly SameSite=Strict cookie and redirects to /", async () => {
  const r = await req(`/?token=${token}`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, "/");
  const c = r.headers["set-cookie"][0];
  assert.ok(c.startsWith(`${COOKIE_NAME}=${token}`));
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Strict/);
  assert.match(c, /Path=\//);
});

test("token swap: bad or empty token is rejected and sets no cookie", async () => {
  for (const q of ["?token=nope", "?token=", `?token=${token}x`, `?token=${token.slice(1)}`]) {
    const r = await req("/" + q);
    assert.equal(r.status, 403, q);
    assert.equal(r.headers["set-cookie"], undefined, q);
  }
});

test("token is only honoured at /", async () => {
  const r = await req(`/s3?token=${token}`);
  assert.equal(r.headers["set-cookie"], undefined);
  assert.notEqual(r.status, 302);
});

test("/api and /aws need the session cookie", async () => {
  for (const p of ["/api/instances", "/aws/", "/aws/bucket/key", "/api", "/aws", "/%61pi/instances", "/api/x?orca_session=" + token]) {
    assert.equal((await req(p)).status, 401, p);
    assert.equal((await req(p, { headers: { cookie: `${COOKIE_NAME}=wrong` } })).status, 401, p);
  }
  // With the cookie, auth passes (route itself is not built yet, so 404, not 401).
  assert.equal((await req("/api/instances", { headers: cookie })).status, 404);
  assert.equal((await req("/aws/", { headers: cookie })).status, 404);
});

test("Host check: only 127.0.0.1:<port> and localhost:<port>", async () => {
  assert.equal((await req("/", { host: `localhost:${port}` })).status, 200);
  assert.equal((await req("/", { host: `LOCALHOST:${port}` })).status, 200);
  for (const host of ["evil.example", `evil.example:${port}`, `127.0.0.1:${port + 1}`, "127.0.0.1", `127.0.0.1.evil.test:${port}`, `0.0.0.0:${port}`, `[::1]:${port}`]) {
    const r = await req("/", { host });
    assert.equal(r.status, 403, `host=${JSON.stringify(host)}`);
    const a = await req("/api/instances", { host, headers: cookie });
    assert.equal(a.status, 403, `api host=${JSON.stringify(host)}`);
  }
});

test("Host check: a request with no Host header at all is rejected", async () => {
  const raw = await new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => sock.write("GET / HTTP/1.0\r\n\r\n"));
    let data = "";
    sock.on("data", (d) => (data += d)).on("end", () => resolve(data)).on("error", reject);
  });
  assert.match(raw, /^HTTP\/1\.1 (403|400) /);
});

test("Origin check: a foreign Origin is rejected even with the cookie", async () => {
  for (const origin of ["https://evil.example", `http://evil.example:${port}`, "null", `http://127.0.0.1:${port + 1}`]) {
    const r = await req("/api/instances", { headers: { ...cookie, origin } });
    assert.equal(r.status, 403, origin);
  }
  assert.equal((await req("/api/instances", { headers: { ...cookie, origin: `http://127.0.0.1:${port}` } })).status, 404);
  assert.equal((await req("/api/instances", { headers: { ...cookie, origin: `http://localhost:${port}` } })).status, 404);
});

test("no CORS headers, ever, including on preflight and errors", async () => {
  const responses = [
    await req("/"),
    await req("/api/instances"),
    await req("/", { host: "evil.example" }),
    await req("/", { method: "OPTIONS", headers: { origin: `http://127.0.0.1:${port}`, "access-control-request-method": "PUT" } }),
    await req("/", { method: "OPTIONS", headers: { origin: "https://evil.example" } }),
  ];
  for (const r of responses) {
    assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith("access-control-")), []);
  }
  assert.equal(responses[3].status, 405);
  assert.equal(responses[4].status, 403);
});

test("strict CSP and security headers on every kind of response", async () => {
  const responses = [await req("/"), await req("/s3/buckets"), await req("/nope.js"), await req("/api/x"), await req("/", { host: "evil.example" }), await req(`/?token=${token}`)];
  for (const r of responses) {
    const csp = r.headers["content-security-policy"];
    assert.ok(csp, "csp present");
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    // Everything except the (documented) inline-style-attribute allowance must be free of unsafe keywords and external origins.
    assert.doesNotMatch(csp.replace("style-src-attr 'unsafe-inline'", ""), /unsafe-inline|unsafe-eval|https?:|\*/);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["referrer-policy"], "no-referrer");
    assert.equal(r.headers["x-frame-options"], "DENY");
  }
});

test("CSP nonce: fresh per response, identical in the header and the page, never on assets or errors", async () => {
  const nonceOf = (csp) => /style-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
  const a = await req("/");
  const b = await req("/s3/buckets/x");
  const na = nonceOf(a.headers["content-security-policy"]);
  const nb = nonceOf(b.headers["content-security-policy"]);
  assert.ok(na && nb, "nonce in style-src");
  assert.notEqual(na, nb, "different nonce each response");
  assert.ok(Buffer.from(na, "base64").length >= 16, "at least 128 bits");
  assert.match(a.body, new RegExp(`<meta name="csp-nonce" content="${na.replace(/[+/=]/g, "\\$&")}"`), "page carries the same nonce");
  assert.ok(!a.body.includes("__ORCA_CSP_NONCE__"), "placeholder replaced");
  assert.ok(!b.body.includes(na), "a different response does not contain another response's nonce");
  assert.equal(a.headers["cache-control"], "no-store", "a page with a per-response nonce must not be cached");
  const asset = await req("/assets/missing.js");
  assert.ok(!asset.body.includes("nonce"));
  // Scripts stay locked down: the nonce is for styles only.
  assert.match(a.headers["content-security-policy"], /script-src 'self'(;|$)/);
  // 'unsafe-inline' appears ONLY in style-src-attr (inline style attributes); never for scripts or <style> elements.
  const directives = Object.fromEntries(a.headers["content-security-policy"].split("; ").map((d) => [d.split(" ")[0], d]));
  assert.equal(directives["style-src-attr"], "style-src-attr 'unsafe-inline'");
  for (const [name, value] of Object.entries(directives)) {
    if (name !== "style-src-attr") assert.doesNotMatch(value, /unsafe-inline|unsafe-eval|unsafe-hashes/, name);
  }
});

test("the built SPA is CSP-compatible: no inline scripts or styles, no external origins", () => {
  const html = readFileSync(new URL("../dist/web/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "inline <script>");
  assert.doesNotMatch(html, /<style/i, "inline <style>");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "inline event handler");
  assert.doesNotMatch(html, /(?:src|href)=["']https?:/i, "external origin");
});
