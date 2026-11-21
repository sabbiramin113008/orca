/** Decode the base64 `X-Amz-Log-Result` header (the last 4 KB of the function's log) into text. */
export function decodeLogResult(b64: string | undefined): string {
  if (!b64) return ""
  try {
    const bin = atob(b64)
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch {
    return ""
  }
}

export type LogKind = "start" | "end" | "report" | "error" | "text"
export interface LogLine {
  kind: LogKind
  text: string
}

/** Classify log lines so the START / END / REPORT bookkeeping can be styled apart from the function's own output. */
export function parseLog(text: string): LogLine[] {
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      if (line.startsWith("START RequestId:")) return { kind: "start" as const, text: line }
      if (line.startsWith("END RequestId:")) return { kind: "end" as const, text: line }
      if (line.startsWith("REPORT RequestId:")) return { kind: "report" as const, text: line }
      if (/^\[(ERROR|FATAL)\]/.test(line) || /^(Traceback|Error:|Uncaught)/.test(line)) return { kind: "error" as const, text: line }
      return { kind: "text" as const, text: line }
    })
}

export interface Report {
  durationMs?: number
  billedMs?: number
  memorySizeMb?: number
  maxMemoryMb?: number
}

/** Numbers from the `REPORT` line, if present. */
export function parseReport(log: string): Report {
  const line = log.split("\n").find((l) => l.startsWith("REPORT RequestId:"))
  if (!line) return {}
  const n = (re: RegExp) => {
    const m = re.exec(line)
    return m ? Number(m[1]) : undefined
  }
  const out: Report = {}
  const d = n(/Duration:\s*([\d.]+)\s*ms/)
  const b = n(/Billed Duration:\s*([\d.]+)\s*ms/)
  const s = n(/Memory Size:\s*([\d.]+)\s*MB/)
  const m = n(/Max Memory Used:\s*([\d.]+)\s*MB/)
  if (d !== undefined) out.durationMs = d
  if (b !== undefined) out.billedMs = b
  if (s !== undefined) out.memorySizeMb = s
  if (m !== undefined) out.maxMemoryMb = m
  return out
}

export interface DecodedPayload {
  text: string
  /** The payload parsed as JSON and was pretty-printed. */
  json: boolean
}

/** Function output as shown: JSON pretty-printed, anything else verbatim. */
export function decodePayload(bytes: Uint8Array | undefined): DecodedPayload {
  if (!bytes || bytes.length === 0) return { text: "", json: false }
  const raw = new TextDecoder().decode(bytes)
  try {
    return { text: JSON.stringify(JSON.parse(raw), null, 2), json: true }
  } catch {
    return { text: raw, json: false }
  }
}

/** Why the payload cannot be sent, if it cannot. Lambda takes bytes, but Orca invokes with JSON (§5.5). */
export function payloadProblem(text: string): string | null {
  if (text.trim() === "") return "Enter a JSON payload (use {} for none)."
  try {
    JSON.parse(text)
    return null
  } catch (e) {
    return `Not valid JSON: ${e instanceof Error ? e.message : String(e)}`
  }
}

export interface FunctionErrorInfo {
  errorType?: string
  errorMessage?: string
  stackTrace?: string[]
}

/** The `{errorMessage, errorType, stackTrace}` body Lambda returns when the function fails. */
export function parseFunctionError(payloadText: string): FunctionErrorInfo {
  try {
    const v = JSON.parse(payloadText) as Record<string, unknown>
    const out: FunctionErrorInfo = {}
    if (typeof v["errorType"] === "string") out.errorType = v["errorType"]
    if (typeof v["errorMessage"] === "string") out.errorMessage = v["errorMessage"]
    if (Array.isArray(v["stackTrace"])) out.stackTrace = v["stackTrace"].map(String)
    return out
  } catch {
    return {}
  }
}

export type InvocationType = "RequestResponse" | "Event"

/** A function is ready to invoke only when it is Active (it starts Pending in the emulator). */
export const isActive = (state: string | undefined): boolean => state === undefined || state === "Active"
