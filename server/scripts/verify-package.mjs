// Release gate (T-491): install the packed tarball into an empty project, start it the way a user does
// (`npx orca-console`), and check it serves the app. Runs on Linux, macOS and Windows in CI.
//   node scripts/verify-package.mjs [path-to-tarball]   (default: pack the current package first)
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const win = process.platform === "win32"
const serverDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const tmp = mkdtempSync(path.join(os.tmpdir(), "orca-verify-"))
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "pipe", encoding: "utf8", shell: win, ...opts })

let tarball = process.argv[2]
if (!tarball) {
  run("npm", ["pack", "--pack-destination", tmp], { cwd: serverDir })
  tarball = path.join(tmp, readdirSync(tmp).find((f) => f.endsWith(".tgz")))
}
tarball = path.resolve(tarball)

const project = path.join(tmp, "project")
run("node", ["-e", `require("fs").mkdirSync(${JSON.stringify(project)})`])
run("npm", ["init", "-y"], { cwd: project })
run("npm", ["install", "--no-audit", "--no-fund", tarball], { cwd: project })

const emu = path.join(tmp, "emulators")
run("node", ["-e", `require("fs").mkdirSync(${JSON.stringify(emu)})`])
const child = spawn("npx", ["--no-install", "orca-console", "--no-open", "--port", "0", "--emulator-dir", emu], { cwd: project, shell: win })
let out = ""
child.stdout.on("data", (d) => (out += d))
child.stderr.on("data", (d) => (out += d))

let failed = false
const check = (name, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`)
  if (!ok) failed = true
}
try {
  const deadline = Date.now() + 30_000
  let url
  while (!url && Date.now() < deadline) {
    url = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0]
    if (!url) await new Promise((r) => setTimeout(r, 200))
  }
  check("started and printed a loopback launch URL", Boolean(url))
  if (url) {
    const r = await fetch(url, { redirect: "manual" })
    const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]
    check("launch URL starts a session", cookie.length > 0)
    const page = await fetch(new URL("/", url), { headers: { cookie } })
    const html = await page.text()
    check("serves the embedded web app", page.status === 200 && html.includes('id="root"'))
    check("strict CSP", (page.headers.get("content-security-policy") ?? "").includes("default-src 'self'"))
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
    const got = await Promise.all(assets.map((a) => fetch(new URL(a, url), { headers: { cookie } }).then((x) => x.status)))
    check(`all ${assets.length} bundled assets load`, assets.length > 0 && got.every((s) => s === 200))
  }
} finally {
  if (win) {
    try { run("taskkill", ["/pid", String(child.pid), "/t", "/f"]) } catch {}
  } else child.kill("SIGTERM")
  await new Promise((r) => setTimeout(r, 300))
  try { rmSync(tmp, { recursive: true, force: true }) } catch {}
}
process.exit(failed ? 1 : 0)
