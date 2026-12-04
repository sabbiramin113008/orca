import { expect, nav, test } from "../support/fixtures"

test("Region: queues and tables belong to a region, the selector switches between them, and the URL remembers it", async ({ app, id }) => {
  const queue = `orca-e2e-region-${id}`
  const trigger = () => app.getByRole("button", { name: /^Region .*change region/ })
  const pick = async (region: string) => {
    await trigger().click()
    await app.getByRole("menuitem", { name: new RegExp(region) }).click()
  }

  await nav(app, "SQS").click()
  await expect(trigger()).toContainText("us-east-1")

  // create a queue in eu-west-1: the CLI preview names the region, and us-east-1 does not list it
  await pick("eu-west-1")
  await expect(app).toHaveURL(/region=eu-west-1/)
  await app.getByRole("button", { name: "Create queue" }).first().click()
  const dlg = app.getByRole("dialog")
  await dlg.getByRole("textbox", { name: "Queue name" }).fill(queue)
  await expect(dlg.getByTestId("cli-preview")).toContainText("--region eu-west-1")
  await dlg.getByRole("button", { name: "Create queue" }).click()
  await expect(app.getByRole("link", { name: queue, exact: true })).toBeVisible()
  await expect(app.getByText(/eu-west-1 · counts/)).toBeVisible()

  // the region survives a move to another service, and the queue is not in the default region
  await nav(app, "DynamoDB").click()
  await expect(trigger()).toContainText("eu-west-1")
  await nav(app, "SQS").click()
  await expect(app.getByRole("link", { name: queue, exact: true })).toBeVisible()
  await pick("us-east-1")
  await expect(app).not.toHaveURL(/region=/)
  await expect(app.getByRole("link", { name: queue, exact: true })).toHaveCount(0)
})
