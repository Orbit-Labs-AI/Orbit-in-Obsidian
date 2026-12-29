import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { agentModule, requests, requestsBy } from "../../../src/contracts/agent.ts";
import { answers } from "../../../src/contracts/answer.ts";
import {
  crewRefusals, listPrograms, programChoices, programPaths, scanPrograms,
  type HarnessEvent,
} from "../../../src/contracts/crew.ts";
import { asks, type NewRequest } from "../../../src/contracts/mention.ts";
import { processes, type Processes } from "../../../src/contracts/services.ts";
import { offer, Refusal, updateSettings, type Key, type Module, type Setup } from "../../../src/kernel/index.ts";
import { buildOnceArgs, createOnceAdapter } from "../../../src/modules/agent/once.ts";
import { ExternalProgramDriver } from "../../../src/modules/agent/program-driver.ts";
import { assertSafeArgs, isWindowsWrapper, parseProgramOverrides, probeProgram, safeChildEnv } from "../../../src/modules/agent/programs.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";
import { Device, World } from "../../kit/world/world.ts";
import { TASK } from "./bench.ts";

const FAKE_HARNESS = resolve(import.meta.dirname, "fixtures/fake-harness.mjs");
chmodSync(FAKE_HARNESS, 0o755);

const agentCode: Module = { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") };

class DesktopDevice extends Device {
  readonly #proc: Processes | undefined;

  constructor(world: World, modules: readonly Module[], person: string, proc?: Processes) {
    super(world, modules, person);
    this.#proc = proc;
  }

  override setup(): Setup {
    const base = super.setup();
    return this.#proc
      ? { ...base, services: [...(base.services ?? []), offer(processes, this.#proc)] }
      : base;
  }
}

async function pump<T>(world: World, work: PromiseLike<T>, ms = 8_000): Promise<T> {
  let done = false;
  let result: { value: T } | { error: unknown } | undefined;
  work.then(
    value => { result = { value }; done = true; },
    (error: unknown) => { result = { error }; done = true; },
  );
  const deadline = Date.now() + ms;
  while (!done && Date.now() < deadline) {
    await world.run(world.now + 20);
    if (!done) await new Promise(r => setTimeout(r, 15));
  }
  if (!result) throw new Error("timed out waiting for work");
  if ("error" in result) throw result.error;
  return result.value;
}

function makeRequest(agent: string, words: string, key = "req-1", wish: { model: string | null; thinking: string | null } | null = null): NewRequest {
  const [ask] = asks({
    key,
    asker: "ada",
    words,
    names: [],
    to: [{ agent: { person: "ada", agent }, wish }],
    about: [{ on: { to: "item", item: TASK }, seen: "r1", words: "Check this task", why: "here" }],
    answer: "reply",
  });
  return { ask: ask!, until: new Date(Date.UTC(2027, 0, 5)).toISOString() };
}

test("Windows .cmd and .bat wrappers are refused without spawning any process", { tags: ["agent.programs"] }, async () => {
  let spawned = 0;
  const spyProcesses: Processes = {
    async run() { spawned += 1; return { code: 0, out: new Uint8Array(), err: "" }; },
    open() { spawned += 1; throw new Error("should not open"); },
  };
  assert.equal(isWindowsWrapper("C:\\Users\\ada\\AppData\\Roaming\\npm\\claude.cmd"), true);
  assert.equal(isWindowsWrapper("C:\\tools\\codex.BAT"), true);
  assert.equal(isWindowsWrapper("C:\\tools\\claude.exe"), false);

  const probed = await probeProgram("claude", spyProcesses, "C:\\npm\\claude.cmd", new AbortController().signal, "2026-12-29T12:00:00.000Z");
  assert.equal(probed.status, "refused-wrapper");
  assert.equal(probed.why, crewRefusals["wrapper-cmd"].en);
  assert.equal(spawned, 0);

  const adapter = createOnceAdapter(spyProcesses);
  await assert.rejects(
    () => adapter.open({
      kind: "claude",
      executable: "C:\\npm\\claude.cmd",
      cwd: ".",
      request: "request:cmd1",
      run: "run:cmd1",
      model: null,
      thinking: null,
      bounds: "read-only",
    }, new AbortController().signal),
    (error: unknown) => error instanceof Refusal && error.code === "wrapper-cmd",
  );
  assert.equal(spawned, 0);
});

test("forbidden permission-bypass flags are rejected and all four harness builders stay bounded", { tags: ["agent.programs"] }, () => {
  for (const bad of [
    ["--dangerously-skip-permissions"],
    ["--allow-dangerously-skip-permissions"],
    ["--dangerously-bypass-approvals-and-sandbox"],
    ["--yolo"],
    ["-y"],
    ["--permission-mode", "bypassPermissions"],
    ["--permission-mode=dontAsk"],
    ["--sandbox", "danger-full-access"],
    ["--approval-mode=never"],
  ]) {
    assert.throws(() => assertSafeArgs(bad), (error: unknown) => error instanceof Refusal && error.code === "forbidden-flag");
  }

  for (const kind of ["claude", "codex", "agy", "pi"] as const) {
    const args = buildOnceArgs({
      kind,
      executable: FAKE_HARNESS,
      cwd: ".",
      request: "request:safe1",
      run: "run:safe1",
      model: "sonnet",
      thinking: "high",
      bounds: "read-only",
    }, "hello");
    assert.doesNotThrow(() => assertSafeArgs(args));
  }

  const claudeArgs = buildOnceArgs({
    kind: "claude", executable: FAKE_HARNESS, cwd: ".", request: "request:c1", run: "run:c1", model: "sonnet", thinking: "high", bounds: "read-only",
  }, "hi");
  assert.ok(claudeArgs.includes("--restricted"));
  assert.ok(claudeArgs.includes("--strict-mcp-config"));
  assert.ok(claudeArgs.includes("--permission-prompts"));
  assert.ok(claudeArgs.includes("none"));

  const piArgs = buildOnceArgs({
    kind: "pi", executable: FAKE_HARNESS, cwd: ".", request: "request:p1", run: "run:p1", model: "openai/gpt-5.4", thinking: "high", bounds: "read-only",
  }, "hi");
  assert.ok(piArgs.includes("--no-tools"));
  assert.ok(piArgs.includes("--no-extensions"));
  assert.ok(piArgs.includes("--no-skills"));
  assert.ok(piArgs.includes("--no-session"));
});

test("safeChildEnv strips parent session secrets and parseProgramOverrides maps paths cleanly", { tags: ["agent.programs"] }, () => {
  const clean = safeChildEnv({
    PATH: "/usr/bin",
    HOME: "/Users/ada",
    PI_SESSION_ID: "secret-session",
    PI_SESSION_FILE: "/tmp/session.jsonl",
    MCP_POOL_HOME: "/tmp/pool",
    CLAUDECODE: "1",
    ANTHROPIC_API_KEY: "sk-secret",
  }, { PI_SESSION_ID: "still-blocked", CUSTOM_FLAG: "1" });
  assert.equal(clean.PATH, "/usr/bin");
  assert.equal(clean.HOME, "/Users/ada");
  assert.equal(clean.CUSTOM_FLAG, "1");
  assert.equal("PI_SESSION_ID" in clean, false);
  assert.equal("PI_SESSION_FILE" in clean, false);
  assert.equal("MCP_POOL_HOME" in clean, false);
  assert.equal("CLAUDECODE" in clean, false);
  assert.equal("ANTHROPIC_API_KEY" in clean, false);

  const overrides = parseProgramOverrides([
    `claude=${FAKE_HARNESS}`,
    "/opt/bin/codex.exe",
    "pi=/usr/local/bin/pi",
  ]);
  assert.equal(overrides.claude, FAKE_HARNESS);
  assert.equal(overrides.codex, "/opt/bin/codex.exe");
  assert.equal(overrides.pi, "/usr/local/bin/pi");
});

test("mobile without processes reports desktop-only sentence and refuses scanPrograms", { tags: ["agent.programs"] }, async () => {
  const world = new World(1);
  const device = new DesktopDevice(world, [agentCode], "ada");
  const orbit = await device.open();
  try {
    const listed = await pump(world, orbit.me.call(listPrograms, {}));
    assert.equal(listed.out.canRunHere, false);
    assert.deepEqual(listed.out.note, crewRefusals["desktop-only"]);
    assert.deepEqual(listed.out.programs, []);
    await assert.rejects(
      () => pump(world, orbit.me.call(scanPrograms, {}, { press: orbit.press() })),
      (error: unknown) => error instanceof Refusal && error.says.en.includes("desktop"),
    );
  } finally {
    await device.close();
  }
});

test("desktop scanPrograms discovers fake harness offline without inheriting parent Pi session env and streams real answers for claude, pi, codex and agy", { tags: ["agent.programs", "agent.request"] }, async () => {
  const prevPiSession = process.env.PI_SESSION_ID;
  const prevPool = process.env.MCP_POOL_HOME;
  process.env.PI_SESSION_ID = "parent-session-must-not-leak";
  process.env.MCP_POOL_HOME = "/tmp/must-not-leak";

  const abort = new AbortController();
  const proc = createDesktopProcesses({ signal: abort.signal, maxConcurrent: 4, maxOutputBytes: 16 * 1024 * 1024 });
  const world = new World(2);
  const device = new DesktopDevice(world, [agentCode], "ada", proc.service);
  const orbit = await device.open();

  try {
    await pump(world, orbit.me.call(updateSettings, {
      for: "device",
      set: {
        [programPaths.id]: [
          `claude=${FAKE_HARNESS}`,
          `codex=${FAKE_HARNESS}`,
          `agy=${FAKE_HARNESS}`,
          `pi=${FAKE_HARNESS}`,
        ],
      },
    }, { press: orbit.press() }));

    const scanned = await pump(world, orbit.me.call(scanPrograms, {}, { press: orbit.press() }));
    assert.equal(scanned.out.programs.length, 4);
    for (const one of scanned.out.programs) {
      assert.equal(one.status, "ready", `expected ready for ${one.kind}: ${one.why}`);
      assert.equal(one.version, "2.1.358");
    }
    const piEntry = scanned.out.programs.find(one => one.kind === "pi")!;
    assert.ok(piEntry.models.some(m => m.model === "anthropic/claude-sonnet-4-6"));
    assert.equal(scanned.out.programs.find(one => one.kind === "agy")!.bounded, false);

    const listed = await pump(world, orbit.me.call(listPrograms, {}));
    assert.equal(listed.out.canRunHere, true);
    assert.equal(listed.out.programs.length, 4);

    let stopChoices: (() => void) | undefined;
    const choiceItem = await pump(world, new Promise<{ load(): Promise<{ choices(agent: string): Promise<readonly { model: string }[]> }> }>(resolve => {
      stopChoices = orbit.me.items(programChoices, items => { if (items[0]) resolve(items[0]); });
    }));
    const choiceSource = await pump(world, choiceItem.load());
    const piChoices = await choiceSource.choices("pi");
    assert.ok(piChoices.some(m => m.model === "openai/gpt-5.4"));
    stopChoices?.();

    let press = orbit.press();
    const port = requestsBy(orbit.me, () => press);

    const req = makeRequest("claude", "TRIGGER_ECHO_ARGS", "echo-1", { model: "sonnet", thinking: "high" });
    const offered = await pump(world, port.offer(req));
    assert.ok("offer" in offered);
    assert.equal(offered.offer.model, "sonnet");
    assert.equal(offered.offer.thinking, "high");
    assert.equal(offered.offer.account, "claude-own");
    assert.equal(offered.offer.destination, "Claude Code (local)");

    press = orbit.press();
    assert.equal(await pump(world, port.create(req, offered.seal)), null);

    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      await world.run(world.now + 20);
      const row = orbit.me.get(requests, req.ask.request);
      if (row && (row.state === "answered" || row.state === "failed" || row.state === "stopped")) break;
      await new Promise(r => setTimeout(r, 20));
    }

    const finalRow = orbit.me.get(requests, req.ask.request)!;
    const savedAnswer = orbit.me.get(answers, req.ask.request);
    assert.ok(savedAnswer, "Answers saved the external program response");
    assert.ok(savedAnswer!.text.includes("ARGS:"));
    assert.ok(savedAnswer!.text.includes("--restricted"));
    assert.ok(savedAnswer!.text.includes("--strict-mcp-config"));
    assert.ok(savedAnswer!.text.includes("sonnet"));
    assert.ok(savedAnswer!.text.includes("high"));
    assert.ok(finalRow.state === "answered" || (finalRow.state === "failed" && savedAnswer!.state === "kept"));
    assert.equal(proc.stats.active, 0);

    const adapter = createOnceAdapter(proc.service);
    for (const kind of ["claude", "codex", "agy", "pi"] as const) {
      const session = await adapter.open({
        kind,
        executable: FAKE_HARNESS,
        cwd: ".",
        request: `request:once-${kind}` as Key<"request">,
        run: `run:once-${kind}` as Key<"run">,
        model: null,
        thinking: null,
        bounds: kind === "agy" ? "unbounded-own" : "read-only",
      }, abort.signal);
      assert.equal(await session.submit("say hello", abort.signal), "started");
      const events: HarnessEvent[] = [];
      for await (const ev of session.events) events.push(ev);
      await session.close();
      const answerEv = events.find(ev => ev.kind === "answer");
      assert.ok(answerEv && answerEv.kind === "answer", `expected answer for ${kind}`);
      assert.ok(answerEv.text.includes(`Answer from ${kind}`));
      assert.ok(events.some(ev => ev.kind === "settled"));
      assert.ok(events.every((ev, i) => i === 0 || ev.seq > events[i - 1]!.seq));
    }
    assert.equal(proc.stats.active, 0);

    const hangReq = makeRequest("claude", "TRIGGER_HANG", "hang-e2e");
    const hangOffer = await pump(world, port.offer(hangReq));
    assert.ok("offer" in hangOffer);
    press = orbit.press();
    assert.equal(await pump(world, port.create(hangReq, hangOffer.seal)), null);
    const waitStart = Date.now() + 3_000;
    while (Date.now() < waitStart && proc.stats.active === 0) {
      await world.run(world.now + 20);
      await new Promise(r => setTimeout(r, 15));
    }
    assert.ok(proc.stats.active >= 1, "child process actually started before Stop");
    await pump(world, port.stop(hangReq.ask.request));
    const waitStop = Date.now() + 5_000;
    while (Date.now() < waitStop && proc.stats.active > 0) {
      await world.run(world.now + 20);
      await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(orbit.me.get(requests, hangReq.ask.request)?.state, "stopped");
    assert.equal(proc.stats.active, 0);

    const [crossAsk] = asks({
      key: "cross-agy",
      asker: "bob",
      words: "Hello",
      names: [],
      to: [{ agent: { person: "ada", agent: "agy" }, wish: null }],
      about: [{ on: { to: "item", item: TASK }, seen: "r1", words: "Check", why: "here" }],
      answer: "reply",
    });
    const agyItem = await pump(world, new Promise<{ load(): Promise<ExternalProgramDriver> }>(resolve => {
      const stop = orbit.me.items(programChoices, () => undefined);
      stop();
      resolve({ load: async () => new ExternalProgramDriver({
        has: (svc: unknown) => svc === processes,
        use: () => proc.service,
        get: (of: unknown, key: unknown) => orbit.me.get(of as never, key as never),
        setting: () => [],
        now: () => world.now,
        items: () => () => undefined,
      } as never, "agy", () => { throw new Error("unused"); }) });
    }));
    const agyDriver = await agyItem.load();
    await assert.rejects(
      () => agyDriver.terms({ ask: crossAsk!, until: new Date(Date.UTC(2027, 0, 5)).toISOString() }, { signal: abort.signal } as never),
      (error: unknown) => error instanceof Refusal && error.code === "rule",
    );
  } finally {
    await device.close();
    abort.abort();
    await proc.dispose();
    if (prevPiSession === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prevPiSession;
    if (prevPool === undefined) delete process.env.MCP_POOL_HOME;
    else process.env.MCP_POOL_HOME = prevPool;
  }
});

test("stop kills a hanging external process tree and error, empty and oversized runs fail cleanly", { tags: ["agent.programs", "agent.stop"] }, async () => {
  const abort = new AbortController();
  const proc = createDesktopProcesses({ signal: abort.signal, maxConcurrent: 4, maxOutputBytes: 16 * 1024 * 1024 });
  const adapter = createOnceAdapter(proc.service);
  try {
    const hangSession = await adapter.open({
      kind: "claude",
      executable: FAKE_HARNESS,
      cwd: ".",
      request: "request:hang1",
      run: "run:hang1",
      model: null,
      thinking: null,
      bounds: "read-only",
    }, abort.signal);
    assert.equal(await hangSession.submit("TRIGGER_HANG", abort.signal), "started");
    let sawDraft = false;
    for await (const ev of hangSession.events) {
      if (ev.kind === "draft") {
        sawDraft = true;
        await hangSession.cancel();
      }
    }
    await hangSession.close();
    assert.equal(sawDraft, true);
    assert.equal(proc.stats.active, 0);

    for (const [token, expectedWhy] of [
      ["TRIGGER_ERROR", "model"],
      ["TRIGGER_EMPTY", "no-answer"],
      ["TRIGGER_BIG", "cut"],
    ] as const) {
      const s = await adapter.open({
        kind: "claude",
        executable: FAKE_HARNESS,
        cwd: ".",
        request: `request:${expectedWhy}` as Key<"request">,
        run: `run:${expectedWhy}` as Key<"run">,
        model: null,
        thinking: null,
        bounds: "read-only",
      }, abort.signal);
      assert.equal(await s.submit(token, abort.signal), "started");
      const events: HarnessEvent[] = [];
      for await (const ev of s.events) events.push(ev);
      await s.close();
      const failed = events.find(ev => ev.kind === "failed");
      assert.ok(failed && failed.kind === "failed" && failed.why === expectedWhy, `expected ${expectedWhy} for ${token}, got ${JSON.stringify(events)}`);
    }
    assert.equal(proc.stats.active, 0);
  } finally {
    abort.abort();
    await proc.dispose();
  }
});
