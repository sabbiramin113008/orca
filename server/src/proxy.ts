import type { IncomingMessage, ServerResponse } from "node:http";
import https from "node:https";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { operationName, type ActivityLog } from "./activity.js";
import type { InstanceRegistry } from "./instances.js";
import { isReadOnlyAllowed, sendReadOnlyDenied } from "./readonly.js";
import { SECURITY_HEADERS } from "./security.js";

export interface ProxyOptions {
  instances: InstanceRegistry;
  activity: ActivityLog;
  readOnly: boolean;
}

const sha256 = Hash.bind(null, "sha256");
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MAX_BUFFERED = 16 * 1024 * 1024;

/** Request headers never forwarded: our own auth, browser context, and hop-by-hop headers (§4.4 step 2). */
const DROP_REQUEST = /^(authorization|x-amz-date|x-amz-security-token|x-console-.*|host|connection|keep-alive|expect|origin|referer|cookie|accept-encoding|sec-.*|transfer-encoding|upgrade|te|trailer|proxy-.*)$/i;
/** Response headers never passed back: hop-by-hop, cookies (would share our host), and our security headers. */
const DROP_RESPONSE = /^(connection|keep-alive|set-cookie|proxy-.*|upgrade)$/i;

const SCOPE = /Credential=[^/,\s]+\/\d{8}\/([a-z0-9-]+)\/([a-z0-9-]+)\/aws4_request/;

/** An error produced by Orca itself (not by AWS). Marked so the UI can tell the difference. */
function proxyError(res: ServerResponse, status: number, code: string, message: string): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-orca-error": code,
  });
  res.end(JSON.stringify({ __type: "OrcaProxyError", code, message }));
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BUFFERED) {
        reject(new TooLarge());
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** `ANY /aws/*`: re-sign with the chosen instance's keys and forward over HTTPS (§4.4). */
export async function handleProxy(req: IncomingMessage, res: ServerResponse, opts: ProxyOptions): Promise<void> {
  const started = Date.now();
  const method = req.method ?? "GET";
  const rawUrl = req.url ?? "/";
  const qi = rawUrl.indexOf("?");
  const rawPath = qi < 0 ? rawUrl : rawUrl.slice(0, qi);
  const rawQuery = qi < 0 ? "" : rawUrl.slice(qi);

  let port = 0;
  let service = "unknown";
  let operation = `${method} ${rawPath}`;
  let error: string | undefined;

  // One activity record per request, written when the response is done (or the client left).
  res.once("close", () => {
    opts.activity.add({
      time: new Date(started).toISOString(),
      instance: port,
      service,
      operation,
      method,
      path: rawPath,
      status: res.statusCode,
      durationMs: Date.now() - started,
      ...(error ? { error } : {}),
    });
  });
  const fail = (status: number, code: string, message: string) => {
    error = message;
    proxyError(res, status, code, message);
  };

  // Only the literal `/aws` or `/aws/...` prefix is proxied (encoded variants are rejected).
  if (rawPath !== "/aws" && !rawPath.startsWith("/aws/")) return fail(404, "not_found", "not found");
  const upstreamPath = rawPath.slice(4) || "/";
  if (upstreamPath === "/__admin" || upstreamPath.startsWith("/__admin/")) {
    return fail(404, "not_found", "emulator admin routes are not proxied");
  }

  const instHeader = header(req, "x-console-instance");
  if (!instHeader || !/^\d{1,5}$/.test(instHeader)) {
    return fail(400, "bad_instance", "missing or invalid x-console-instance header");
  }
  port = Number(instHeader);
  const known = opts.instances.list().find((i) => i.port === port);
  if (!known) return fail(404, "unknown_instance", `no emulator instance discovered on port ${port}`);
  const secrets = opts.instances.secrets(port);
  if (!secrets) {
    return fail(503, "instance_not_running", `emulator on port ${port} is ${known.status}; it may be restarting`);
  }

  // Service and region come from the credential scope the SDK signed with, not from guesses.
  const scope = SCOPE.exec(header(req, "authorization") ?? "");
  if (!scope) return fail(400, "bad_credential_scope", "request is not SigV4-signed with a credential scope");
  const region = scope[1]!;
  service = scope[2]!;

  const query: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(rawQuery.slice(1))) {
    const prev = query[k];
    query[k] = prev === undefined ? v : ([] as string[]).concat(prev, v);
  }

  const target = header(req, "x-amz-target");
  const contentType = header(req, "content-type");
  const isS3 = service === "s3";

  // S3 bodies stream (the SDK supplies the payload hash). Everything else is small JSON/form: buffer it.
  let body: Buffer | undefined;
  if (!isS3 && method !== "GET" && method !== "HEAD") {
    try {
      body = await readBody(req);
    } catch (e) {
      return e instanceof TooLarge
        ? fail(413, "too_large", `request body over ${MAX_BUFFERED} bytes`)
        : fail(400, "bad_body", "could not read request body");
    }
  }
  let action: string | undefined;
  if (body && (contentType ?? "").startsWith("application/x-www-form-urlencoded")) {
    action = new URLSearchParams(body.toString("utf8")).get("Action") ?? undefined;
  }
  operation = operationName({ method, path: rawPath, target, action, xId: typeof query["x-id"] === "string" ? query["x-id"] : undefined });

  if (opts.readOnly && !isReadOnlyAllowed({ service, method, target, action })) {
    error = `blocked by read-only mode: ${operation}`;
    return sendReadOnlyDenied(res, { service, contentType, operation });
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || DROP_REQUEST.test(k)) continue;
    headers[k] = Array.isArray(v) ? v.join(",") : v;
  }
  headers["host"] = `127.0.0.1:${port}`;
  if (body) headers["content-length"] = String(body.length);

  if (isS3) {
    const hash = header(req, "x-amz-content-sha256");
    if (hash === undefined) {
      if (method === "GET" || method === "HEAD" || method === "DELETE") headers["x-amz-content-sha256"] = EMPTY_SHA256;
      else return fail(400, "missing_payload_hash", "S3 request without x-amz-content-sha256");
    } else if (hash.startsWith("STREAMING-AWS4-HMAC-SHA256-PAYLOAD")) {
      // Chunk signatures chain from the browser's dummy key and cannot be re-signed without rewriting the body.
      return fail(501, "unsupported_chunked_signing", "aws-chunked bodies with per-chunk signatures are not supported");
    }
  }

  let signedHeaders: Record<string, string>;
  try {
    const signer = new SignatureV4({
      service,
      region,
      sha256,
      credentials: { accessKeyId: secrets.accessKeyId, secretAccessKey: secrets.secretAccessKey },
      applyChecksum: false,
      uriEscapePath: !isS3,
    });
    const signed = await signer.sign({
      method,
      protocol: "https:",
      hostname: "127.0.0.1",
      port,
      path: upstreamPath,
      query,
      headers,
      ...(body ? { body } : {}),
    });
    signedHeaders = signed.headers as Record<string, string>;
  } catch (e) {
    return fail(500, "signing_failed", e instanceof Error ? e.message : "signing failed");
  }

  // `agent: false`: one connection per request, so a restarted emulator never meets a stale socket.
  const up = https.request(
    { host: "127.0.0.1", port, method, path: upstreamPath + rawQuery, headers: signedHeaders, ca: secrets.ca, agent: false },
    (ur) => {
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        if (v === undefined || DROP_RESPONSE.test(k) || k.toLowerCase() in SECURITY_HEADERS || k.toLowerCase() === "content-security-policy") continue;
        out[k] = v;
      }
      res.writeHead(ur.statusCode ?? 502, out);
      ur.pipe(res);
      ur.on("error", () => res.destroy());
    },
  );
  up.on("error", (e: NodeJS.ErrnoException) => {
    if (res.headersSent) return void res.destroy();
    fail(502, "upstream_error", `could not reach the emulator on port ${port}: ${e.code ?? e.message}`);
  });
  res.on("close", () => {
    if (!res.writableFinished) up.destroy();
  });

  if (body) up.end(body);
  else req.pipe(up);
}
