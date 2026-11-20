export type ErrorSource = "aws" | "orca" | "network"

export interface AwsErrorInfo {
  /** AWS error code, verbatim (e.g. `NoSuchBucket`). For Orca-originated errors, Orca's code. */
  code: string
  /** Message verbatim from the emulator (§ gotcha 7: never rewrite AWS errors). */
  message: string
  status?: number
  requestId?: string
  source: ErrorSource
}

/** Messages for errors produced by Orca's own proxy (see `x-orca-error` in server/src/proxy.ts). */
const ORCA_MESSAGES: Record<string, string> = {
  bad_instance: "No valid emulator instance is selected.",
  unknown_instance: "That emulator instance is not known to Orca (it may have been stopped).",
  instance_not_running: "The emulator is not running right now. It may be restarting.",
  bad_credential_scope: "The request was not signed correctly by the console.",
  upstream_error: "Orca could not reach the emulator.",
  too_large: "The request body is too large for Orca to forward.",
  missing_payload_hash: "The request is missing its payload hash.",
  unsupported_chunked_signing: "This upload mode is not supported by Orca.",
  not_found: "Orca does not proxy that path.",
}

interface SdkLikeError {
  name?: unknown
  message?: unknown
  $metadata?: { httpStatusCode?: number; requestId?: string }
  $response?: { headers?: Record<string, string> }
  Code?: unknown
  code?: unknown
}

/** Turn anything thrown by an SDK call or `fetch` into something the UI can show. */
export function parseAwsError(e: unknown): AwsErrorInfo {
  if (e instanceof TypeError) {
    return { code: "NetworkError", message: "Cannot reach Orca. Is it still running?", source: "network" }
  }
  const err = (typeof e === "object" && e !== null ? e : {}) as SdkLikeError
  const orca = err.$response?.headers?.["x-orca-error"]
  const awsName = typeof err.name === "string" && err.name !== "Error" ? err.name : undefined
  const awsMessage = typeof err.message === "string" && err.message !== "" ? err.message : undefined
  const status = err.$metadata?.httpStatusCode
  const requestId = err.$metadata?.requestId

  const base = { ...(status !== undefined ? { status } : {}), ...(requestId ? { requestId } : {}) }

  if (orca) {
    // Read-only denials are AWS-shaped: keep their code and message as sent.
    if (orca === "read-only") {
      return { code: awsName ?? "AccessDenied", message: awsMessage ?? "Blocked by read-only mode.", source: "orca", ...base }
    }
    return { code: orca, message: ORCA_MESSAGES[orca] ?? awsMessage ?? "Orca could not complete the request.", source: "orca", ...base }
  }
  return {
    code: awsName ?? (typeof err.Code === "string" ? err.Code : undefined) ?? (typeof err.code === "string" ? err.code : undefined) ?? "UnknownError",
    message: awsMessage ?? "The emulator returned an error with no message.",
    source: "aws",
    ...base,
  }
}
