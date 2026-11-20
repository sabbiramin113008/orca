#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { ActivityLog } from "./activity.js";
import { createApp } from "./app.js";
import { defaultEmulatorDir, InstanceRegistry } from "./instances.js";
import { newToken } from "./security.js";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "9298" },
    "emulator-dir": { type: "string" },
    "read-only": { type: "boolean", default: false },
    "no-open": { type: "boolean", default: false },
  },
  strict: true,
});

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`invalid --port: ${values.port}`);
  process.exit(2);
}

const emulatorDir = path.resolve(values["emulator-dir"] ?? defaultEmulatorDir());
const token = newToken();
let listeningPort = port;
const instances = new InstanceRegistry({ dir: emulatorDir });
const activity = new ActivityLog(500);
const version = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
const handle = createApp({
  token,
  getPort: () => listeningPort,
  instances,
  activity,
  readOnly: values["read-only"] ?? false,
  version,
  emulatorDir,
});

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {}); // no browser available: the URL is already printed
    child.unref();
  } catch {
    /* ignore */
  }
}

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(
    err.code === "EADDRINUSE"
      ? `port ${port} is already in use; pick another with --port (or --port 0 for any free port)`
      : `server error: ${err.message}`,
  );
  process.exit(1);
});

// Bind to loopback only (PROJECT.md §7.1). There is deliberately no flag to change this.
server.listen(port, "127.0.0.1", () => {
  listeningPort = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${listeningPort}/?token=${token}`;
  // First line of output is the launch URL (§9.2). Everything else goes to stderr.
  console.log(url);
  console.error(`watching ${emulatorDir}`);
  void instances.start();
  if (!values["no-open"]) openBrowser(url);
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    instances.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  });
}
