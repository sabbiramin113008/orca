import { expect, nav, test, typeJson } from "../support/fixtures"

test("DynamoDB: create a table, wait for ACTIVE, create, edit, query and delete items, delete the table", async ({ app, id }) => {
  const table = `orca_e2e_${id}`
  await nav(app, "DynamoDB").click()
  await expect(app.getByRole("heading", { name: "DynamoDB tables" })).toBeVisible()

  await app.getByRole("button", { name: "Create table" }).first().click()
  const dlg = app.getByRole("dialog")
  await dlg.getByRole("textbox", { name: "Table name" }).fill(table)
  await dlg.getByRole("textbox", { name: "Partition key name" }).fill("device")
  await dlg.getByRole("checkbox", { name: "Add a sort key" }).check()
  await dlg.getByRole("textbox", { name: "Sort key name" }).fill("ts")
  await dlg.getByLabel("Sort key type").selectOption("N")
  await expect(dlg.getByTestId("cli-preview")).toContainText("--billing-mode PAY_PER_REQUEST")
  await dlg.getByRole("button", { name: "Create table" }).click()

  // the emulator creates tables asynchronously: the list updates itself
  const row = app.getByRole("row", { name: new RegExp(table) })
  await expect(row).toContainText("ACTIVE", { timeout: 40_000 })
  await expect(row).toContainText("device (S)")
  await expect(row).toContainText("ts (N)")
  await app.getByRole("link", { name: table }).click()
  await expect(app.getByText("This table has no items")).toBeVisible()

  const createItem = async (item: unknown) => {
    await app.getByRole("button", { name: "Create item" }).first().click()
    await app.locator(".cm-editor").waitFor()
    await typeJson(app, item)
    await app.getByRole("dialog").getByRole("button", { name: "Create item" }).click()
    await expect(app.getByRole("dialog")).toHaveCount(0)
  }
  await createItem({ device: "d1", ts: 1, kind: "boot", info: { fw: "1.2", ok: true } })
  await createItem({ device: "d1", ts: 5, kind: "ping" })
  await createItem({ device: "d1", ts: 9, kind: "halt" })
  await createItem({ device: "d2", ts: 2, kind: "boot" })
  await expect(app.getByRole("row")).toHaveCount(5) // header + 4

  // edit: change a value; a key change is refused; DynamoDB JSON shows the wire format
  await app.getByRole("row", { name: /ping/ }).click()
  await app.locator(".cm-editor").waitFor()
  await typeJson(app, { device: "d1", ts: 5, kind: "PONG", tags: ["x"] })
  await app.getByRole("dialog").getByRole("button", { name: "Save item" }).click()
  await expect(app.getByText("PONG", { exact: true })).toBeVisible()
  await app.getByRole("row", { name: /PONG/ }).click()
  await app.locator(".cm-editor").waitFor()
  await typeJson(app, { device: "d1", ts: 6, kind: "PONG" })
  await expect(app.getByText(/Key attributes cannot change/)).toBeVisible()
  await expect(app.getByRole("dialog").getByRole("button", { name: "Save item" })).toBeDisabled()
  await typeJson(app, { device: "d1", ts: 5, kind: "PONG", tags: ["x"] })
  await app.getByRole("dialog").getByRole("button", { name: "DynamoDB JSON" }).click()
  await expect(app.locator(".cm-content")).toContainText('"N"')
  await app.keyboard.press("Escape")

  // query: device = d1 AND ts >= 5
  await app.getByRole("button", { name: "Query" }).click()
  await app.getByRole("textbox", { name: "device value" }).fill("d1")
  await app.getByLabel("ts condition").selectOption("ge")
  await app.getByRole("textbox", { name: "ts value" }).fill("5")
  await app.getByRole("button", { name: "Run query" }).click()
  await expect(app.getByRole("row")).toHaveCount(3)
  await expect(app).toHaveURL(/mode=query/)
  await expect(app).toHaveURL(/pk=d1/)
  await app.getByRole("button", { name: "Scan" }).click()

  // delete one item from its editor, then two with the checkboxes
  await app.getByRole("row", { name: /halt/ }).click()
  await app.getByRole("button", { name: "Delete item" }).click()
  await expect(app.getByRole("dialog").getByTestId("cli-preview")).toContainText("delete-item")
  await app.getByRole("dialog").getByRole("button", { name: "Delete item" }).click()
  await expect(app.getByText("halt", { exact: true })).toHaveCount(0)
  await app.getByRole("row", { name: /boot/ }).first().getByRole("checkbox").check()
  await app.getByRole("row", { name: /PONG/ }).getByRole("checkbox").check()
  await app.getByRole("button", { name: /Delete 2 selected/ }).click()
  await app.getByRole("dialog").getByRole("button", { name: "Delete items" }).click()
  await expect(app.getByRole("row")).toHaveCount(2) // header + the one that is left

  // delete the table: its name must be typed
  await app.getByRole("button", { name: "Delete table" }).click()
  const confirm = app.getByRole("dialog").getByRole("button", { name: "Delete table" })
  await expect(confirm).toBeDisabled()
  await app.getByRole("dialog").getByRole("textbox").fill(table)
  await confirm.click()
  await expect(app).toHaveURL(/\/dynamodb(\?|$)/)
  await expect(app.getByRole("link", { name: table })).toHaveCount(0)
})
