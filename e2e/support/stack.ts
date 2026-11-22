import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const SERVER_MAIN = path.join(ROOT, "server", "dist", "main.js")
export const NET_GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "net-guard.cjs")

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as net.AddressInfo).port
      s.close(() => resolve(p))
    })
  })
}

async function until<T>(what: string, fn: () => Promise<T | undefined | false>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(250)
  }
}

export async function stop(proc: ChildProcess | undefined): Promise<void> {
  if (!proc || proc.exitCode !== null) return
  await new Promise<void>((resolve) => {
    proc.once("exit", () => resolve())
    proc.kill("SIGTERM")
    setTimeout(() => proc.kill("SIGKILL"), 10_000).unref()
  })
}

export interface OrcaInstance {
  /** Launch URL including the one-time token. */
  url: string
  origin: string
  proc: ChildProcess
  /** JSON-lines log written by the network guard, when the instance was started with `guard: true`. */
  netLog?: string
}

export interface NetEvent {
  kind: "connect" | "dns" | "udp" | "spawn" | "violation"
  host?: string
  port?: number
  unix?: string
  name?: string
  address?: string | null
  cmd?: string
  what?: string
}

export function readNetLog(file: string): NetEvent[] {
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as NetEvent)
}

export interface Credentials {
  accessKeyId: string
  secretAccessKey: string
  ca: Buffer
}

/** A real AWS Emulator plus the Orca servers pointed at it. Torn down at the end of the run. */
export class Stack {
  readonly home = mkdtempSync(path.join(os.tmpdir(), "orca-e2e-"))
  readonly dir = path.join(this.home, ".aws", "emulator")
  port = 0
  private emu: ChildProcess | undefined
  private readonly orcas: OrcaInstance[] = []

  constructor(private readonly bin: string) {}

  static async start(): Promise<Stack> {
    const bin = process.env["ORCA_TEST_EMULATOR_BIN"]
    if (!bin) throw new Error("Set ORCA_TEST_EMULATOR_BIN to the aws-emulator binary (or e2e/scripts/docker-emulator.sh on macOS).")
    if (!existsSync(SERVER_MAIN)) throw new Error("server/dist is missing: run `pnpm -C server build` first.")
    const s = new Stack(bin)
    s.port = await freePort()
    await s.startEmulator()
    return s
  }

  private async startEmulator(): Promise<void> {
    this.emu = spawn(this.bin, ["-p", String(this.port), "-t", "off"], { env: { ...process.env, HOME: this.home }, stdio: "ignore" })
    await until("the emulator to become healthy", () => this.healthy())
  }

  private async healthy(): Promise<boolean> {
    const d = path.join(this.dir, String(this.port))
    if (!existsSync(path.join(d, "ca.pem")) || !existsSync(path.join(d, "emulator_credentials"))) return false
    const ca = readFileSync(path.join(d, "ca.pem"))
    return new Promise((resolve) => {
      const req = https.request({ host: "127.0.0.1", port: this.port, path: "/__admin/health", ca, timeout: 2000 }, (res) => {
        res.resume()
        resolve(res.statusCode === 200)
      })
      req.on("error", () => resolve(false)).on("timeout", () => req.destroy())
      req.end()
    })
  }

  /** Stop and start the emulator again on the same port: new keys, new certificate, empty state. */
  async restartEmulator(): Promise<void> {
    await stop(this.emu)
    await this.startEmulator()
  }

  /** Keys and CA as they are right now (they change on every emulator start). */
  credentials(): Credentials {
    const d = path.join(this.dir, String(this.port))
    const text = readFileSync(path.join(d, "emulator_credentials"), "utf8")
    const get = (k: string) => new RegExp(`${k}\\s*=\\s*(\\S+)`).exec(text)?.[1] ?? ""
    return { accessKeyId: get("aws_access_key_id"), secretAccessKey: get("aws_secret_access_key"), ca: readFileSync(path.join(d, "ca.pem")) }
  }

  /** Start another Orca. `dir` defaults to this stack's emulator folder. */
  async orca(opts: { readOnly?: boolean; dir?: string; guard?: boolean } = {}): Promise<OrcaInstance> {
    const netLog = opts.guard ? path.join(this.home, `net-${this.orcas.length}.jsonl`) : undefined
    const args = [SERVER_MAIN, "--port", "0", "--no-open", "--emulator-dir", opts.dir ?? this.dir, ...(opts.readOnly ? ["--read-only"] : [])]
    const env = netLog ? { ...process.env, NODE_OPTIONS: `--require=${NET_GUARD}`, ORCA_NET_LOG: netLog } : process.env
    const proc = spawn("node", args, { env, stdio: ["ignore", "pipe", "ignore"] })
    const url = await new Promise<string>((resolve, reject) => {
      let out = ""
      proc.stdout!.on("data", (d: Buffer) => {
        out += d.toString()
        const nl = out.indexOf("\n")
        if (nl >= 0) resolve(out.slice(0, nl))
      })
      proc.once("exit", (code) => reject(new Error(`orca exited early (${code})`)))
    })
    const inst: OrcaInstance = { url, origin: new URL(url).origin, proc, ...(netLog ? { netLog } : {}) }
    this.orcas.push(inst)
    return inst
  }

  async dispose(): Promise<void> {
    for (const o of this.orcas) await stop(o.proc)
    await stop(this.emu)
  }
}
