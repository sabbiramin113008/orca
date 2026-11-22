"use strict"
/**
 * Network guard for PROJECT.md §7.6 / §7.7. Preload it under a Node process (`node --require net-guard.cjs ...`).
 * It writes one JSON line per event to $ORCA_NET_LOG and BLOCKS anything that leaves loopback:
 *   connect   every TCP connection the process opens (https, tls, fetch and http2 all go through net.Socket)
 *   dns       every name lookup (loopback names are allowed, anything else is a violation)
 *   udp       every datagram send
 *   spawn     every child process
 *   violation anything that tried to leave loopback (the attempt is refused)
 * This watches a running process from the inside, so it also catches code paths a static scan cannot see.
 */
const fs = require("node:fs")
const net = require("node:net")
const dns = require("node:dns")
const dgram = require("node:dgram")
const cp = require("node:child_process")

const LOG = process.env.ORCA_NET_LOG
const write = (o) => {
  if (LOG) fs.appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...o }) + "\n")
}
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|\[::1\]|localhost|::ffff:127\.\d+\.\d+\.\d+)$/i
const isLoopback = (h) => LOOPBACK.test(String(h))

function refusal(what, detail) {
  write({ kind: "violation", what, ...detail })
  const e = new Error(`orca-net-guard: refused ${what} ${JSON.stringify(detail)}`)
  e.code = "ORCA_NET_BLOCKED"
  return e
}

// ---- TCP (also covers tls, https, http2 and the built-in fetch)
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  // net.connect() hands Socket#connect an already-normalised [options, cb] array; direct callers pass raw args.
  const opts = Array.isArray(args[0]) ? args[0][0] : net._normalizeArgs(args)[0]
  if (opts.path) {
    write({ kind: "connect", unix: opts.path })
    return connect.apply(this, args)
  }
  const host = opts.host || "localhost"
  write({ kind: "connect", host, port: opts.port })
  if (!isLoopback(host)) {
    const e = refusal("connect", { host, port: opts.port })
    process.nextTick(() => this.destroy(e))
    return this
  }
  return connect.apply(this, args)
}

// ---- DNS
function guardDns(obj, name, promise) {
  const original = obj[name]
  if (typeof original !== "function") return
  obj[name] = function (host, ...rest) {
    write({ kind: "dns", fn: name, name: String(host) })
    if (!isLoopback(host) && !net.isIP(String(host))) {
      const e = refusal("dns", { fn: name, name: String(host) })
      if (promise) return Promise.reject(e)
      const cb = rest[rest.length - 1]
      if (typeof cb === "function") return void process.nextTick(() => cb(e))
      throw e
    }
    return original.call(this, host, ...rest)
  }
}
for (const fn of ["lookup", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCname", "resolveMx", "resolveNs", "resolveTxt", "resolveSrv", "reverse"]) {
  guardDns(dns, fn, false)
  guardDns(dns.promises, fn, true)
}

// ---- UDP
const send = dgram.Socket.prototype.send
dgram.Socket.prototype.send = function (...args) {
  const address = args.find((a, i) => typeof a === "string" && i > 0 && !/^\d+$/.test(a) && typeof args[i - 1] === "number")
  write({ kind: "udp", address: address ?? null })
  if (!address || !isLoopback(address)) {
    const e = refusal("udp", { address: address ?? null })
    const cb = args.find((a) => typeof a === "function")
    if (cb) process.nextTick(() => cb(e))
    return
  }
  return send.apply(this, args)
}

// ---- child processes (logged, not blocked)
for (const fn of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  const original = cp[fn]
  cp[fn] = function (cmd, ...rest) {
    write({ kind: "spawn", fn, cmd: String(cmd) })
    return original.call(this, cmd, ...rest)
  }
}
