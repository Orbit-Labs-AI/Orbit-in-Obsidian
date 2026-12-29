import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule, listWays } from "../../../src/contracts/auth.ts";
import { connectProgram, disconnectProgram, listPrograms, scanPrograms, type ProgramKind } from "../../../src/contracts/crew.ts";
import { processes, secrets } from "../../../src/contracts/services.ts";
import { offer, Refusal } from "../../../src/kernel/index.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";
import { Rules } from "../agent/program-lab.ts";
import { aboutLine, LINE, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";

const auth = { of: authModule, load: () => import("../../../src/modules/auth/index.ts") };
const versions = new Map([["claude", "2.1.358 (Claude Code)"], ["codex", "codex-cli 0.180.0"], ["agy", "1.6.5"]]);
const encode = (text: string) => new TextEncoder().encode(text);

async function computer(t: TestContext, reply: "answer" | "signed-out" | "wait" = "answer") {
  const starts: string[] = [], delivered: string[] = [], stopped: string[] = [];
  const installed = new Map(versions), life = new AbortController(), access = new DeviceAccess();
  const local = createFakeProcesses({
    signal: life.signal,
    async run({ program }) {
      const version = installed.get(program);
      if (!version) throw new Refusal("missing", "Not installed");
      return { program: "/desk/" + program, code: 0, out: encode(version + "\n"), err: "" };
    },
    open({ program }, signal) {
      starts.push(program);
      const done = Promise.withResolvers<number>();
      signal.addEventListener("abort", () => { stopped.push(program); done.resolve(1); }, { once: true });
      return {
        async write(data) { if (data) delivered.push(typeof data === "string" ? data : new TextDecoder().decode(data)); },
        async closeInput() { if (reply !== "wait") done.resolve(reply === "answer" ? 0 : 1); },
        out: (async function* () {
          await done.promise;
          if (signal.aborted) return;
          const result = reply === "answer" ? { result: "Local answer only." } : { is_error: true, api_error: "no_credential", result: "Not logged in" };
          yield encode(JSON.stringify({ type: "result", ...result }) + "\n");
        })(),
        ended: done.promise,
      };
    },
  });
  let touched = 0;
  const notes = new MemoryPages(), rules = new Rules();
  notes.files.set(NOTE, NOW);
  const lab = Object.assign(new Lab({ notes, more: [...parts, rules.part, auth] }), { notes });
  const setup = lab.device.setup.bind(lab.device);
  lab.device.setup = () => {
    const base = setup();
    return { ...base, services: [...base.services!, offer(processes, access.processes(local.service)),
      offer(secrets, { async get() { touched++; return undefined; }, async set() { touched++; } })] };
  };
  await lab.open();
  access.attach(lab.orbit);
  t.after(async () => {
    await lab.device.close();
    life.abort();
    await local.dispose();
    assert.deepEqual([touched, lab.door.opened.length, lab.door.sent.length, lab.workers.started.length], [0, 0, 0, 0]);
  });
  const { me } = lab.orbit, press = () => ({ press: lab.orbit.press() });
  const ways = async () => (await lab.soon(me.call(listWays, {}))).out.ways;
  const about = async (kind: ProgramKind) => (await lab.soon(me.call(listPrograms, {}))).out.programs.find(p => p.kind === kind)!;
  const way = async (kind: ProgramKind) => {
    const row = (await ways()).find(w => w.key === kind && w.method === "program");
    assert.ok(row, kind);
    return row;
  };
  const check = (kind: ProgramKind) => lab.soon(me.call(scanPrograms, { kinds: [kind] }, press()));
  const choose = async (kind: ProgramKind) => {
    const { notice, act } = await way(kind);
    assert.equal(act, "choose");
    assert.ok(notice);
    await lab.soon(me.call(connectProgram, { kind, notice: notice.id }, press()));
  };
  const question = async (asker = "ada") => {
    const { request: { ask: { about } } } = await aboutLine(lab, "boats");
    return lab.request({ key: "boats", asker, words: "Which boats pay?", about, answer: "below",
      to: [{ agent: { person: "ada", agent: "claude" }, wish: null }] });
  };
  return { lab, me, rules, installed, starts, stopped, delivered, calls: local.calls, press, ways, about, way, check, choose, question };
}

test("opening subscription choices shows the corresponding programs without inspecting sign-ins or probing the machine", async t => {
  const it = await computer(t), ways = await it.ways();
  for (const [provider, kind, plan] of [["openai", "codex", /ChatGPT/i], ["anthropic", "claude", /Claude/i], ["google", "agy", /Google AI/i]] as const) {
    const row = await it.way(kind);
    assert.deepEqual([row.provider, row.act, row.notice], [provider, "check", undefined]);
    const subscription = ways.find(w => w.provider === row.provider && w.method === "plan");
    assert.ok(subscription?.blocked);
    assert.equal(subscription.act, "none");
    assert.match(subscription.name.en, plan);
    assert.equal((await it.about(kind)).signIn, "unknown");
  }
  assert.equal(ways.some(w => w.key === "gemini" && w.act !== "none"), false);
  assert.equal(it.calls.length, 0);
});

test("a single check asks only for that version; neither a check nor an outdated notice chooses a program", async t => {
  const it = await computer(t), input = { kinds: ["codex" as const] };
  await assert.rejects(it.lab.soon(it.me.call(scanPrograms, input)), { code: "person-only" });
  await it.check("codex");
  assert.deepEqual(it.calls.map(({ program, args }) => [program, args]), [["codex", ["--version"]]]);
  const row = await it.way("codex");
  assert.equal(row.act, "choose");
  assert.ok(row.notice);
  await assert.rejects(it.lab.soon(it.me.call(connectProgram, { kind: "codex", notice: row.notice.id })), { code: "person-only" });
  await assert.rejects(it.lab.soon(it.me.call(connectProgram, { kind: "codex", notice: "old" }, it.press())), { code: "notice-changed" });
  assert.equal((await it.about("codex")).connected, false);
  await it.choose("codex");
  assert.equal((await it.about("codex")).signIn, "unknown");
  assert.equal((await it.way("claude")).act, "check");
  assert.equal(it.calls.length, 1);
});

test("a program removed after it was chosen cannot receive a new request or switch it to an API key", async t => {
  const it = await computer(t);
  await it.check("claude");
  await it.choose("claude");
  it.installed.delete("claude");
  await it.check("claude");
  assert.equal((await it.way("claude")).blocked?.why, "missing");
  assert.ok("cannot" in await it.lab.soon(it.lab.port().offer(await it.question())));
  assert.deepEqual(it.starts, []);
});

test("a local request with two programs connected reaches only the program named by the person", async t => {
  const it = await computer(t);
  for (const kind of ["codex", "claude"] as const) { await it.check(kind); await it.choose(kind); }
  const request = await it.question();
  await it.lab.send(request);
  await it.lab.pass();
  assert.deepEqual(it.starts, ["/desk/claude"]);
  assert.ok(it.delivered.join("").includes(LINE));
  assert.equal(it.lab.row(request.ask.request)?.state, "answered");
  assert.equal((await it.about("claude")).signIn, "in");
  assert.equal((await it.about("codex")).signIn, "unknown");
});

test("a signed-out answer stays a refusal even with an API route available", async t => {
  const it = await computer(t, "signed-out");
  await it.check("claude");
  await it.choose("claude");
  const request = await it.question();
  await it.lab.send(request);
  await it.lab.pass();
  assert.equal(it.lab.row(request.ask.request)?.why, "signed-out");
  assert.equal((await it.about("claude")).signIn, "out");
  assert.equal((await it.way("claude")).blocked?.why, "signed-out");
  assert.deepEqual(it.starts, ["/desk/claude"]);
});

test("a choice withdrawn between showing the terms and sending invalidates the offer", async t => {
  const it = await computer(t);
  await it.check("claude");
  await it.choose("claude");
  const request = await it.question(), seal = await it.lab.sealed(request);
  await it.lab.soon(it.me.call(disconnectProgram, { kind: "claude" }, it.press()));
  assert.notEqual(await it.lab.soon(it.lab.port().create(request, seal)), null);
  assert.deepEqual(it.starts, []);
});

test("neither another person's request nor a local request denied by access rules starts a program", async t => {
  const it = await computer(t);
  await it.check("claude");
  await it.choose("claude");
  const other = await it.lab.soon(it.lab.port().offer(await it.question("ben")));
  assert.equal("cannot" in other && other.cannot, "not-trusted");
  it.rules.denies = asked => asked.by.agent?.id === "claude";
  const own = await it.lab.soon(it.lab.port().offer(await it.question()));
  assert.equal("cannot" in own && own.cannot, "rule");
  assert.deepEqual(it.starts, []);
});

test("stopping a request through the kernel cancels the active local driver without retrying it", async t => {
  const it = await computer(t, "wait");
  await it.check("claude");
  await it.choose("claude");
  const request = await it.question();
  await it.lab.send(request);
  await it.lab.pass();
  assert.deepEqual(it.starts, ["/desk/claude"]);
  assert.deepEqual(it.stopped, []);
  await it.lab.soon(it.lab.port().stop(request.ask.request));
  await it.lab.pass();
  assert.deepEqual(it.stopped, ["/desk/claude"]);
  assert.equal(it.lab.row(request.ask.request)?.state, "stopped");
});
