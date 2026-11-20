import { parseArgs } from "node:util";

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

// Bind to loopback only (PROJECT.md §7.1). There is deliberately no flag to change this.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch: () => new Response("orca: hello\n"),
});

// First line of output is the launch URL (§9.2). Token arrives in T-101.
console.log(`http://127.0.0.1:${server.port}/`);
