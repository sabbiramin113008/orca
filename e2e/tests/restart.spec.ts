import { CreateBucketCommand, ListBucketsCommand } from "@aws-sdk/client-s3"
import { emulatorClients } from "../support/seed"
import { expect, nav, test } from "../support/fixtures"

test("an emulator restart (new keys, new certificate, empty state) is picked up: toast, cleared data, and the console keeps working", async ({ app, stack, id }) => {
  const before = `orca-restart-before-${id}`
  const after = `orca-restart-after-${id}`
  await emulatorClients(stack).s3.send(new CreateBucketCommand({ Bucket: before }))
  const keysBefore = stack.credentials().accessKeyId

  await nav(app, "S3").click()
  await app.getByRole("button", { name: "Refresh buckets" }).click()
  await expect(app.getByRole("link", { name: before })).toBeVisible()
  const generation = async () => app.evaluate(async () => ((await (await fetch("/api/instances")).json()) as { instances: { generation: number }[] }).instances[0]?.generation)
  const gen = await generation()

  await stack.restartEmulator()
  expect(stack.credentials().accessKeyId, "the emulator generated new keys").not.toBe(keysBefore)

  // Orca notices, tells the user, and drops what it cached: no stale bucket
  await expect(app.getByText("restarted. Its resources were cleared.")).toBeVisible({ timeout: 30_000 })
  await expect(app.getByText("No buckets yet")).toBeVisible({ timeout: 20_000 })
  await expect(app.getByRole("link", { name: before })).toHaveCount(0)
  await expect.poll(generation).toBeGreaterThan(gen!)
  await expect(app.getByRole("contentinfo", { name: "Status" })).toContainText("running")

  // the same Orca process works against the new keys and certificate
  await app.getByRole("button", { name: "Create bucket" }).first().click()
  await app.getByRole("dialog").getByRole("textbox").fill(after)
  await app.getByRole("dialog").getByRole("textbox").press("Enter")
  await expect(app.getByRole("link", { name: after })).toBeVisible()
  const names = (await emulatorClients(stack).s3.send(new ListBucketsCommand({}))).Buckets?.map((b) => b.Name)
  expect(names).toContain(after)
  expect(names).not.toContain(before)
})
