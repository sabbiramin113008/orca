// The npm package is built from server/, but LICENSE and README live at the repository root.
// The README uses repo-relative media paths (assets/...), which is what GitHub needs. npm cannot resolve those
// for a private repository, so the packed copy points at the same files in the small public package
// `orca-console-media` instead, via jsDelivr.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs"

const root = (f) => new URL(`../../${f}`, import.meta.url)
const here = (f) => new URL(`../${f}`, import.meta.url)

copyFileSync(root("LICENSE"), here("LICENSE"))

const media = JSON.parse(readFileSync(root("assets/package.json"), "utf8"))
const base = `https://cdn.jsdelivr.net/npm/${media.name}@${media.version}/`
const readme = readFileSync(root("README.md"), "utf8").replace(/(["(])assets\//g, `$1${base}`)
if (/(["(])assets\//.test(readme)) throw new Error("README still has a relative assets/ path")
writeFileSync(here("README.md"), readme)
console.log(`README media -> ${base}`)
