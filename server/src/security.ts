import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export const COOKIE_NAME = "orca_session";

/** Random 32-byte session token (PROJECT.md §7.2). Lives only in memory. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Constant-time comparison that does not leak length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** §7.3: only `127.0.0.1:<port>` and `localhost:<port>` are accepted (blocks DNS rebinding). */
export function checkHost(req: IncomingMessage, port: number): boolean {
  const host = req.headers.host;
  if (typeof host !== "string") return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

/** Defence in depth on top of SameSite=Strict: a browser Origin, when sent, must be us. */
export function checkOrigin(req: IncomingMessage, port: number): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function hasSession(req: IncomingMessage, token: string): boolean {
  const value = parseCookies(req.headers.cookie)[COOKIE_NAME];
  return value !== undefined && safeEqual(value, token);
}

/** §7.5: strict CSP and friends. No CORS headers are ever sent (§7.4). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
};

export function applySecurityHeaders(res: ServerResponse): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
}

/** `GET /?token=…`: swap the launch token for an HttpOnly cookie and redirect (§7.2). */
export function handleTokenSwap(res: ServerResponse, provided: string, token: string): void {
  if (!safeEqual(provided, token)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("invalid token\n");
    return;
  }
  res.writeHead(302, {
    "set-cookie": `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`,
    location: "/",
    "cache-control": "no-store",
  });
  res.end();
}
