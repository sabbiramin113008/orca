export interface FakeFn {
  state: string
  behavior: "echo" | "fail" | "timeout" | "empty"
  env?: Record<string, string>
  tags?: Record<string, string>
}

/** In-memory Lambda that reproduces what the real emulator does: failures answer HTTP 200 with a function error. */
export const lam = {
  fns: new Map<string, FakeFn>(),
  calls: [] as { name: string; input: Record<string, any> }[], // eslint-disable-line @typescript-eslint/no-explicit-any
  listPage: 50,
  failList: false,
  /** Like the real emulator, ListFunctions omits State; GetFunctionConfiguration has it. */
  listIncludesState: false,
}
export const calls = (n: string) => lam.calls.filter((c) => c.name === n)
const err = (name: string, message: string, status = 400) => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, requestId: "R" } })
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
const bytes = (s: string) => new TextEncoder().encode(s)

export function reset() {
  lam.fns = new Map()
  lam.calls = []
  lam.listPage = 50
  lam.failList = false
  lam.listIncludesState = false
}
export const addFn = (name: string, f: Partial<FakeFn> = {}) => lam.fns.set(name, { state: "Active", behavior: "echo", ...f })

function config(name: string, f: FakeFn) {
  return {
    FunctionName: name,
    FunctionArn: `arn:aws:lambda:us-east-1:000000000000:function:${name}`,
    Runtime: "python3.12",
    Handler: "index.handler",
    Role: "arn:aws:iam::000000000000:role/r",
    MemorySize: 128,
    Timeout: 3,
    CodeSize: 244,
    CodeSha256: "XBzmgVwmZCoILathhW63UsjXP3LUPxNTVhMqDdlMwFk=",
    LastModified: "2026-11-21T18:33:57.004+0000",
    State: f.state,
    ...(f.state === "Pending" ? { StateReason: "The function is being created.", LastUpdateStatus: "InProgress" } : { LastUpdateStatus: "Successful" }),
    PackageType: "Zip",
    Architectures: ["x86_64"],
    ...(f.env ? { Environment: { Variables: f.env } } : {}),
  }
}

const LOG = (id: string, lines: string[]) =>
  b64(`START RequestId: ${id} Version: $LATEST\n${lines.join("\n")}\nEND RequestId: ${id}\nREPORT RequestId: ${id}\tDuration: 3.30 ms\tBilled Duration: 4 ms\tMemory Size: 128 MB\tMax Memory Used: 1 MB\t\n`)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function send(cmd: { constructor: { name: string }; input: Record<string, any> }): Promise<unknown> {
  const name = cmd.constructor.name
  const i = cmd.input
  lam.calls.push({ name, input: i })
  switch (name) {
    case "ListFunctionsCommand": {
      if (lam.failList) throw err("ServiceException", "The service encountered an internal error", 500)
      const all = [...lam.fns.keys()].sort()
      const start = i.Marker ? Number(i.Marker) : 0
      const page = all.slice(start, start + lam.listPage)
      return { Functions: page.map((n) => { const c = config(n, lam.fns.get(n)!); if (lam.listIncludesState) return c; const { State, StateReason, LastUpdateStatus, ...rest } = c as Record<string, unknown>; void State; void StateReason; void LastUpdateStatus; return rest }), NextMarker: start + page.length < all.length ? String(start + page.length) : undefined }
    }
    case "GetFunctionConfigurationCommand": {
      const f = lam.fns.get(i.FunctionName)
      if (!f) throw err("ResourceNotFoundException", `Function not found: arn:aws:lambda:us-east-1:000000000000:function:${i.FunctionName}`, 404)
      return config(i.FunctionName, f)
    }
    case "GetFunctionCommand": {
      const f = lam.fns.get(i.FunctionName)
      if (!f) throw err("ResourceNotFoundException", `Function not found: arn:aws:lambda:us-east-1:000000000000:function:${i.FunctionName}`, 404)
      return { Configuration: config(i.FunctionName, f), Tags: f.tags ?? {} }
    }
    case "InvokeCommand": {
      const f = lam.fns.get(i.FunctionName)
      if (!f) throw err("ResourceNotFoundException", `Function not found: arn:aws:lambda:us-east-1:000000000000:function:${i.FunctionName}`, 404)
      if (f.state !== "Active") throw err("ResourceConflictException", `The operation cannot be performed at this time. The function is currently in the following state: ${f.state}`, 409)
      const id = "req-1234"
      const body = new TextDecoder().decode(i.Payload)
      if (i.InvocationType === "Event") return { StatusCode: 202, Payload: new Uint8Array(), $metadata: { httpStatusCode: 202, requestId: id } }
      const meta = { httpStatusCode: 200, requestId: id }
      const log = i.LogType === "Tail"
      switch (f.behavior) {
        case "fail":
          return { StatusCode: 200, FunctionError: "Unhandled", ExecutedVersion: "$LATEST", Payload: bytes(JSON.stringify({ errorMessage: "boom: test", errorType: "ValueError", requestId: id, stackTrace: ['  File "/var/task/index.py", line 3, in handler\n'] })), ...(log ? { LogResult: LOG(id, ["about to fail", "[ERROR] ValueError: boom: test", "Traceback (most recent call last):"]) } : {}), $metadata: meta }
        case "timeout":
          return { StatusCode: 200, FunctionError: "Unhandled", ExecutedVersion: "$LATEST", Payload: bytes(JSON.stringify({ errorType: "Sandbox.Timedout", errorMessage: `RequestId: ${id} Error: Task timed out after 2.00 seconds` })), $metadata: meta }
        case "empty":
          return { StatusCode: 200, ExecutedVersion: "$LATEST", Payload: new Uint8Array(), ...(log ? { LogResult: LOG(id, []) } : {}), $metadata: meta }
        default:
          return { StatusCode: 200, ExecutedVersion: "$LATEST", Payload: bytes(JSON.stringify({ ok: true, echo: JSON.parse(body) })), ...(log ? { LogResult: LOG(id, [`hello ${body}`]) } : {}), $metadata: meta }
      }
    }
  }
  throw new Error("unexpected " + name)
}
