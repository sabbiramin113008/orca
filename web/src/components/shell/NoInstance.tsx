import { CommandBlock } from "@/components/CommandBlock"
import { useInstanceContext } from "@/lib/instance"

// From AWS's getting-started guides. `-t off` turns the emulator's own usage telemetry off.
const LINUX = `# Debian / Ubuntu (use aws-emulator_arm64.deb on Arm)
curl -fsSLo aws-emulator.deb https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator_amd64.deb
sudo apt-get install -y ./aws-emulator.deb

# Start it (HTTPS on 127.0.0.1:9297)
aws-emulator -t off`

const DOCKER = `# Dockerfile (use aws-emulator-aarch64.rpm on Apple silicon or Arm)
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal
ADD https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator-x86_64.rpm /tmp/aws-emulator.rpm
RUN rpm -i /tmp/aws-emulator.rpm && rm /tmp/aws-emulator.rpm \\
    && mkdir -p /home/emulator && chown 1000 /home/emulator
USER 1000
ENV HOME=/home/emulator
EXPOSE 9297
ENTRYPOINT ["aws-emulator", "-b", "0.0.0.0"]

# Build and run (macOS / Linux)
docker build -t aws-emulator .
mkdir -p ~/.aws/emulator
PORT=9297
docker run --rm --memory=2g --memory-swap=2g -p 127.0.0.1:$PORT:$PORT \\
  -e HOME="$HOME" -v "$HOME/.aws/emulator:$HOME/.aws/emulator" \\
  aws-emulator -p $PORT -t off`

/** §T-309: shown when no emulator instance is found. Refreshes by itself because instances are polled. */
export function NoInstance() {
  const { instances, meta } = useInstanceContext()
  const waiting = instances.length > 0
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 p-6" data-testid="no-instance">
      <div>
        <h1 className="text-lg font-medium">{waiting ? "The emulator is not running" : "No AWS Emulator found"}</h1>
        <p className="mt-1 text-muted-foreground">
          {waiting
            ? "Orca can see the emulator's files, but it is not answering. Start it again; this page updates by itself."
            : "Start AWS Emulator and Orca will find it. This page updates by itself, no refresh needed."}
        </p>
        {meta?.emulatorDir && (
          <p className="mt-2 text-xs text-muted-foreground">
            Watching <code>{meta.emulatorDir}</code>. Use <code>--emulator-dir</code> or <code>ORCA_EMULATOR_DIR</code> to look elsewhere.
          </p>
        )}
      </div>
      <CommandBlock title="Linux" code={LINUX} />
      <CommandBlock title="Docker" code={DOCKER} />
      <p className="text-xs text-muted-foreground">
        The emulator sends usage telemetry unless you start it with <code>-t off</code>. Orca itself sends nothing anywhere.
      </p>
    </div>
  )
}
