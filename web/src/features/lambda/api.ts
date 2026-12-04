import { GetFunctionCommand, GetFunctionConfigurationCommand, InvokeCommand, ListFunctionsCommand, type FunctionConfiguration } from "@aws-sdk/client-lambda"
import { useMutation, useQuery } from "@tanstack/react-query"
import { decodeLogResult, decodePayload, isActive, type DecodedPayload, type InvocationType } from "@/features/lambda/util"
import { mapLimit } from "@/lib/concurrency"
import { awsKey, useAws } from "@/lib/queries"

const POLL_MS = 2000

/** All functions. Polls while any function is not Active yet (the emulator creates them asynchronously). */
export function useFunctions() {
  const { port, region, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, region, "lambda", "functions"),
    queryFn: async ({ signal }): Promise<FunctionConfiguration[]> => {
      const all: FunctionConfiguration[] = []
      let marker: string | undefined
      do {
        const out = await clients.lambda.send(new ListFunctionsCommand({ Marker: marker, MaxItems: 50 }), { abortSignal: signal })
        all.push(...(out.Functions ?? []))
        marker = out.NextMarker
      } while (marker)
      // The emulator's ListFunctions leaves out `State`, so ask each function for it. Otherwise a function that
      // is still Pending would look ready, and the list could never notice when it becomes Active.
      return mapLimit(all, 6, async (f) => {
        if (f.State !== undefined || !f.FunctionName) return f
        try {
          const c = await clients.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: f.FunctionName }), { abortSignal: signal })
          return { ...f, ...(c.State ? { State: c.State } : {}), ...(c.StateReason ? { StateReason: c.StateReason } : {}), ...(c.LastUpdateStatus ? { LastUpdateStatus: c.LastUpdateStatus } : {}) }
        } catch {
          return f // keep the listed function; its state stays unknown
        }
      })
    },
    refetchInterval: (q) => (q.state.data?.some((f) => !isActive(f.State)) ? POLL_MS : false),
  })
}

export function useFunction(name: string) {
  const { port, region, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, region, "lambda", "function", name),
    queryFn: async ({ signal }) => {
      const out = await clients.lambda.send(new GetFunctionCommand({ FunctionName: name }), { abortSignal: signal })
      return { config: out.Configuration!, tags: out.Tags ?? {} }
    },
    refetchInterval: (q) => (isActive(q.state.data?.config.State) ? false : POLL_MS),
  })
}

export interface InvokeResult {
  type: InvocationType
  /** HTTP status of the Invoke call. A function that fails still answers 200; see `functionError`. */
  status: number
  /** Set when the function itself failed (`Unhandled` or `Handled`), even though the call succeeded. */
  functionError: string | undefined
  executedVersion: string | undefined
  requestId: string | undefined
  payload: DecodedPayload
  /** Last 4 KB of the function's log (synchronous invocations only). */
  log: string
  /** Wall-clock time of the call as seen from the browser. */
  elapsedMs: number
  at: Date
}

/** Invoke runs the function's code, so it is a deliberate action (never a background query) and is blocked in read-only mode. */
export function useInvoke(name: string) {
  const { clients } = useAws()
  return useMutation({
    mutationFn: async ({ payload, type }: { payload: string; type: InvocationType }): Promise<InvokeResult> => {
      const started = performance.now()
      const out = await clients.lambda.send(
        new InvokeCommand({
          FunctionName: name,
          InvocationType: type,
          Payload: new TextEncoder().encode(payload),
          ...(type === "RequestResponse" ? { LogType: "Tail" as const } : {}),
        }),
      )
      return {
        type,
        status: out.StatusCode ?? 0,
        functionError: out.FunctionError,
        executedVersion: out.ExecutedVersion,
        requestId: out.$metadata.requestId,
        payload: decodePayload(out.Payload),
        log: decodeLogResult(out.LogResult),
        elapsedMs: Math.round(performance.now() - started),
        at: new Date(),
      }
    },
  })
}
