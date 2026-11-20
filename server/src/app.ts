import type { IncomingMessage, ServerResponse } from "node:http";
import {
  applySecurityHeaders,
  checkHost,
  checkOrigin,
  handleTokenSwap,
  hasSession,
} from "./security.js";
import type { InstanceRegistry } from "./instances.js";
import { serveStatic } from "./static.js";

export interface AppOptions {
  token: string;
  /** The port the server is actually listening on (known only after `listen`). */
  getPort: () => number;
  instances?: InstanceRegistry;
  /** Override the SPA directory (tests). */
  webRoot?: string;
}

function deny(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end(message + "\n");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const PROTECTED = /^\/(api|aws)(\/|$)/;

export function createApp(opts: AppOptions) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    applySecurityHeaders(res);
    const port = opts.getPort();

    // Order matters: Host and Origin checks come before anything else, including static files.
    if (!checkHost(req, port)) return deny(res, 403, "forbidden: bad Host header");
    if (!checkOrigin(req, port)) return deny(res, 403, "forbidden: bad Origin");

    let url: URL;
    let pathname: string;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return deny(res, 400, "bad request");
    }

    if (pathname === "/" && url.searchParams.has("token")) {
      return handleTokenSwap(res, url.searchParams.get("token") ?? "", opts.token);
    }

    if (PROTECTED.test(pathname)) {
      if (!hasSession(req, opts.token)) {
        return json(res, 401, { error: "unauthorized", message: "open Orca using the launch URL printed at startup" });
      }
      if (pathname === "/api/instances" && req.method === "GET" && opts.instances) {
        return json(res, 200, { instances: opts.instances.list() });
      }
      // More routes arrive in later tasks (T-201 /aws proxy, T-203 activity, /api/meta).
      return json(res, 404, { error: "not_found" });
    }

    return serveStatic(req, res, opts.webRoot);
  };
}
