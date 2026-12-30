import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { LINE } from "../alphaino/harbour.ts";
import { begun, desk, gone, type Desk } from "./program-lab.ts";

async function antigravity(t: Parameters<typeof desk>[0], options?: Parameters<typeof desk>[1]): Promise<Desk> {
  const at = await desk(t, options);
  await at.install("agy");
  await at.check();
  await at.connect("agy");
  return at;
}
/** The last thing that the stand-in noted under this name. */
const found = (at: Desk, name: string): unknown => at.seen().map(one => new Map<string, unknown>(Object.entries(one))).findLast(one => one.has(name))?.get(name);

test("Antigravity answers over ACP from a folder of its own, with no files, terminal or servers offered to it", { tags: ["agent.programs"] }, async t => {
  const at = await antigravity(t), about = await at.about("agy");
  assert.equal(about.bounds, "unbounded-own");
  assert.match(about.notice.says.en, /go to Google/);
  assert.match(about.notice.says.en, /may read other files on this computer/);
  const request = await at.ask("agy", "asked");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay\./);
  const start = at.seen().find(one => one.pid !== undefined)!, input = String(found(at, "input"));
  assert.deepEqual(start.args, ["acp", "--sandbox", "--disable-telemetry"]);
  assert.deepEqual(start.beside, []);
  assert.equal(existsSync(start.cwd!), false);
  assert.deepEqual(found(at, "offers"), { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.deepEqual(found(at, "opened"), { cwd: start.cwd, mcpServers: [] });
  assert.ok(input.includes(LINE) && input.includes(request.ask.words));
  assert.equal(at.orbit.me.get(requests, request.ask.request)!.cost!.inputTokens, 60);
  assert.ok(await gone(start.pid!));
});

test("every file, terminal and permission that it asks for is refused, and only its last message is the answer", { tags: ["agent.programs", "agent.approval"] }, async t => {
  const at = await antigravity(t);
  at.acts("tools");
  const request = await at.ask("agy", "wants");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.deepEqual(found(at, "refused"), [-32601, -32601, { outcome: "selected", optionId: "no" }, { outcome: "cancelled" }]);
  assert.match(at.note, /Nine boats pay\./);
  assert.doesNotMatch(at.note, /I will look at the folder/);
});

test("what it replays from before the question or from another conversation is no answer", { tags: ["agent.programs"] }, async t => {
  const at = await antigravity(t);
  at.acts("replays");
  const request = await at.ask("agy", "replays");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.equal(at.answer(request)?.text ?? "", "");
  assert.doesNotMatch(at.note, /An old answer|another conversation/);
});

test("a way of working that acts without asking is switched off, and the program is stopped where it can't be", { tags: ["agent.programs"] }, async t => {
  const at = await antigravity(t);
  for (const [act, over] of [["auto", ["answered", null]], ["only-auto", ["failed", "tools"]]] as const) {
    at.acts(act);
    const request = await at.ask("agy", act);
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), over);
  }
  assert.equal(found(at, "mode"), "default");
  assert.equal(at.seen().filter(one => one.input !== undefined).length, 1);
});

test("each end that ACP knows has its own reason", { tags: ["agent.programs", "agent.progress"] }, async t => {
  const at = await antigravity(t);
  for (const [act, why] of [["signed-out", "signed-out"], ["newer", "program"], ["long", "cut"], ["refuses", "refused"], ["many", "steps"], ["breaks", "program"]] as const) {
    at.acts(act);
    const request = await at.ask("agy", act);
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), ["failed", why], act);
    if (act === "signed-out") assert.equal((await at.about("agy")).signIn, "out");
  }
  assert.equal(at.seen().filter(one => one.input !== undefined).length, 4);
});

test("Stop cancels the turn before the program is ended", { tags: ["agent.programs", "agent.stop"] }, async t => {
  const at = await antigravity(t);
  at.acts("hangs");
  const request = await at.ask("agy", "stop");
  assert.equal(await at.sends(request), null);
  const pid = await begun(at);
  await at.real(at.port().stop(request.ask.request));
  assert.deepEqual(await at.over(request), ["stopped", null]);
  await at.pass(1_000);
  assert.ok(await gone(pid));
  assert.equal(found(at, "cancelled"), "s-1");
});

test("in a team its answer waits, because it could have read more than it was given", { tags: ["agent.programs", "agent.answer-in-note"] }, async t => {
  const at = await antigravity(t, { isTeam: true }), request = await at.ask("agy", "team");
  assert.equal(await at.sends(request), null);
  await at.over(request);
  assert.deepEqual([at.answer(request)!.state, at.answer(request)!.why], ["kept", "private"]);
  assert.doesNotMatch(at.note, /Nine boats pay\./);
});

test("the models and thinking levels that Antigravity names can be chosen from then on", { tags: ["agent.programs"] }, async t => {
  const at = await antigravity(t), names = async () => (await at.about("agy")).models.map(({ model, name, levels }) => [model, name, levels.join(" ")]);
  assert.deepEqual(await names(), [["default", "Antigravity", ""]]);
  at.acts("names");
  const first = await at.ask("agy", "first");
  assert.equal(await at.sends(first), null);
  assert.deepEqual(await at.over(first), ["answered", null]);
  const known = [["default", "Antigravity", "medium high"], ["neon", "Gemini Neon", "medium high"], ["helium", "Gemini Helium", "medium high"]];
  assert.deepEqual(await names(), known);
  await at.check();
  assert.deepEqual(await names(), known);

  const asked = () => at.seen().filter(one => one.input !== undefined).length;
  for (const [act, key, wish, over, sent] of [
    ["names", "chosen", { model: "helium", thinking: null }, ["answered", null], 1],
    ["names", "level", { model: "helium", thinking: "high" }, ["failed", "level"], 0],
    ["fewer", "gone", { model: "helium", thinking: null }, ["failed", "gone"], 0],
  ] as const) {
    at.acts(act);
    const before = asked(), request = await at.ask("agy", key, { wish });
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), over);
    assert.equal(asked() - before, sent);
  }
  assert.deepEqual(found(at, "chosen"), { model: "helium", effort: "medium" });
});
