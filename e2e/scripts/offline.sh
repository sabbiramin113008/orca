#!/usr/bin/env bash
# T-481: start the built Orca in a container with NO network interface (docker --network none), and prove it
# still starts, serves the app and the API, and keeps its security headers. Needs Docker and `pnpm -C server build`.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ -f "$ROOT/server/dist/main.js" ] || { echo "build first: pnpm -C server build" >&2; exit 1; }

docker run --rm --network none -v "$ROOT/server:/app:ro" -w /app node:20-slim bash -c '
set -euo pipefail
mkdir -p /tmp/emu
node dist/main.js --no-open --port 9400 --emulator-dir /tmp/emu > /tmp/orca.log 2>&1 &
for _ in $(seq 50); do grep -q "token=" /tmp/orca.log && break; sleep 0.1; done
URL="$(grep -o "http://127.0.0.1:[0-9]*/?token=[^ ]*" /tmp/orca.log | head -1)"
[ -n "$URL" ] || { cat /tmp/orca.log; echo "Orca did not start"; exit 1; }
node --input-type=module -e "
const url = process.argv[1];
const r = await fetch(url, { redirect: \"manual\" });
const cookie = (r.headers.get(\"set-cookie\") ?? \"\").split(\";\")[0];
const page = await fetch(new URL(\"/\", url), { headers: { cookie } });
const html = await page.text();
const csp = page.headers.get(\"content-security-policy\") ?? \"\";
const inst = await fetch(new URL(\"/api/instances\", url), { headers: { cookie } });
const checks = {
  \"launch URL sets the session\": cookie.length > 0,
  \"app page served\": page.status === 200 && html.includes(\"<div id=\\\"root\\\">\"),
  \"strict CSP\": csp.includes(\"default-src \x27self\x27\"),
  \"API answers with no emulator\": inst.status === 200 && Array.isArray((await inst.json()).instances ?? []),
};
for (const [k, v] of Object.entries(checks)) console.log((v ? \"ok   \" : \"FAIL \") + k);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
" "$URL"
echo "offline run OK (no network interface in this container)"
'
