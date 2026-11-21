import { CreateFunctionCommand } from "@aws-sdk/client-lambda"
import { emulatorClients } from "../support/seed"
import { expect, nav, test, typeJson } from "../support/fixtures"
import { zip } from "../support/zip"

const OK = 'import json\ndef handler(event, context):\n    print("hello from python", json.dumps(event))\n    return {"ok": True, "echo": event}\n'
const FAIL = 'def handler(event, context):\n    print("about to fail")\n    raise ValueError("boom: " + str(event.get("why", "no reason")))\n'

test("Lambda: functions reach Active, invoke runs real code with a log tail, failures show as function errors, async returns 202, logs are one click away", async ({ app, stack, id }) => {
  const ok = `orca-e2e-ok-${id}`
  const bad = `orca-e2e-fail-${id}`
  const { lambda } = emulatorClients(stack)
  const create = (name: string, code: string) =>
    lambda.send(new CreateFunctionCommand({ FunctionName: name, Runtime: "python3.12", Role: "arn:aws:iam::000000000000:role/r", Handler: "index.handler", Environment: { Variables: { STAGE: "e2e" } }, Code: { ZipFile: zip({ "index.py": code }) } }))
  await create(ok, OK)
  await create(bad, FAIL)

  await nav(app, "Lambda").click()
  await expect(app.getByRole("heading", { name: "Lambda functions" })).toBeVisible()
  // a freshly created function is Pending; the list polls until it is Active
  for (const name of [ok, bad]) await expect(app.getByRole("row", { name: new RegExp(name) })).toContainText("Active", { timeout: 40_000 })
  await expect(app.getByRole("button", { name: /create|delete|deploy/i })).toHaveCount(0)

  // configuration
  await app.getByRole("link", { name: ok }).click()
  const config = app.getByRole("region", { name: "Configuration" })
  await expect(config).toContainText("python3.12")
  await expect(config).toContainText("index.handler")
  await expect(app.getByRole("region", { name: "Environment variables" })).toContainText("STAGE")

  // invoke: the real function runs
  await app.locator(".cm-editor").waitFor()
  await typeJson(app, { name: "orca", n: 1 })
  await expect(app.getByTestId("cli-preview")).toContainText("--cli-binary-format raw-in-base64-out")
  await app.getByRole("button", { name: /^Invoke/ }).click()
  const result = app.getByRole("region", { name: "Invocation result" })
  await expect(result).toContainText("HTTP 200")
  await expect(result.getByLabel("Response payload")).toContainText('"ok": true')
  await expect(result.getByLabel("Response payload")).toContainText('"name": "orca"')
  await expect(result.getByLabel("Log tail")).toContainText("hello from python")
  await expect(result.getByLabel("Log tail")).toContainText("REPORT RequestId")

  // asynchronous invocation
  await app.getByRole("radio", { name: "Asynchronous (Event)" }).check()
  await app.getByRole("button", { name: /^Invoke/ }).click()
  await expect(result).toContainText("HTTP 202")
  await expect(result).toContainText("Accepted for asynchronous execution")

  // the invocation wrote to CloudWatch Logs: one click from the function page
  await app.getByRole("link", { name: "View logs" }).click()
  await expect(app.getByText(/hello from python/).first()).toBeVisible({ timeout: 20_000 })

  // a function that raises answers HTTP 200 but is reported as a function error
  await nav(app, "Lambda").click()
  await app.getByRole("link", { name: bad }).click()
  await app.locator(".cm-editor").waitFor()
  await typeJson(app, { why: "e2e" })
  await app.getByRole("button", { name: /^Invoke/ }).click()
  const failure = app.getByTestId("function-error")
  await expect(failure).toContainText("Unhandled")
  await expect(failure).toContainText("ValueError")
  await expect(failure).toContainText("boom: e2e")
  await expect(failure).toContainText("/var/task/index.py")
  await expect(app.getByRole("region", { name: "Invocation result" })).toContainText("HTTP 200")
  await expect(app.locator('[data-kind="error"]').first()).toBeVisible()
})
