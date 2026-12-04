import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";

export type InstanceStatus = "running" | "starting" | "stopped";

/** What the browser may see. Never contains keys or certificates (§7.8). */
export interface PublicInstance {
  port: number;
  status: InstanceStatus;
  /** Increments every time the emulator restarts (new keys + CA). The UI uses it to clear caches. */
  generation: number;
  endpoint: string;
  /** The `region` from the emulator's `config` file: the console's default region for this instance. */
  region: string;
}

/** What only the proxy may see. */
export interface InstanceSecrets {
  accessKeyId: string;
  secretAccessKey: string;
  ca: Buffer;
}

interface Entry extends InstanceSecrets {
  port: number;
  region: string;
  fingerprint: string;
  generation: number;
  status: InstanceStatus;
  firstSeen: number;
  everHealthy: boolean;
}

/** `ORCA_EMULATOR_DIR`, else `~/.aws/emulator` (§4.5). */
export function defaultEmulatorDir(): string {
  return process.env.ORCA_EMULATOR_DIR || path.join(os.homedir(), ".aws", "emulator");
}

/** Minimal INI reader: `key = value` lines, section headers ignored. */
export function parseIni(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

export interface Loaded extends InstanceSecrets {
  fingerprint: string;
  region: string;
}

/**
 * Read one `<dir>/<port>/` folder. Returns null unless `emulator_credentials`, `config` and
 * `ca.pem` all exist and are usable (the emulator leaves an empty folder behind on stop, and
 * files appear one by one during startup). `config` is only checked for presence: its
 * `ca_bundle` path is the path inside the emulator's own container, so we use the sibling `ca.pem`.
 */
export async function loadInstance(dir: string): Promise<Loaded | null> {
  try {
    const [credsText, ca, config] = await Promise.all([
      readFile(path.join(dir, "emulator_credentials"), "utf8"),
      readFile(path.join(dir, "ca.pem")),
      readFile(path.join(dir, "config"), "utf8"),
    ]);
    const creds = parseIni(credsText);
    const accessKeyId = creds["aws_access_key_id"];
    const secretAccessKey = creds["aws_secret_access_key"];
    if (!accessKeyId || !secretAccessKey || ca.length === 0 || config.length === 0) return null;
    const fingerprint = createHash("sha256").update(credsText).update("\0").update(ca).digest("hex");
    const configured = parseIni(config)["region"] ?? "";
    const region = /^[a-z]{2,}(?:-[a-z]+)+-\d$/.test(configured) ? configured : "us-east-1";
    return { accessKeyId, secretAccessKey, ca, fingerprint, region };
  } catch {
    return null;
  }
}

/** `GET https://127.0.0.1:<port>/__admin/health` trusting only this instance's CA. Always loopback (§7.7). */
export function checkHealth(port: number, ca: Buffer, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const req = https.request(
      { host: "127.0.0.1", port, path: "/__admin/health", method: "GET", ca, timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
    req.end();
  });
}

export interface RegistryOptions {
  dir: string;
  pollIntervalMs?: number;
  /** After this long without ever being healthy, `starting` becomes `stopped`. */
  startingGraceMs?: number;
}

/**
 * Discovers emulator instances under `dir`, watches for changes, polls health, and detects
 * restarts (keys/CA change). Emits `restart` (port) when an instance restarted, `added`, `removed`.
 */
export class InstanceRegistry extends EventEmitter {
  private readonly entries = new Map<number, Entry>();
  /** Last generation of ports that disappeared, so a stop followed by a start counts as a restart. */
  private readonly lastGeneration = new Map<number, number>();
  private readonly dir: string;
  private readonly pollMs: number;
  private readonly graceMs: number;
  private timer: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;
  private watcher: FSWatcher | undefined;
  private inflight: Promise<void> | undefined;
  private stopped = false;

  constructor(opts: RegistryOptions) {
    super();
    this.dir = opts.dir;
    this.pollMs = opts.pollIntervalMs ?? 3000;
    this.graceMs = opts.startingGraceMs ?? 15000;
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.refresh();
    this.ensureWatcher();
    this.timer = setInterval(() => {
      this.ensureWatcher();
      void this.refresh();
    }, this.pollMs);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.watcher?.close();
    this.watcher = undefined;
  }

  list(): PublicInstance[] {
    return [...this.entries.values()]
      .sort((a, b) => a.port - b.port)
      .map((e) => ({
        port: e.port,
        status: e.status,
        generation: e.generation,
        endpoint: `https://127.0.0.1:${e.port}`,
        region: e.region,
      }));
  }

  /** Secrets for the proxy. Only for instances that are currently running (§7.7). */
  secrets(port: number): InstanceSecrets | undefined {
    const e = this.entries.get(port);
    if (!e || e.status !== "running") return undefined;
    return { accessKeyId: e.accessKeyId, secretAccessKey: e.secretAccessKey, ca: e.ca };
  }

  /** Rescan the folder and re-check health. Concurrent calls share one run. */
  refresh(): Promise<void> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private ensureWatcher(): void {
    if (this.watcher || this.stopped) return;
    try {
      // Recursive watching works on macOS, Windows and Linux with Node >= 20.
      this.watcher = watch(this.dir, { recursive: true }, () => {
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.refresh(), 100);
        this.debounce.unref();
      });
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = undefined; // retried on the next poll
      });
    } catch {
      this.watcher = undefined; // folder does not exist yet; polling still discovers it later
    }
  }

  private async doRefresh(): Promise<void> {
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch {
      /* folder missing: no instances */
    }
    const found = new Map<number, Loaded>();
    await Promise.all(
      names.map(async (name) => {
        if (!/^\d{1,5}$/.test(name)) return;
        const port = Number(name);
        if (port < 1 || port > 65535) return;
        const loaded = await loadInstance(path.join(this.dir, name));
        if (loaded) found.set(port, loaded);
      }),
    );

    for (const port of [...this.entries.keys()]) {
      if (!found.has(port)) {
        this.lastGeneration.set(port, this.entries.get(port)!.generation);
        this.entries.delete(port);
        this.emit("removed", port);
      }
    }

    const now = Date.now();
    for (const [port, loaded] of found) {
      const existing = this.entries.get(port);
      if (!existing) {
        // The emulator deletes its files on stop, so a restart usually shows up as remove + add.
        // Any port we have seen before this session lost its in-memory state: bump the generation.
        const previous = this.lastGeneration.get(port);
        this.entries.set(port, { ...loaded, port, generation: (previous ?? 0) + 1, status: "starting", firstSeen: now, everHealthy: false });
        this.emit("added", port);
        if (previous !== undefined) this.emit("restart", port);
      } else if (existing.fingerprint !== loaded.fingerprint) {
        // New keys / new CA: the emulator restarted and its in-memory state is gone.
        Object.assign(existing, loaded, {
          generation: existing.generation + 1,
          status: "starting" as InstanceStatus,
          firstSeen: now,
          everHealthy: false,
        });
        this.emit("restart", port);
      }
    }

    await Promise.all(
      [...this.entries.values()].map(async (e) => {
        const ok = await checkHealth(e.port, e.ca);
        const current = this.entries.get(e.port);
        if (!current || current.fingerprint !== e.fingerprint) return; // restarted while we were checking
        if (ok) {
          current.status = "running";
          current.everHealthy = true;
        } else if (current.everHealthy || Date.now() - current.firstSeen >= this.graceMs) {
          current.status = "stopped";
        } else {
          current.status = "starting";
        }
      }),
    );
  }
}
