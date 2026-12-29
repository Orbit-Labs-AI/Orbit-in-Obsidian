import test from "node:test";
import assert from "node:assert/strict";
import type { ProcessCommand, Processes } from "../../../src/contracts/services.ts";
import { Work } from "../../../src/kernel/work.ts";
import type { Speaker } from "../../../src/kernel/index.ts";
import { World, Device } from "../../kit/world/world.ts";
import { normalizeBase, defaultBase } from "../../../src/modules/forge/connection/host.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { probe } from "../../../src/modules/forge/connection/sources.ts";

test("only an HTTPS API with an unambiguous origin and path may receive the token", () => {
  for (const invalid of ["http://github.com", "https://a:b@example.org", "https://@example.org", "https://host/api?a",
    "https://host/#", "https://host/%2e%2e/api", "https://host/api/../x", "https://host\\@another.example.org"])
    assert.equal(normalizeBase(invalid), undefined, invalid);
  assert.equal(normalizeBase("https://API.GitHub.com/"), defaultBase);
  assert.equal(normalizeBase("https://HOST.test:8443/api/v3/"), "https://host.test:8443/api/v3");
});

for (const source of ["gh", "git"] as const) for (const windows of [true, false]) test(source + " on " + (windows ? "Windows" : "Unix") + " is prompt-free, scoped to github.com, and stops at three seconds", async () => {
  const world = new World(), end = new AbortController();
  const scheduler = new Work(new Device(world, []).clock, (_, error) => { throw error; });
  const work = scheduler.jobs("forge:", end.signal, () => signal => ({ signal }) as Speaker, () => async () => assert.fail());
  const commands: ProcessCommand[] = [];
  let silent = false, out = "";
  const service: Processes = {
    windows,
    open: () => assert.fail(),
    run: async (command, signal) => {
      commands.push(command);
      if (silent) return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("synthetic marker")), { once: true }));
      return { code: 0, out: new TextEncoder().encode(out), err: "synthetic marker" };
    },
  };
  const run = () => probe(service, work, source, "ada", end.signal);
  assert.equal(await run(), undefined);
  out = source === "gh" ? "synthetic-first-entry\n" : "username=ada\npassword=synthetic-first-entry\n";
  assert.equal(await run(), "synthetic-first-entry");
  const last = commands.at(-1)!;
  assert.equal(last.program, source + (windows ? ".exe" : ""));
  if (source === "git") {
    assert.match(String(last.input), /host=github.com\n/);
    assert.equal(last.env?.GIT_TERMINAL_PROMPT, "0");
  } else {
    assert.ok(last.args.includes("github.com"));
    assert.equal(last.env?.GH_PROMPT_DISABLED, "1");
  }
  assert.ok(!JSON.stringify(commands).includes("synthetic-first-entry"));
  silent = true;
  const at = world.now, promise = run();
  await world.run(at + 2999);
  assert.ok(scheduler.open.timers > 0);
  await world.run(at + 3000);
  assert.equal(await promise, undefined);
  assert.equal(scheduler.open.timers, 0);
  const bound = new DeviceAccess().processes(service).for({
    module: "forge", operation: "forge.open", pressed: false, signal: end.signal, takePress: () => false,
  } as never);
  assert.equal(bound.windows, windows);
  end.abort();
});
