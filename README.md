# Orca — a local console for AWS Emulator

Orca is a free, open-source web console for [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/). Browse and edit the resources in a running emulator the way you would in the AWS Management Console, without touching a real AWS account.

> Not affiliated with or endorsed by Amazon Web Services.

**Status: under development.** The shell, the re-signing proxy and instance discovery work; the service screens (S3, DynamoDB, SQS, Lambda, CloudWatch Logs) are being built. This README grows with the first release.

## Quick start (from source)

Requires Node.js 20+, pnpm, and Docker (for the emulator).

```bash
./run.sh
```

This builds Orca, starts AWS Emulator in Docker on `127.0.0.1:9297`, starts Orca and opens your browser. Press Ctrl+C to stop both. Use `./run.sh --no-emulator` if you already run an emulator.

## Tests

```bash
pnpm -C web test        # unit and component tests (no emulator needed)
pnpm -C server test     # server tests; set ORCA_TEST_EMULATOR_BIN to include the real-emulator integration tests
```

The end-to-end suite drives a real browser against a real AWS Emulator: one happy path per service, read-only mode, security checks and an emulator restart.

```bash
pnpm -C server build                                   # the server package embeds the web build
pnpm -C e2e install && pnpm -C e2e exec playwright install chromium
ORCA_TEST_EMULATOR_BIN=/usr/bin/aws-emulator pnpm -C e2e test          # Linux, emulator installed from the .deb
ORCA_TEST_EMULATOR_BIN=$PWD/e2e/scripts/docker-emulator.sh pnpm -C e2e test   # macOS: uses the aws-emulator Docker image
```

## Trust and privacy

- Binds to `127.0.0.1` only. No flag changes that.
- Talks only to emulator instances on loopback. Sends nothing anywhere else: no telemetry, no update checks, no CDN fonts.
- The browser only ever holds dummy credentials. Orca re-signs requests with the emulator's keys on the server side.
- Every action is visible in the activity drawer.

## Name

The product is **Orca**. On npm the package and command are `orca-console`, because `orca` is already taken.

## License

Apache-2.0 (the license file is added with the first release).
