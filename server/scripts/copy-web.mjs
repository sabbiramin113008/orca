// Copy the built SPA (../web/dist) into dist/web so it ships inside the npm package.
import { cp, rm, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../../web/dist", import.meta.url));
const dst = fileURLToPath(new URL("../dist/web", import.meta.url));
await access(src).catch(() => {
  console.error("web/dist not found; run `pnpm -C web build` first");
  process.exit(1);
});
await rm(dst, { recursive: true, force: true });
await cp(src, dst, { recursive: true });
