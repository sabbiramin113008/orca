import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { DeleteObjectsCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { emulatorClients } from "../support/seed"
import { expect, nav, test, typeJson } from "../support/fixtures"

test("S3: create a bucket, upload a 5 MB file, see it, browse folders, preview, download it byte for byte, multi-delete, delete the bucket", async ({ app, stack, id }) => {
  const bucket = `orca-e2e-${id}`
  const sha = (b: Buffer | Uint8Array) => createHash("sha256").update(b).digest("hex")
  const big = randomBytes(5 * 1024 * 1024)

  await nav(app, "S3").click()
  await expect(app.getByRole("heading", { name: "S3 buckets" })).toBeVisible()

  // create (name rules are checked as you type)
  await app.getByRole("button", { name: "Create bucket" }).first().click()
  const create = app.getByRole("dialog")
  await create.getByRole("textbox").fill("Bad_Name")
  await expect(create.getByRole("button", { name: "Create bucket" })).toBeDisabled()
  await create.getByRole("textbox").fill(bucket)
  await expect(create.getByTestId("cli-preview")).toContainText(`aws s3api create-bucket --bucket ${bucket}`)
  await create.getByRole("textbox").press("Enter")
  await app.getByRole("link", { name: bucket }).click()
  await expect(app.getByText("This bucket is empty")).toBeVisible()

  // upload: a 5 MB binary plus small text, JSON and image files, all through the browser SDK
  await app.getByTestId("page-file-input").setInputFiles([
    { name: "big.bin", mimeType: "application/octet-stream", buffer: big },
    { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello from orca\nsecond line\n") },
    { name: "data.json", mimeType: "application/json", buffer: Buffer.from('{"name":"orca","tags":["a","b"]}') },
  ])
  const upload = app.getByRole("dialog")
  await expect(upload.getByTestId("cli-preview")).toContainText("put-object")
  await upload.getByRole("button", { name: "Upload 3 files" }).click()
  await upload.getByRole("button", { name: "Done" }).click({ timeout: 60_000 })
  await expect(app.getByRole("row", { name: /big\.bin/ })).toContainText("5 MB")

  // folders: objects under a prefix written directly to the emulator
  const { s3 } = emulatorClients(stack)
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "docs/guide/inner.txt", Body: "nested" }))
  await app.getByRole("button", { name: "Refresh objects" }).click()
  await app.getByText("docs/", { exact: true }).click()
  await app.getByText("guide/", { exact: true }).click()
  await expect(app.getByText("inner.txt", { exact: true })).toBeVisible()
  await expect(app).toHaveURL(/prefix=docs(%2F|\/)guide(%2F|\/)/)
  await app.getByRole("navigation", { name: "Folder path" }).getByRole("button", { name: bucket }).click()

  // previews
  await app.getByText("note.txt", { exact: true }).click()
  await expect(app.getByLabel("Text preview")).toContainText("hello from orca")
  await app.keyboard.press("Escape")
  await app.getByText("data.json", { exact: true }).click()
  await expect(app.locator(".cm-content")).toContainText('"name": "orca"') // pretty-printed in the real editor
  await app.keyboard.press("Escape")

  // download the 5 MB file and compare bytes
  await app.getByText("big.bin", { exact: true }).click()
  await expect(app.getByText(/Too large to preview|No preview for this file type/)).toBeVisible()
  const [download] = await Promise.all([app.waitForEvent("download"), app.getByRole("dialog").getByRole("button", { name: "Download" }).click()])
  expect(sha(readFileSync(await download.path()))).toBe(sha(big))
  await app.keyboard.press("Escape")

  // multi-delete
  await app.getByRole("row", { name: /note\.txt/ }).getByRole("checkbox").check()
  await app.getByRole("row", { name: /data\.json/ }).getByRole("checkbox").check()
  await app.getByRole("button", { name: "Delete 2 selected" }).click()
  await expect(app.getByRole("dialog").getByTestId("cli-preview")).toContainText("delete-objects")
  await app.getByRole("dialog").getByRole("button", { name: "Delete objects" }).click()
  await expect(app.getByText("note.txt", { exact: true })).toHaveCount(0)

  // a bucket with objects cannot be deleted; once emptied it needs its name typed
  await nav(app, "S3").click()
  await app.getByRole("button", { name: `Delete bucket ${bucket}` }).click()
  await expect(app.getByRole("dialog")).toContainText(/contains \d+ objects?/)
  await expect(app.getByRole("dialog").getByRole("button", { name: "Delete bucket" })).toHaveCount(0)
  await app.getByRole("dialog").getByRole("button", { name: "Close" }).last().click()
  await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key: "big.bin" }, { Key: "docs/guide/inner.txt" }] } }))
  await app.getByRole("button", { name: `Delete bucket ${bucket}` }).click()
  const confirm = app.getByRole("dialog").getByRole("button", { name: "Delete bucket" })
  await expect(confirm).toBeDisabled()
  await app.getByRole("dialog").getByRole("textbox").fill(bucket)
  await confirm.click()
  await expect(app.getByRole("link", { name: bucket })).toHaveCount(0)
})

test("S3: an AWS error is shown verbatim", async ({ app }) => {
  await app.goto(app.url().replace(/\/s3.*$/, `/s3/does-not-exist-${Date.now()}?${new URL(app.url()).searchParams}`))
  await expect(app.getByRole("alert").first()).toContainText("NoSuchBucket")
})

// keep the editor helper referenced so the import is used by every spec that needs it
void typeJson
