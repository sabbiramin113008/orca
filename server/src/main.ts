#!/usr/bin/env node
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import type { AddressInfo } from "node:net";
import { serveStatic } from "./static.js";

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

const server = createServer((req, res) => {
  serveStatic(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

// Bind to loopback only (PROJECT.md §7.1). There is deliberately no flag to change this.
server.listen(port, "127.0.0.1", () => {
  const { port: actual } = server.address() as AddressInfo;
  // First line of output is the launch URL (§9.2). Token arrives in T-101.
  console.log(`http://127.0.0.1:${actual}/`);
});
