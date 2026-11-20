import { expect, test } from "bun:test";

test("hello route binds to loopback and answers", async () => {
  const proc = Bun.spawn(["bun", "run", "src/main.ts", "--port", "0", "--no-open"], { stdout: "pipe" });
  const reader = proc.stdout.getReader();
  const { value } = await reader.read();
  const url = new TextDecoder().decode(value).split("\n")[0]!;
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(await (await fetch(url)).text()).toBe("orca: hello\n");
  proc.kill();
});
