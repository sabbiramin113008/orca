// The npm package is built from server/, but LICENSE and README live at the repository root.
import { copyFileSync } from "node:fs"
for (const f of ["LICENSE", "README.md"]) copyFileSync(new URL(`../../${f}`, import.meta.url), new URL(`../${f}`, import.meta.url))
