import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The built SPA lives next to the compiled server: dist/main.js -> dist/web/.
export const webRoot = fileURLToPath(new URL("./web/", import.meta.url));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Serve the embedded SPA. Returns false if the request is not a static request. */
export async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  root: string = webRoot,
  nonce?: string,
): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end();
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname.includes("\0")) {
    res.writeHead(400).end();
    return;
  }

  // Resolve inside root only (blocks ../ traversal, including encoded forms).
  const rel = path.normalize(pathname).replace(/^([/\\])+/, "");
  const target = path.join(root, rel);
  if (target !== root && !target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) {
    res.writeHead(404).end();
    return;
  }

  let file = target;
  if (!(await isFile(file))) {
    // Missing assets are real 404s; extensionless routes fall back to the SPA shell.
    if (path.extname(pathname) !== "" || pathname.startsWith("/api/") || pathname.startsWith("/aws/")) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found\n");
      return;
    }
    file = path.join(root, "index.html");
    if (!(await isFile(file))) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end("web assets missing; run the web build\n");
      return;
    }
  }

  const ext = path.extname(file);
  if (path.basename(file) === "index.html" && nonce !== undefined) {
    // The page carries this response's CSP nonce so the app can pass it to libraries that inject styles.
    const html = (await readFile(file, "utf8")).replaceAll("__ORCA_CSP_NONCE__", nonce);
    res.writeHead(200, { "content-type": TYPES[ext]!, "cache-control": "no-store", "content-length": Buffer.byteLength(html) });
    res.end(req.method === "HEAD" ? undefined : html);
    return;
  }
  const immutable = rel.startsWith("assets" + path.sep);
  res.writeHead(200, {
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}
