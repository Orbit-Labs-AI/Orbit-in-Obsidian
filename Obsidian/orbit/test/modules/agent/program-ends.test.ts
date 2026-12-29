import assert from "node:assert/strict";
import { test } from "node:test";
import { disconnectProgram, maxMinutes } from "../../../src/contracts/crew.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { begun, gone, isAlive, ready } from "./program-lab.ts";

test("a whole answer counts although the program stays, and then the program is ended", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t);
  for (const kind of ["claude", "codex"] as const) {
    at.acts("lingers", `From ${kind}.`);
    const request = await at.ask(kind, kind);
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), ["answered", null]);
    assert.ok(at.note.includes(`From ${kind}.`));
    assert.ok(await gone(at.seen().findLast(one => one.pid !== undefined)!.pid!));
  }
});

test("every way in which a program fails has its own reason, and nothing is asked twice", { tags: ["agent.programs", "agent.progress"] }, async t => {
  const at = await ready(t);
  for (const [act, claude, codex] of [
    ["signed-out", "signed-out", "signed-out"], ["busy", "rate-limit", "rate-limit"], ["breaks", "program", "program"], ["nonsense", "no-answer", "no-answer"], ["much", "cut", "cut"],
  ] as const) for (const [kind, why] of [["claude", claude], ["codex", codex]] as const) {
    at.acts(act);
    const before = at.starts(), request = await at.ask(kind, `${act}-${kind}`);
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), ["failed", why], `${kind} ${act}`);
    assert.equal(at.starts() - before, 1);
    if (act !== "signed-out") continue;
    const { signIn, says } = await at.about(kind);
    assert.equal(signIn, "out");
    assert.match(says.en, /wasn’t signed in when it was last asked/);
  }
});

test("Claude Code is stopped if it keeps tools of its own", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t);
  at.acts("tools");
  const request = await at.ask("claude", "tools");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["failed", "tools"]);
  assert.equal(at.answer(request), null);
});

test("Stop, a disconnected program, the longest run and leaving Orbit each end the program", { tags: ["agent.programs", "agent.stop", "agent.limits"] }, async t => {
  for (const how of ["stop", "disconnect", "time", "quit"] as const) {
    const at = await ready(t);
    at.acts("hangs");
    if (how === "time") await at.real(at.orbit.me.call(updateSettings, { for: "person", set: { [maxMinutes.id]: 5 } }));
    const request = await at.ask("claude", how);
    assert.equal(await at.sends(request), null);
    const pid = await begun(at);
    assert.ok(isAlive(pid));
    if (how === "stop") await at.real(at.port().stop(request.ask.request));
    else if (how === "disconnect") await at.real(at.orbit.me.call(disconnectProgram, { kind: "claude" }));
    else if (how === "time") { await at.pass(4 * 60_000); assert.ok(isAlive(pid)); await at.pass(61_000); }
    else await at.device.close();
    assert.ok(await gone(pid), how);
    if (how === "quit") continue;
    assert.deepEqual(await at.over(request), { stop: ["stopped", null], disconnect: ["failed", "changed"], time: ["failed", "time"] }[how]);
  }
});
