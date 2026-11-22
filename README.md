# Orca — a local console for AWS Emulator

Orca is a free, open-source web console for [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/). Browse and edit what is in a running emulator the way you would in the AWS Management Console, without touching a real AWS account.

> Not affiliated with or endorsed by Amazon Web Services. "AWS" and "AWS Emulator" are trademarks of Amazon.

![S3 bucket browser](https://raw.githubusercontent.com/sabbiramin113008/orca/main/docs/screenshots/s3.png)

## Quick start

Tested on macOS and Linux; Windows has not been verified yet. Requires Node.js 20 or newer and a running AWS Emulator (see AWS's [guide](https://docs.aws.amazon.com/emulator/latest/userguide/)).

```bash
npx orca-console
```

Orca finds running emulators in `~/.aws/emulator`, prints a one-time launch URL and opens your browser. Nothing to configure.

| Flag | Meaning |
|---|---|
| `--port <n>` | Port for the console (default: 9298) |
| `--emulator-dir <path>` | Where to look for emulators (also `ORCA_EMULATOR_DIR`; e.g. a Docker mount) |
| `--read-only` | Block every write, enforced on the server |
| `--no-open` | Do not open the browser; only print the URL |

No emulator yet? From a checkout, `./run.sh` builds Orca, starts the emulator in Docker on `127.0.0.1:9297` and opens the console (`./run.sh --no-emulator` to skip the emulator).

## What you can do (v1)

| Service | Screens |
|---|---|
| **S3** | Buckets, folders, upload (drag and drop), download, preview, multi-delete, metadata and tags |
| **DynamoDB** | Tables, scan and query with pagination, create/edit/delete items as JSON (DynamoDB-JSON toggle) |
| **SQS** | Queues (standard and FIFO), send, receive, purge, attributes |
| **Lambda** | Functions, configuration, invoke with a payload, response and log tail |
| **CloudWatch Logs** | Groups, streams, events with time range and filter patterns, follow mode |

Every list is searchable and sortable, screens show a "same thing with the AWS CLI" snippet for the call they make, and AWS errors are shown exactly as AWS sent them. Press `?` for keyboard shortcuts and `Ctrl/Cmd+K` for the command palette.

![DynamoDB items](https://raw.githubusercontent.com/sabbiramin113008/orca/main/docs/screenshots/dynamodb.png)
![Lambda invoke](https://raw.githubusercontent.com/sabbiramin113008/orca/main/docs/screenshots/lambda.png)
![CloudWatch Logs, dark theme](https://raw.githubusercontent.com/sabbiramin113008/orca/main/docs/screenshots/logs-dark.png)

Not in v1: creating Lambda functions, IAM, and services other than the five above.

## Security model

Orca sits between your browser and the emulator, so it is built to be boring and strict:

1. **Loopback only.** The server binds to `127.0.0.1`. There is no flag to change that.
2. **No outbound traffic except to your emulators.** No telemetry, no update checks, no CDN fonts. This is tested in CI four ways: static code guards, a network guard under the real server during a full UI tour, a record of every request the page makes, and a run in a container with no network at all.
3. **Emulator keys never reach the browser.** The page uses dummy credentials; Orca re-signs each request on the server with the keys of the instance you picked, and forwards only to emulators it discovered on loopback.
4. **Local-only access control.** A one-time launch token becomes an HttpOnly, SameSite=Strict cookie; `Host` and `Origin` are checked (DNS-rebinding safe); there is no CORS; the Content-Security-Policy is strict.
5. **Safe defaults.** `--read-only` blocks writes on the server, not just in the UI. SQS "delete after viewing" is off unless you turn it on. Every request Orca makes is listed in the Activity drawer.
6. **Supply chain.** Two runtime dependencies (a request signer and a hash), no install scripts, a committed lockfile, `pnpm audit` in CI. Releases are published from GitHub Actions only, with npm provenance, and a CycloneDX SBOM is attached to each GitHub release.

Report security problems privately through GitHub's "Report a vulnerability" on this repository.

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

## Accessibility

Orca is built to be usable with a keyboard and to meet WCAG 2.2 AA contrast. What is checked, on every release, in a real browser against a real emulator:

- an automated axe-core audit of every screen, dialog and hover/focus state, in light and dark themes (no violations);
- keyboard-only tests: every control is reachable in a sensible order, there are no keyboard traps, focus is visible, dialogs trap focus and give it back, tables work with the arrow keys and Enter, and each screen has its own title;
- `prefers-reduced-motion` and your saved or OS theme are respected (no flash of the wrong theme).

What this is not: a conformance claim. Automated checks cover only part of WCAG, no screen reader has been used to test Orca yet, and the layout is designed for windows at least 640 px wide. Reports of barriers are welcome as issues.

## Trust and privacy

- Binds to `127.0.0.1` only. No flag changes that.
- Talks only to emulator instances on loopback. Sends nothing anywhere else: no telemetry, no update checks, no CDN fonts.
- The browser only ever holds dummy credentials. Orca re-signs requests with the emulator's keys on the server side.
- Every action is visible in the activity drawer.

## Name

The product is **Orca**. On npm the package and command are `orca-console`, because `orca` is already taken.

## License

Apache-2.0. See [LICENSE](LICENSE).
