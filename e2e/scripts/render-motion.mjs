// Renders assets/motion/index.html frame by frame (the page exposes seek(t)) and encodes:
//   assets/orca-demo.gif  (README, Pillow via assets/make-gif.py)   assets/orca-demo.webm (Playwright's bundled ffmpeg)
//   node e2e/scripts/render-motion.mjs <frames-dir> [fps]
import { chromium } from "@playwright/test"
import { mkdirSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const dir = path.resolve(process.argv[2] ?? "/tmp/orca-motion")
const fps = Number(process.argv[3] ?? 24)
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await page.goto(pathToFileURL(path.join(root, "assets", "motion", "index.html")).href)
await page.waitForFunction(() => [...document.images].every((i) => i.complete))
const duration = await page.evaluate(() => window.DURATION)
const frames = Math.round(duration * fps)
for (let i = 0; i < frames; i++) {
  await page.evaluate((t) => window.seek(t), i / fps)
  await page.screenshot({ path: path.join(dir, `f${String(i).padStart(4, "0")}.png`) })
}
await browser.close()
console.log(`${frames} frames at ${fps} fps (${duration}s) in ${dir}`)
