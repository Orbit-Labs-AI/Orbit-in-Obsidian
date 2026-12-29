import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { authModule, listWays, otherWays } from "../../../src/contracts/auth.ts";
import { connectProgram, crewRefusals, disconnectProgram, programsHere, scanPrograms, type ProgramKind } from "../../../src/contracts/crew.ts";
import { contract, give, implement } from "../../../src/kernel/index.ts";
import { begun, desk, gone, refusedAs, type Desk } from "../agent/program-lab.ts";

test("one list carries an explanation and a single applicable action for each way to connect", { tags: ["auth.ways"] }, () => {
  const name = { en: "Codex", zh: "Codex" }, says = { en: "Check whether Codex is installed.", zh: "检查是否安装了 Codex。" };
  const way = { provider: "openai", providerName: "OpenAI", method: "program", name, says, act: "check", blocked: null };
  const accepts = (row: unknown) => listWays.output.check({ ways: [row], blocked: null }).ok;
  for (const act of ["check", "open", "choose", "none"]) strictEqual(accepts({ ...way, act, key: "codex", notice: { id: "terms", says } }), true, act);
  strictEqual(accepts({ ...way, notice: { id: "terms" } }), false);
  for (const method of ["server", "api-key"]) strictEqual(accepts({ ...way, method, act: "connect" }), true, method);
  strictEqual(accepts({ ...way, act: "log-in" }), false);
  strictEqual(accepts({ ...way, says: { en: says.en } }), false);
});

const auth = { of: authModule, load: () => import("../../../src/modules/auth/index.ts") };

test("only the agent module can put a program and its consent notice in the list", { tags: ["auth.ways", "agent.programs"] }, async t => {
  const name = { zh: "替身", en: "Stand-in" };
  const of = contract({ id: "standin", name, what: name, gives: [
    give(programsHere, { id: "standin.programs", feature: "auth.ways", data: {} }),
    give(otherWays, { id: "standin.ways", feature: "auth.ways", data: {} }),
  ] });
  const part = { of, load: async () => ({ default: implement(of, () => ({ gives: {
    "standin.programs": { list() { throw new Error("only the agent may supply a program"); } },
    "standin.ways": () => [{ provider: "openai", providerName: "OpenAI", key: "codex", method: "program", name, says: name, act: "choose", notice: { id: "other", says: name }, blocked: null }],
  } })) }) };
  const it = await desk(t, { more: [part, auth] });
  const rows = (await ways(it)).filter(one => one.key === "codex");
  deepStrictEqual(rows.map(one => [one.act, one.notice]), [["check", undefined]]);
  strictEqual(it.seen().length, 0);
});

const ways = async (it: Desk) => (await it.real(it.orbit.me.call(listWays, {}))).out.ways;
const way = async (it: Desk, key: string) => {
  const row = (await ways(it)).find(one => one.method === "program" && one.key === key);
  ok(row, key);
  return row;
};
const check = async (it: Desk, kind: ProgramKind) => {
  strictEqual((await way(it, kind)).act, "check");
  await it.real(it.orbit.me.call(scanPrograms, { kinds: [kind] }, { press: it.orbit.press() }));
};
const choose = async (it: Desk, kind: ProgramKind) => {
  const row = await way(it, kind);
  strictEqual(row.act, "choose");
  ok(row.notice);
  deepStrictEqual(row.notice, (await it.about(kind)).notice);
  await it.real(it.orbit.me.call(connectProgram, { kind, notice: row.notice.id }, { press: it.orbit.press() }));
};

test("a program uses its own sign-in; looking never starts one or discloses its executable, and browser login stays closed", { tags: ["auth.ways", "agent.programs"] }, async t => {
  const it = await desk(t, { more: [auth] });
  await it.install("claude", "codex", "agy", "pi");
  const first = await ways(it);
  for (const [kind, provider] of [["claude", "anthropic"], ["codex", "openai"], ["agy", "google"]] as const) {
    const row = await way(it, kind);
    deepStrictEqual([row.provider, row.act, row.notice], [provider, "check", undefined]);
    strictEqual(first.find(one => one.provider === provider && one.method === "plan")?.act, "none");
  }
  for (const key of ["gemini", "kimi"]) {
    const row = await way(it, key);
    deepStrictEqual([row.act, row.blocked?.why], ["none", "no-driver"]);
  }
  strictEqual(it.seen().length, 0);
  await rejects(it.real(it.orbit.me.call(scanPrograms, { kinds: ["codex"] })), refusedAs("person-only"));
  strictEqual(it.seen().length, 0);
  await check(it, "codex");
  strictEqual((await way(it, "claude")).act, "check");
  strictEqual(JSON.stringify(await ways(it)).includes(it.dir), false);
  strictEqual(it.seen().length, 1);
  await rejects(it.real(it.orbit.me.call(connectProgram, { kind: "codex", notice: "stale" }, { press: it.orbit.press() })), refusedAs("notice-changed"));
  await choose(it, "codex");
  const selected = await way(it, "codex");
  deepStrictEqual([selected.act, selected.says, (await it.about("codex")).signIn], ["none", (await it.about("codex")).says, "unknown"]);
  strictEqual(it.starts(), 0);
  const request = await it.ask("codex", "from-program");
  await it.sends(request);
  deepStrictEqual(await it.over(request), ["answered", null]);
  match(it.note, /Nine boats pay\./);
  strictEqual((await it.about("codex")).signIn, "in");
  strictEqual(it.starts(), 1);
  await it.real(it.orbit.me.call(disconnectProgram, { kind: "codex" }, { press: it.orbit.press() }));
  strictEqual((await way(it, "codex")).act, "choose");
  deepStrictEqual(await it.sends(await it.ask("codex", "revoked")), { cannot: "unavailable", says: (await way(it, "codex")).says });
  strictEqual(it.starts(), 1);
  strictEqual(it.workers.started.length, 0);
  for (const kind of ["agy", "pi"] as const) {
    await check(it, kind);
    await choose(it, kind);
    strictEqual((await it.about(kind)).connected, true);
  }
  strictEqual((await way(it, "pi")).providerName, "Pi");
  strictEqual(it.starts(), 1);
});

test("a missing or changed program must be checked again, and a signed-out program never falls back to a paid route", { tags: ["auth.ways", "agent.programs"] }, async t => {
  const it = await desk(t, { more: [auth] });
  await it.places(join(it.dir, "claude.mjs"));
  await check(it, "claude");
  strictEqual((await way(it, "claude")).blocked?.why, "missing");
  await it.install("claude");
  await check(it, "claude");
  await choose(it, "claude");
  it.acts("signed-out");
  const request = await it.ask("claude", "signed-out");
  await it.sends(request);
  strictEqual((await it.over(request))[1], "signed-out");
  const out = await way(it, "claude");
  deepStrictEqual([out.act, out.blocked?.why, out.says], ["none", "signed-out", (await it.about("claude")).says]);
  await it.places(join(it.dir, "changed", "claude.mjs"));
  strictEqual((await way(it, "claude")).act, "check");
  deepStrictEqual(await it.sends(await it.ask("claude", "changed")), { cannot: "unavailable", says: (await way(it, "claude")).says });
  deepStrictEqual([it.starts(), it.workers.started.length], [1, 0]);
});

test("a program selected from the list stops with its request", { tags: ["auth.ways", "agent.programs", "agent.stop"] }, async t => {
  const it = await desk(t, { more: [auth] });
  await it.install("claude");
  await check(it, "claude");
  await choose(it, "claude");
  it.acts("hangs");
  const request = await it.ask("claude", "to-stop");
  await it.sends(request);
  const pid = await begun(it);
  await it.real(it.port().stop(request.ask.request));
  ok(await gone(pid));
  strictEqual((await it.over(request))[0], "stopped");
  strictEqual(it.starts(), 1);
});

test("on a device without program access the computer alternative has no local action", { tags: ["auth.ways", "agent.programs"] }, async t => {
  const it = await desk(t, { more: [auth], onComputer: false });
  const row = await way(it, "claude");
  deepStrictEqual([row.act, row.blocked?.why, row.says], ["none", "desktop-only", crewRefusals["desktop-only"]]);
  for (const key of ["gemini", "kimi"]) strictEqual((await way(it, key)).blocked?.why, "no-driver");
  strictEqual(it.seen().length, 0);
});
