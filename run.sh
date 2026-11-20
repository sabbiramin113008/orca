#!/usr/bin/env bash
# Build and start Orca locally.
#
#   ./run.sh                  build, start AWS Emulator in Docker, start Orca, open the browser
#   ./run.sh --no-emulator    start Orca only (use an emulator you already run)
#   ./run.sh --no-open        do not open the browser; just print the launch URL
#   ./run.sh --port 9400      any other flag is passed to Orca (--port, --emulator-dir, --read-only, --no-open)
#
# Ctrl+C stops Orca and the emulator it started. If Docker is missing or not running, Orca still starts.
# Orca watches ~/.aws/emulator by default (override with ORCA_EMULATOR_DIR or --emulator-dir).
set -euo pipefail

# Everything lives in main() so bash parses the whole script before running any of it. Editing a script
# that is already running is then harmless.
main() {

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

WITH_EMULATOR=1
ARGS=()
for a in "$@"; do
  case "$a" in
    --emulator) WITH_EMULATOR=1 ;;   # the default; kept for older habits
    --no-emulator) WITH_EMULATOR=0 ;;
    -h|--help) sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) ARGS+=("$a") ;;
  esac
done

say() { printf '\033[1m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# --- prerequisites -----------------------------------------------------------------------------
command -v node >/dev/null || die "Node.js 20 or newer is required (https://nodejs.org)."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node.js 20 or newer is required (found $(node -v))."
command -v pnpm >/dev/null || die "pnpm is required (https://pnpm.io/installation, or: corepack enable)."

# --- build -------------------------------------------------------------------------------------
for dir in web server; do
  if [ ! -d "$dir/node_modules" ]; then
    say "Installing $dir dependencies"
    pnpm -C "$dir" install --frozen-lockfile
  fi
done
say "Building (web app, then server)"
pnpm -C server build >/dev/null

# --- emulator in Docker (default; skip with --no-emulator) -----------------------------------------------------------------
EMULATOR_DIR="${ORCA_EMULATOR_DIR:-$HOME/.aws/emulator}"
EMU_NAME="orca-dev-emulator"
EMU_PORT="${EMULATOR_PORT:-9297}"

stop_emulator() {
  if [ "$WITH_EMULATOR" = 1 ]; then
    say "Stopping the emulator"
    docker stop "$EMU_NAME" >/dev/null 2>&1 || true
  fi
}

if [ "$WITH_EMULATOR" = 1 ] && ! command -v docker >/dev/null; then
  say "Docker is not installed, so no emulator will be started. Orca will wait for one (see --no-emulator)."
  WITH_EMULATOR=0
fi
if [ "$WITH_EMULATOR" = 1 ] && ! docker info >/dev/null 2>&1; then
  say "Docker is installed but not running, so no emulator will be started. Start Docker Desktop and re-run to include it."
  WITH_EMULATOR=0
fi

if [ "$WITH_EMULATOR" = 1 ]; then
  if ! docker image inspect aws-emulator >/dev/null 2>&1; then
    case "$(uname -m)" in
      arm64|aarch64) RPM="aws-emulator-aarch64.rpm" ;;
      *) RPM="aws-emulator-x86_64.rpm" ;;
    esac
    say "Building the aws-emulator image ($RPM), one time"
    CTX="$(mktemp -d)"
    cat > "$CTX/Dockerfile" <<EOF
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal
ADD https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/$RPM /tmp/aws-emulator.rpm
RUN rpm -i /tmp/aws-emulator.rpm && rm /tmp/aws-emulator.rpm \\
    && mkdir -p /home/emulator && chown 1000 /home/emulator
USER 1000
ENV HOME=/home/emulator
EXPOSE 9297
ENTRYPOINT ["aws-emulator", "-b", "0.0.0.0"]
EOF
    docker build -q -t aws-emulator "$CTX" >/dev/null
    rm -rf "$CTX"
  fi

  docker rm -f "$EMU_NAME" >/dev/null 2>&1 || true
  mkdir -p "$EMULATOR_DIR"
  say "Starting AWS Emulator on 127.0.0.1:$EMU_PORT (telemetry off; its state is lost when it stops)"
  # Bound to loopback only, as AWS's guide requires. The emulator's files appear in $EMULATOR_DIR.
  docker run -d --rm --name "$EMU_NAME" --memory=2g --memory-swap=2g \
    -p "127.0.0.1:$EMU_PORT:$EMU_PORT" \
    -e HOME="$HOME" -v "$EMULATOR_DIR:$HOME/.aws/emulator" \
    aws-emulator -p "$EMU_PORT" -t off >/dev/null
  trap stop_emulator EXIT
fi

# --- start Orca ----------------------------------------------------------------------------------
say "Starting Orca (Ctrl+C to stop)"
export ORCA_EMULATOR_DIR="$EMULATOR_DIR"
# Run Orca in the background so this script can catch Ctrl+C / SIGTERM, stop Orca cleanly, and then
# (via the EXIT trap) stop the emulator. A foreground child would leave the emulator running.
node server/dist/main.js ${ARGS[@]+"${ARGS[@]}"} &
ORCA_PID=$!
trap 'kill -TERM "$ORCA_PID" 2>/dev/null || true' INT TERM
wait "$ORCA_PID" || true      # returns early when a trapped signal arrives
wait "$ORCA_PID" 2>/dev/null || true
}

main "$@"
exit $?
