import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderPage } from "@/test/render"
import { addFn, calls, lam, reset } from "./fake-lambda"
import { FunctionPage } from "./FunctionPage"
import { FunctionsPage } from "./FunctionsPage"

vi.mock("@/lib/aws", async (orig) => {
  const { send } = await import("./fake-lambda")
  return { ...(await orig<typeof import("@/lib/aws")>()), getClients: () => ({ lambda: { send } }) }
})
vi.mock("@/components/JsonEditor", () => ({
  JsonEditor: ({ value, onChange, ariaLabel }: { value: string; onChange?: (v: string) => void; ariaLabel: string }) => <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange?.(e.target.value)} />,
}))

const list = (o = {}) => renderPage(<FunctionsPage />, { path: "/lambda", extraRoutes: [{ path: "/lambda/$name", element: <div /> }], ...o })
const fnPage = (name = "orca-py", o: { readOnly?: boolean } = {}) => renderPage(<FunctionPage name={name} />, { path: "/lambda", readOnly: o.readOnly ?? false, extraRoutes: [{ path: "/lambda/$name", element: <div /> }, { path: "/logs/$group", element: <div /> }] })
const invokeBtn = () => screen.getByRole("button", { name: /^Invoke/ })
const setPayload = (v: string) => fireEvent.change(screen.getByRole("textbox", { name: "Invoke payload" }), { target: { value: v } })

beforeEach(() => {
  reset()
  addFn("orca-py", { env: { STAGE: "dev", LEVEL: "debug" }, tags: { team: "core" } })
  addFn("orca-fail", { behavior: "fail" })
})

describe("functions list", () => {
  it("shows runtime, state, memory and links to each function; no create or delete", async () => {
    list()
    expect(await screen.findByRole("link", { name: "orca-py" })).toHaveAttribute("href", expect.stringContaining("/lambda/orca-py"))
    const row = screen.getByRole("row", { name: /orca-py/ })
    expect(row).toHaveTextContent("python3.12")
    expect(row).toHaveTextContent("Active")
    expect(row).toHaveTextContent("128 MB")
    expect(row).toHaveTextContent("3 s")
    expect(screen.queryByRole("button", { name: /create|delete|deploy/i })).not.toBeInTheDocument()
  })

  it("follows ListFunctions pagination", async () => {
    lam.listPage = 1
    list()
    expect(await screen.findByRole("link", { name: "orca-fail" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "orca-py" })).toBeInTheDocument()
    expect(calls("ListFunctionsCommand").map((c) => c.input.Marker)).toEqual([undefined, "1"])
  })

  it("the list asks each function for its state, because the emulator's ListFunctions leaves it out", async () => {
    list()
    await screen.findByRole("link", { name: "orca-py" })
    expect(screen.getByRole("row", { name: /orca-py/ })).toHaveTextContent("Active")
    await waitFor(() => expect(calls("GetFunctionConfigurationCommand").map((c) => c.input.FunctionName).sort()).toEqual(["orca-fail", "orca-py"]))
  })

  it("when the list does include State it is used as is (no extra calls)", async () => {
    lam.listIncludesState = true
    list()
    await screen.findByRole("link", { name: "orca-py" })
    expect(calls("GetFunctionConfigurationCommand")).toHaveLength(0)
    expect(screen.getByRole("row", { name: /orca-py/ })).toHaveTextContent("Active")
  })

  it("a function that is still Pending says so", async () => {
    addFn("fresh", { state: "Pending" })
    list()
    expect(await screen.findByRole("row", { name: /fresh/ })).toHaveTextContent("Pending")
  })

  it("empty state explains that Orca does not deploy, and shows the CLI command", async () => {
    lam.fns.clear()
    list()
    expect(await screen.findByText("No functions yet")).toBeInTheDocument()
    expect(screen.getByText(/does not create or update functions/)).toBeInTheDocument()
    expect(screen.getByText(/aws lambda create-function --function-name FUNCTION_NAME --runtime python3\.12/)).toBeInTheDocument()
  })

  it("error shown verbatim, retry works", async () => {
    lam.failList = true
    list()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("ServiceException")
    expect(alert).toHaveTextContent("The service encountered an internal error")
    lam.failList = false
    await userEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(await screen.findByRole("link", { name: "orca-py" })).toBeInTheDocument()
  })
})

describe("function configuration", () => {
  it("shows configuration, environment variables and tags", async () => {
    fnPage()
    const config = await screen.findByRole("region", { name: "Configuration" })
    expect(config).toHaveTextContent("arn:aws:lambda:us-east-1:000000000000:function:orca-py")
    expect(config).toHaveTextContent("python3.12")
    expect(config).toHaveTextContent("index.handler")
    expect(config).toHaveTextContent("128 MB")
    expect(config).toHaveTextContent("x86_64")
    expect(config).toHaveTextContent("244 B")
    const env = screen.getByRole("region", { name: "Environment variables" })
    expect(env).toHaveTextContent("STAGE")
    expect(env).toHaveTextContent("debug")
    expect(screen.getByRole("region", { name: "Tags" })).toHaveTextContent("team=core")
  })

  it("links to the function's CloudWatch log group", async () => {
    fnPage()
    const link = await screen.findByRole("link", { name: "View logs" })
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain("/logs//aws/lambda/orca-py")
  })

  it("a missing function shows the AWS error verbatim", async () => {
    fnPage("ghost")
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("ResourceNotFoundException")
    expect(alert).toHaveTextContent("Function not found: arn:aws:lambda:us-east-1:000000000000:function:ghost")
  })

  it("a Pending function shows its state reason and cannot be invoked yet", async () => {
    addFn("fresh", { state: "Pending" })
    fnPage("fresh")
    const config = await screen.findByRole("region", { name: "Configuration" })
    expect(config).toHaveTextContent("The function is being created.")
    expect(screen.getByRole("status")).toHaveTextContent("It can be invoked once it is Active")
    expect(invokeBtn()).toBeDisabled()
  })
})

describe("invoke", () => {
  it("invokes synchronously with a log tail and shows the response and log", async () => {
    fnPage()
    await screen.findByRole("region", { name: "Invoke" })
    setPayload('{"name":"orca","n":1}')
    expect(screen.getByTestId("cli-preview")).toHaveTextContent("aws lambda invoke --function-name orca-py --log-type Tail --cli-binary-format raw-in-base64-out --payload")
    expect(screen.getByTestId("cli-preview").textContent).toMatch(/response\.json$/)
    await userEvent.click(invokeBtn())
    await waitFor(() => expect(calls("InvokeCommand")).toHaveLength(1))
    const input = calls("InvokeCommand")[0]!.input
    expect(input).toMatchObject({ FunctionName: "orca-py", InvocationType: "RequestResponse", LogType: "Tail" })
    expect(new TextDecoder().decode(input.Payload)).toBe('{"name":"orca","n":1}')

    const result = await screen.findByRole("region", { name: "Invocation result" })
    expect(result).toHaveTextContent("HTTP 200")
    expect(result).toHaveTextContent("3.3 ms in the function")
    expect(result).toHaveTextContent("request req-1234")
    expect(within(result).getByLabelText("Response payload").textContent).toBe('{\n  "ok": true,\n  "echo": {\n    "name": "orca",\n    "n": 1\n  }\n}')
    const log = within(result).getByLabelText("Log tail")
    expect(Array.from(log.querySelectorAll("[data-kind]")).map((e) => e.getAttribute("data-kind"))).toEqual(["start", "text", "end", "report"])
    expect(log).toHaveTextContent('hello {"name":"orca","n":1}')
    expect(result).toHaveTextContent("billed 4 ms · 1 of 128 MB")
    expect(screen.queryByTestId("function-error")).not.toBeInTheDocument()
  })

  it("the default payload is an empty object", async () => {
    fnPage()
    await userEvent.click(await screen.findByRole("button", { name: /^Invoke/ }))
    await waitFor(() => expect(calls("InvokeCommand")).toHaveLength(1))
    expect(new TextDecoder().decode(calls("InvokeCommand")[0]!.input.Payload)).toBe("{}")
  })

  it("invalid JSON disables Invoke and says why", async () => {
    fnPage()
    await screen.findByRole("region", { name: "Invoke" })
    setPayload("{ nope")
    expect(await screen.findByText(/^Not valid JSON/)).toBeInTheDocument()
    expect(invokeBtn()).toBeDisabled()
    setPayload("")
    expect(invokeBtn()).toBeDisabled()
    setPayload("[1,2]")
    expect(invokeBtn()).toBeEnabled()
  })

  it("a function that fails answers HTTP 200 but is shown as a function error, with its stack trace and error log", async () => {
    fnPage("orca-fail")
    await userEvent.click(await screen.findByRole("button", { name: /^Invoke/ }))
    const err = await screen.findByTestId("function-error")
    expect(err).toHaveTextContent("Function error")
    expect(err).toHaveTextContent("Unhandled")
    expect(err).toHaveTextContent("ValueError")
    expect(err).toHaveTextContent("boom: test")
    expect(within(err).getByLabelText("Stack trace")).toHaveTextContent('File "/var/task/index.py", line 3')
    const result = screen.getByRole("region", { name: "Invocation result" })
    expect(result).toHaveTextContent("HTTP 200")
    expect(within(result).getByText("Error payload")).toBeInTheDocument()
    expect(result.querySelector('[data-kind="error"]')).toHaveTextContent("[ERROR] ValueError: boom: test")
  })

  it("a timeout is reported the same way", async () => {
    addFn("slow", { behavior: "timeout" })
    fnPage("slow")
    await userEvent.click(await screen.findByRole("button", { name: /^Invoke/ }))
    const err = await screen.findByTestId("function-error")
    expect(err).toHaveTextContent("Sandbox.Timedout")
    expect(err).toHaveTextContent("Task timed out after 2.00 seconds")
    expect(screen.getByText("No log output was returned.")).toBeInTheDocument()
  })

  it("asynchronous invocation sends Event, no log request, and explains there is no response", async () => {
    fnPage()
    await userEvent.click(await screen.findByRole("radio", { name: "Asynchronous (Event)" }))
    expect(screen.getByTestId("cli-preview")).toHaveTextContent("--invocation-type Event")
    expect(screen.getByTestId("cli-preview")).not.toHaveTextContent("--log-type")
    await userEvent.click(invokeBtn())
    await waitFor(() => expect(calls("InvokeCommand")).toHaveLength(1))
    expect(calls("InvokeCommand")[0]!.input).toMatchObject({ InvocationType: "Event" })
    expect(calls("InvokeCommand")[0]!.input).not.toHaveProperty("LogType")
    const result = await screen.findByRole("region", { name: "Invocation result" })
    expect(result).toHaveTextContent("HTTP 202")
    expect(result).toHaveTextContent("Accepted for asynchronous execution")
  })

  it("a function that returns nothing says so", async () => {
    addFn("quiet", { behavior: "empty" })
    fnPage("quiet")
    await userEvent.click(await screen.findByRole("button", { name: /^Invoke/ }))
    expect(await screen.findByText("The function returned nothing.")).toBeInTheDocument()
  })

  it("an AWS error from Invoke is shown verbatim", async () => {
    fnPage()
    await screen.findByRole("region", { name: "Invoke" })
    lam.fns.delete("orca-py") // the function vanishes under us
    await userEvent.click(invokeBtn())
    const alerts = await screen.findAllByRole("alert")
    expect(alerts.some((a) => a.textContent?.includes("ResourceNotFoundException"))).toBe(true)
  })
})

describe("read-only mode", () => {
  it("shows the configuration but offers no way to invoke", async () => {
    fnPage("orca-py", { readOnly: true })
    expect(await screen.findByRole("region", { name: "Configuration" })).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Invoke" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Invoke/ })).not.toBeInTheDocument()
    expect(screen.getByRole("note")).toHaveTextContent("cannot be invoked here")
  })
})
