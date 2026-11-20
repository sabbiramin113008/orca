import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface ActivityEntry {
  id: number;
  time: string;
  instance: number;
  service: string;
  operation: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  /** Set when the proxy itself failed or blocked the request (not an AWS error). */
  error?: string;
}

/** In-memory ring buffer of the most recent proxied requests (§5.6). */
export class ActivityLog extends EventEmitter {
  private readonly buf: ActivityEntry[] = [];
  private nextId = 1;

  constructor(readonly capacity = 500) {
    super();
  }

  add(entry: Omit<ActivityEntry, "id">): ActivityEntry {
    const full: ActivityEntry = { id: this.nextId++, ...entry };
    this.buf.push(full);
    if (this.buf.length > this.capacity) this.buf.shift();
    this.emit("entry", full);
    return full;
  }

  snapshot(): ActivityEntry[] {
    return [...this.buf];
  }
}

/**
 * Operation name for display: `X-Amz-Target` suffix, else the query-protocol `Action`, else the SDK's
 * `x-id` query parameter (S3, Lambda), else method + path.
 */
export function operationName(opts: {
  method: string;
  path: string;
  target?: string | undefined;
  action?: string | undefined;
  xId?: string | undefined;
}): string {
  if (opts.target) return opts.target.slice(opts.target.lastIndexOf(".") + 1);
  if (opts.action) return opts.action;
  if (opts.xId) return opts.xId;
  return `${opts.method} ${opts.path}`;
}

/** `GET /api/activity/stream`: a snapshot of the buffer, then one event per new entry. */
export function streamActivity(req: IncomingMessage, res: ServerResponse, log: ActivityLog): void {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
  });
  res.write(`retry: 3000\nevent: snapshot\ndata: ${JSON.stringify(log.snapshot())}\n\n`);
  const onEntry = (e: ActivityEntry) => res.write(`event: entry\ndata: ${JSON.stringify(e)}\n\n`);
  log.on("entry", onEntry);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  ping.unref();
  req.on("close", () => {
    clearInterval(ping);
    log.off("entry", onEntry);
  });
}
