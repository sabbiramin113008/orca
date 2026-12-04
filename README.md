<h1 align="center">Orca</h1>

<p align="center"><strong>The web console AWS Emulator doesn't ship with.</strong><br>
Browse S3, DynamoDB, SQS, Lambda and CloudWatch Logs in your local emulator, in one fast, keyboard-friendly UI.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/orca-console"><img alt="npm version" src="https://img.shields.io/npm/v/orca-console?color=2563eb&label=npm"></a>
  <img alt="Node 20+" src="https://img.shields.io/node/v/orca-console?color=16a34a">
  <img alt="License Apache-2.0" src="https://img.shields.io/npm/l/orca-console?color=7c3aed">
  <img alt="Runtime dependencies: 2" src="https://img.shields.io/badge/runtime%20deps-2-0ea5e9">
  <img alt="Telemetry: none" src="https://img.shields.io/badge/telemetry-none-111827">
</p>

<p align="center">
  <img alt="Screen recording of Orca: browsing S3, editing a DynamoDB item, sending and receiving an SQS message, invoking a Lambda function and following CloudWatch Logs" src="assets/orca-demo.gif" width="900">
</p>

<p align="center">
  <a href="https://orca.sabbiramin.dev"><strong>orca.sabbiramin.dev</strong></a> · <a href="assets/orca-demo.webm">Full-quality video (WebM)</a> · <a href="assets/orca-overview.webm">30-second overview (motion graphic)</a>
</p>

```bash
npx orca-console
```

That's the whole setup. Orca finds the emulators you have running, prints a one-time link, and opens your browser.

> **Early version.** Orca is still being built, so things can change between releases. It only talks to AWS Emulator on your own machine, never to your AWS account. To look around without changing anything, start it with `--read-only`.

> Not affiliated with or endorsed by Amazon Web Services. "AWS" and "AWS Emulator" are trademarks of Amazon.

---

## Why Orca

AWS Emulator gives you S3, DynamoDB, SQS, Lambda and CloudWatch Logs on your laptop, but only through the CLI and SDKs. To check what a test actually wrote, you end up typing `aws s3 ls`, `aws dynamodb scan` and `aws sqs receive-message` over and over.

Orca is the missing screen. Open it next to your editor and you can:

- **See what your code did**: the objects it uploaded, the items it wrote, the messages it queued, the logs it produced.
- **Poke at things by hand**: upload a file, fix an item, send a message, invoke a function with a payload.
- **Stay in control**: every screen shows the equivalent AWS CLI call, and AWS errors appear exactly as AWS sent them.

It is **local only**, **read-only on request**, and sends **nothing** anywhere except to your own emulator.

## Quick start

You need Node.js 20 or newer and a running [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/).

```bash
npx orca-console
```

Orca looks in `~/.aws/emulator` for running emulators (each one writes its address and keys there), so there is nothing to configure. Run several emulators and pick one from the switcher in the top left. Restart one, and Orca notices and picks up the new keys.

SQS queues and DynamoDB tables belong to one region each, so the top bar has a region selector. It starts on the region in the emulator's config, and the choice is kept in the URL.

Tested on macOS and Linux. Windows has not been verified yet.

## What you can do

| | |
|---|---|
| **S3** | Buckets and folders, drag-and-drop upload, download, preview (text, JSON, images), multi-select delete, metadata and tags |
| **DynamoDB** | Tables, scan and query with pagination, create, edit and delete items as plain JSON, with a DynamoDB-JSON toggle |
| **SQS** | Standard and FIFO queues, send, receive and see what's in flight, purge, attributes. "Delete after viewing" is **off** unless you turn it on |
| **Lambda** | Functions and their configuration, invoke (wait for the response, or fire and forget) with your own payload, response and log tail |
| **CloudWatch Logs** | Log groups, streams and events, time ranges, filter patterns (`ERROR`, `"exact phrase"`, `?a ?b`, `-x`), and a live **Follow** mode |

Around all of that: sortable, filterable, virtualised tables that stay fast with thousands of rows, a command palette (`Ctrl/Cmd+K`), single-key navigation (`g` then `s`, `d`, `q`, `l` or `c`), light and dark themes, and an activity drawer that lists every request Orca made on your behalf.

<table>
  <tr>
    <td width="50%"><img alt="S3 bucket browser" src="assets/screenshots/s3.png"><br><sub><b>S3</b>: folders, upload, preview</sub></td>
    <td width="50%"><img alt="DynamoDB items table" src="assets/screenshots/dynamodb.png"><br><sub><b>DynamoDB</b>: scan, query, edit as JSON</sub></td>
  </tr>
  <tr>
    <td width="50%"><img alt="SQS queue with received messages" src="assets/screenshots/sqs.png"><br><sub><b>SQS</b>: send and receive</sub></td>
    <td width="50%"><img alt="Lambda invocation result with log tail" src="assets/screenshots/lambda.png"><br><sub><b>Lambda</b>: invoke, response, log tail</sub></td>
  </tr>
  <tr>
    <td width="50%"><img alt="CloudWatch Logs events" src="assets/screenshots/logs.png"><br><sub><b>CloudWatch Logs</b>: filter and follow</sub></td>
    <td width="50%"><img alt="CloudWatch Logs in the dark theme" src="assets/screenshots/logs-dark.png"><br><sub><b>Dark theme</b>, remembered across visits</sub></td>
  </tr>
</table>

Not in v1: creating or deploying Lambda functions, IAM, and services other than these five.

## How it works

```
 your browser                    Orca (127.0.0.1)                     AWS Emulator
┌──────────────┐  dummy creds  ┌──────────────────────┐  real keys  ┌──────────────┐
│  Orca web UI │ ────────────▶ │ checks the session,  │ ──────────▶ │ S3 DynamoDB  │
│  (AWS SDK    │               │ re-signs the request │   HTTPS,    │ SQS  Lambda  │
│   v3 in the  │ ◀──────────── │ with the emulator's  │ ◀────────── │ CloudWatch   │
│   browser)   │  AWS replies  │ keys, forwards it    │ its own CA  │ Logs         │
└──────────────┘  shown as-is  └──────────────────────┘             └──────────────┘
                                          │
                                 ~/.aws/emulator/<port>/   (found automatically)
```

The web app talks to AWS with the standard AWS SDK, so what you see is what a real client sees, including errors. It signs with dummy credentials; the Orca server swaps in the emulator's real keys on the way through. The keys never reach the browser.

## Security and privacy

Orca sits between a browser and a credential-holding service, so it is deliberately strict.

| Promise | How |
|---|---|
| **Loopback only** | The server binds `127.0.0.1`. There is no flag to change it. |
| **No outbound traffic except to your emulators** | No telemetry, no update checks, no CDN fonts, no analytics. A test fails if the web app ever references another origin. |
| **Emulator keys never reach the browser** | The page holds dummy credentials. Orca re-signs each request on the server, only for emulators it discovered on loopback. |
| **Only you can use it** | A one-time launch token becomes an HttpOnly, SameSite=Strict cookie. `Host` and `Origin` are checked (DNS-rebinding safe). No CORS. Strict Content-Security-Policy. |
| **Safe defaults** | `--read-only` blocks writes **on the server**, not just in the UI. SQS delete-after-viewing is off by default. |
| **Nothing hidden** | The activity drawer lists every request Orca makes. AWS errors are shown verbatim. |
| **Small supply chain** | Two runtime dependencies (a request signer and a hash), no install scripts, a committed lockfile, `pnpm audit` clean. |

"No outbound traffic" is tested, not just promised. The test suite checks it four ways: static code guards, a network guard inside the real server during a full tour of every screen, a recording of every request the page makes, and a run in a container with no network at all.

Found a security problem? Please report it privately through GitHub's "Report a vulnerability" on the repository.

## Command reference

```bash
npx orca-console [options]
```

| Option | Meaning |
|---|---|
| `--port <n>` | Port for the console. Default `9298`. |
| `--emulator-dir <path>` | Where to look for emulators. Also `ORCA_EMULATOR_DIR`. Useful with a Docker mount. |
| `--read-only` | Block every write, enforced on the server. |
| `--no-open` | Don't open the browser; just print the launch link. |

Keyboard: `?` lists the shortcuts, `Ctrl/Cmd+K` opens the command palette, `/` focuses the table filter, `g s` / `g d` / `g q` / `g l` / `g c` jump to S3 / DynamoDB / SQS / Lambda / Logs.

### Emulator in Docker

Orca reads the emulator's folder, so mount it at the same path on your machine and set `HOME` to match:

```bash
docker run ... -e HOME="$HOME" -v "$HOME/.aws/emulator:$HOME/.aws/emulator" <your aws-emulator image> -p 9297 -t off
npx orca-console
```

If the folder lives somewhere else, point Orca at it with `--emulator-dir`. From a checkout of this repository, `./run.sh` builds an emulator image, starts it bound to `127.0.0.1`, starts Orca and opens your browser.

## FAQ

**Does it work with real AWS?** No, and it won't. It only talks to emulators it finds on your own machine.

**Where do the emulator's keys go?** Nowhere. Orca reads them from `~/.aws/emulator` on your machine, and only the Orca server ever uses them.

**An emulator restart cleared my data. Is that Orca?** No. The emulator keeps state in memory and starts empty. Orca shows a notice when it sees a restart and refreshes what it shows.

**Can I use it on a shared or remote machine?** It is built for your own laptop and refuses any non-loopback `Host`. For a remote machine, use an SSH tunnel to the console's port.

**What about Bun?** The server is plain Node-compatible TypeScript and the test suite also runs it under Bun, but Node 20+ is the supported way to run it.

## Quality

Orca ships with hundreds of tests: unit and component tests, server tests against a real emulator, and a Playwright suite that drives a real browser through every service, read-only mode, security checks and an emulator restart.

Accessibility is checked on every release: an automated axe-core audit of every screen and dialog in both themes, plus keyboard-only tests (no traps, visible focus, focus returns after dialogs, arrow-key tables). That is not a conformance claim: no screen reader has been used to test Orca yet, and the layout is designed for windows at least 640 px wide. Reports of barriers are welcome.

## Develop

```bash
./run.sh                    # build, start emulator in Docker, start Orca
pnpm -C web test            # unit and component tests
pnpm -C server test         # server tests (set ORCA_TEST_EMULATOR_BIN to include real-emulator tests)
pnpm -C server build        # the server package embeds the web build
```

End-to-end suite (real browser, real emulator):

```bash
pnpm -C server build
pnpm -C e2e install && pnpm -C e2e exec playwright install chromium
ORCA_TEST_EMULATOR_BIN=/usr/bin/aws-emulator pnpm -C e2e test                  # Linux
ORCA_TEST_EMULATOR_BIN=$PWD/e2e/scripts/docker-emulator.sh pnpm -C e2e test    # macOS, via Docker
```

The README media is generated, not hand-made:

```bash
# the screen recording: a scripted tour of the real UI against a real emulator
ORCA_REC_DIR=/tmp/orca-rec ORCA_TEST_EMULATOR_BIN=$PWD/e2e/scripts/docker-emulator.sh pnpm -C e2e exec playwright test tests/recording.spec.ts
python3 assets/encode-recording.py /tmp/orca-rec --gif assets/orca-demo.gif --webm assets/orca-demo.webm --fps 20 --width 1280 --colors 256 --speed 1.25 --crf 22
# the motion-graphic overview: an HTML timeline in assets/motion
node e2e/scripts/render-motion.mjs /tmp/orca-motion 24
```

The images on the npm page are served from the small `orca-console-media` package.

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0). The full text is in the `LICENSE` file..
