import http from "node:http"
import { expect, nav, test } from "../support/fixtures"

interface Res { status: number; headers: http.IncomingHttpHeaders; body: string }
/** A header as one string (Node types them as string or string[]). */
const h = (r: Res, name: string): string => [r.headers[name] ?? ""].flat().join(", ")
/** Raw request, so the test controls Host, Origin and the exact path. */
function raw(origin: string, p: string, headers: Record<string, string> = {}): Promise<Res> {
  const u = new URL(origin)
  return new Promise((resolve, reject) => {
    const r = http.request({ host: u.hostname, port: u.port, path: p, headers: { host: u.host, ...headers } }, (res) => {
      let body = ""
      res.on("data", (d) => (body += d))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    r.on("error", reject).end()
  })
}

test.describe("security model (PROJECT.md §7)", () => {
  test("the API and the proxy need the session cookie; the launch token works only at /", async ({ orca }) => {
    expect((await raw(orca.origin, "/api/instances")).status).toBe(401)
    expect((await raw(orca.origin, "/api/meta")).status).toBe(401)
    expect((await raw(orca.origin, "/aws/")).status).toBe(401)
    const token = new URL(orca.url).searchParams.get("token")!
    const elsewhere = await raw(orca.origin, `/api/instances?token=${token}`)
    expect(elsewhere.status).toBe(401)
    expect(elsewhere.headers["set-cookie"]).toBeUndefined()
    const bad = await raw(orca.origin, "/?token=not-the-token")
    expect(bad.status).toBe(403)
    expect(bad.headers["set-cookie"]).toBeUndefined()
    const good = await raw(orca.origin, `/?token=${token}`)
    expect(good.status).toBe(302)
    expect(h(good, "set-cookie")).toMatch(/HttpOnly; SameSite=Strict/)
  })

  test("a request whose Host is not loopback is refused (DNS rebinding), and so is a foreign Origin", async ({ orca }) => {
    const port = new URL(orca.origin).port
    for (const host of ["evil.example", `evil.example:${port}`, `127.0.0.1:${Number(port) + 1}`]) {
      expect((await raw(orca.origin, "/", { host })).status, host).toBe(403)
    }
    expect((await raw(orca.origin, "/", { host: `localhost:${port}` })).status).toBe(200)
    expect((await raw(orca.origin, "/", { origin: "https://evil.example" })).status).toBe(403)
  })

  test("every response carries the strict CSP and no CORS headers", async ({ orca }) => {
    for (const p of ["/", "/s3", "/assets/missing.js", "/api/instances"]) {
      const r = await raw(orca.origin, p)
      const csp = h(r, "content-security-policy")
      expect(csp, p).toContain("default-src 'self'")
      expect(csp, p).toContain("script-src 'self'")
      expect(csp, p).toContain("frame-ancestors 'none'")
      expect(csp, p).not.toMatch(/unsafe-eval|https?:|\*/)
      // 'unsafe-inline' may appear only for style attributes (CodeMirror), never for scripts or <style> elements.
      expect(csp.replace("style-src-attr 'unsafe-inline'", ""), p).not.toContain("unsafe-inline")
      expect(Object.keys(r.headers).filter((h) => h.startsWith("access-control-")), p).toEqual([])
      expect(r.headers["x-content-type-options"]).toBe("nosniff")
    }
  })

  test("the page HTML carries a fresh CSP nonce on every load", async ({ orca }) => {
    const a = await raw(orca.origin, "/")
    const b = await raw(orca.origin, "/")
    const nonce = (r: Res) => /'nonce-([^']+)'/.exec(h(r, "content-security-policy"))?.[1]
    expect(nonce(a)).toBeTruthy()
    expect(nonce(a)).not.toBe(nonce(b))
    expect(a.body).toContain(`content="${nonce(a)}"`)
  })

  test("the browser holds only dummy credentials: no emulator key appears in anything the page can read", async ({ app, stack }) => {
    const { accessKeyId, secretAccessKey } = stack.credentials()
    await nav(app, "S3").click()
    await expect(app.getByRole("heading", { name: "S3 buckets" })).toBeVisible()
    const dom = await app.evaluate(() => document.documentElement.outerHTML + JSON.stringify(Object.entries(localStorage)))
    expect(dom).not.toContain(accessKeyId)
    expect(dom).not.toContain(secretAccessKey)
    const instances = await app.evaluate(async () => (await fetch("/api/instances")).text())
    expect(instances).not.toContain(accessKeyId)
    expect(instances).not.toContain(secretAccessKey)
    expect(instances).not.toMatch(/BEGIN CERTIFICATE|aws_secret/)
  })
})
