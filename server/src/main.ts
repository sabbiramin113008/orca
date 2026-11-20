#!/usr/bin/env node
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.js";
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

const token = newToken();
let listeningPort = port;
const handle = createApp({ token, getPort: () => listeningPort });
const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

// Bind to loopback only (PROJECT.md §7.1). There is deliberately no flag to change this.
server.listen(port, "127.0.0.1", () => {
  listeningPort = (server.address() as AddressInfo).port;
  // First line of output is the launch URL (§9.2).
  console.log(`http://127.0.0.1:${listeningPort}/?token=${token}`);
});
