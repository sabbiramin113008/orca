import { expect, nav, test } from "../support/fixtures"

test("SQS: create queues, send, receive (and see its side effects), delete after viewing, purge, delete", async ({ app, id }) => {
  const queue = `orca-e2e-${id}`
  const fifo = `orca-e2e-fifo-${id}`
  await nav(app, "SQS").click()
  await expect(app.getByRole("heading", { name: "SQS queues" })).toBeVisible()

  // standard and FIFO queues
  await app.getByRole("button", { name: "Create queue" }).first().click()
  let dlg = app.getByRole("dialog")
  await dlg.getByRole("textbox", { name: "Queue name" }).fill(queue)
  await expect(dlg.getByTestId("cli-preview")).toContainText(`create-queue --queue-name ${queue}`)
  await dlg.getByRole("button", { name: "Create queue" }).click()
  await expect(app.getByRole("link", { name: queue, exact: true })).toBeVisible()
  await app.getByRole("button", { name: "Create queue" }).first().click()
  dlg = app.getByRole("dialog")
  await dlg.getByRole("radio", { name: "FIFO" }).check()
  await dlg.getByRole("textbox", { name: "Queue name" }).fill(fifo)
  await dlg.getByRole("checkbox", { name: "Content-based deduplication" }).check()
  await dlg.getByRole("button", { name: "Create queue" }).click()
  await expect(app.getByRole("link", { name: `${fifo}.fifo` })).toBeVisible()

  // send two messages
  await app.getByRole("link", { name: queue, exact: true }).click()
  await expect(app.getByRole("region", { name: "Queue attributes" })).toContainText("QueueArn")
  const send = async (body: string, attr?: [string, string]) => {
    await app.getByRole("button", { name: "Send message" }).first().click()
    const d = app.getByRole("dialog")
    await d.getByRole("textbox", { name: "Message body" }).fill(body)
    if (attr) {
      await d.getByRole("button", { name: "Add attribute" }).click()
      await d.getByRole("textbox", { name: "Attribute name" }).fill(attr[0])
      await d.getByRole("textbox", { name: "Attribute value" }).fill(attr[1])
    }
    await d.getByRole("button", { name: "Send message" }).click()
    await expect(d).toHaveCount(0)
  }
  await send('{"task":"resize","id":7}', ["trace", "abc"])
  await send("plain text message")
  const attrValue = (name: string) => app.locator("section[aria-label='Queue attributes']").locator("dt", { hasText: new RegExp(`^${name}$`) }).locator("xpath=following-sibling::dd[1]")
  await app.getByRole("button", { name: "Refresh attributes" }).click()
  await expect(attrValue("ApproximateNumberOfMessages")).toHaveText("2")

  // receiving is not read-only: the messages go in flight, and come back after the visibility timeout
  await expect(app.getByRole("checkbox", { name: "Delete after viewing" })).not.toBeChecked()
  await expect(app.getByRole("note")).toContainText("not read-only")
  await app.getByRole("textbox", { name: "Visibility timeout in seconds" }).fill("3")
  await app.getByRole("button", { name: "Receive messages" }).click()
  await expect(app.getByRole("table", { name: "Received messages" }).getByRole("row")).toHaveCount(3)
  await expect(attrValue("ApproximateNumberOfMessagesNotVisible")).toHaveText("2")
  await app.getByRole("button", { name: "Receive messages" }).click()
  await expect(app.getByText("No messages available")).toBeVisible()
  await app.waitForTimeout(3500) // the 3 s visibility timeout passes
  await app.getByRole("textbox", { name: "Visibility timeout in seconds" }).fill("60")
  await app.getByRole("button", { name: "Receive messages" }).click()
  await expect(app.getByRole("table", { name: "Received messages" })).toContainText("2×") // received a second time

  // message details, then delete one by its receipt handle
  await app.getByText(/"task":"resize"/).click()
  const msg = app.getByRole("dialog")
  await expect(msg.getByLabel("Message body")).toContainText('"task": "resize"')
  await expect(msg.getByRole("region", { name: "Message attributes" })).toContainText("trace")
  await msg.getByRole("button", { name: "Delete message" }).click()
  await expect(app.getByText(/"task":"resize"/)).toHaveCount(0)

  // delete after viewing
  await app.getByRole("textbox", { name: "Visibility timeout in seconds" }).fill("30")
  await app.getByRole("checkbox", { name: "Delete after viewing" }).check()
  await send("to be viewed and deleted")
  await app.getByRole("button", { name: "Receive messages" }).click()
  await expect(app.getByText(/received and deleted/)).toBeVisible()

  // purge, then delete both queues
  await send("will be purged")
  await app.getByRole("button", { name: "Purge" }).click()
  await expect(app.getByRole("dialog").getByTestId("cli-preview")).toContainText("purge-queue")
  await app.getByRole("dialog").getByRole("button", { name: "Purge queue" }).click()
  await expect(app.getByRole("dialog")).toHaveCount(0)
  await app.getByRole("button", { name: "Delete queue" }).click()
  await app.getByRole("dialog").getByRole("button", { name: "Delete queue" }).click()
  await expect(app).toHaveURL(/\/sqs(\?|$)/)
  await app.getByRole("button", { name: `Delete queue ${fifo}.fifo` }).click()
  await app.getByRole("dialog").getByRole("button", { name: "Delete queue" }).click()
  await expect(app.getByRole("link", { name: fifo })).toHaveCount(0)
})
