#!/bin/bash
# Stand-in for the `aws-emulator` binary on macOS or Windows (WSL): runs the AWS Emulator Docker image with
# the same `-p <port> -t off` flags and $HOME/.aws/emulator mounted, so the e2e suite can start and restart it.
#
#   docker build -t aws-emulator .        # the Dockerfile from AWS's Docker guide
#   ORCA_TEST_EMULATOR_BIN=$PWD/e2e/scripts/docker-emulator.sh pnpm -C e2e test
#
# It stops its own container on SIGTERM so "restart the emulator" works.
while [ $# -gt 0 ]; do case "$1" in -p) PORT=$2; shift 2;; *) shift;; esac; done
mkdir -p "$HOME/.aws/emulator"
NAME="orca-e2e-emu-$$"
docker run --rm --name "$NAME" --memory=2g --memory-swap=2g -p 127.0.0.1:$PORT:$PORT \
  -v "$HOME/.aws/emulator:/home/emulator/.aws/emulator" aws-emulator -p $PORT -t off &
PID=$!
trap 'docker stop "$NAME" >/dev/null 2>&1; wait $PID; exit 0' TERM INT
wait $PID
