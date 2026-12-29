import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  getIdentity,
  identityModule,
  identityChanged,
  known,
  linkRecords,
  listAgents,
  renewDevice,
  unlinkRecords,
  update,
  updateAgent,
} from "../../../src/contracts/identity.ts";
import { oldName, readOldAuthors } from "../../../src/modules/identity/rules.ts";
import { contract, implement, offer, questions, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Seat } from "./seats.ts";

for (const change of ["update", "link", "unlink"] as const) {
  test(`an agent can ${change} a name without asking, and the person's Undo restores the exact attribution without granting rights`, { tags: ["identity.alias", "identity.writer"] }, async t => {
    const { host, win, dispose } = domHost();
    const ui = { host, here: host.home, stay: (signal: AbortSignal) => mac.orbit.stay(mac.orbit.me, signal) } as Screens;
    const mac: Seat = await Seat.at("Mac", { called: "Ada", services: [offer(screens, ui)] });
    t.after(async () => { await mac.orbit.close(); dispose(); });
    const agent = mac.orbit.as({ person: mac.person, agent: { id: "alphaino" } }, "agent");
    const source = oldName("personal/comments", "me"), [by] = readOldAuthors({ edition: "personal", authors: ["me"] });
    const wrote = { by: by!, device: null, old: { from: "personal/comments" } };
    if (change === "unlink") await mac.press(linkRecords, { source });
    const before = () => {
      const { called, name } = mac.identity.here();
      return [called, name, mac.orbit.me.get(known, source)?.answer ?? null, mac.identity.byline(wrote).you, mac.identity.author(wrote)];
    };
    const was = before();
    const read = mac.orbit.me.get(known, change === "update" ? mac.host.key! : source);
    const edit = (expect = false) => {
      const options = read && expect ? { expect: read.$.revision } : {};
      return change === "update" ? agent.call(update, { called: "Lin", device: "Desk" }, options)
        : agent.call(change === "link" ? linkRecords : unlinkRecords, { source }, options);
    };
    if (read) await assert.rejects(Promise.resolve(edit()), { code: "unseen" });
    await edit(true);
    await mac.rest();
    assert.deepEqual(mac.orbit.problems, []);
    assert.deepEqual(before(), change === "update" ? ["Lin", "Desk", null, false, null] : ["Ada", "Mac", change === "link" ? "words" : "no", change === "link", null]);
    assert.deepEqual([...mac.orbit.me.all(questions)], []);
    const actions = [...win.document.querySelectorAll("button")].filter(button => button.textContent?.trim() === "Undo");
    assert.equal(actions.length, 1, win.document.body.textContent!);
    actions[0]!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    await mac.rest();
    assert.deepEqual(before(), was);
    assert.deepEqual(mac.orbit.problems, []);
  });
}

test("step 1: one person on one device takes over host person ID, credits records, and refuses rights on old stamps", async t => {
  const mac = await Seat.at("Mac", { called: "Ada", language: "en" });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });

  const info = mac.identity.here();
  assert.equal(info.person, mac.person);
  assert.equal(info.device, mac.host.id);
  assert.equal(info.key, mac.host.key);
  assert.equal(info.name, "Mac");
  assert.equal(info.called, "Ada");
  assert.equal(info.waiting, 0);
  assert.deepEqual((await mac.devices()).map(row => row.is), ["this"]);
  assert.deepEqual(mac.identity.mine(), [mac.person]);

  const ownStamp = { by: { person: mac.person }, device: mac.host.id };
  assert.equal(mac.identity.author(ownStamp), mac.person);
  assert.equal(mac.identity.who(mac.person, { device: mac.host.id }), mac.person);
  assert.deepEqual(mac.identity.byline(ownStamp), {
    you: true,
    name: "Ada",
    person: mac.person,
    agent: null,
    sure: "known",
  });

  const mismatchedStamp = { by: { person: "gh-stranger" }, device: mac.host.id };
  assert.equal(mac.identity.author(mismatchedStamp), null);
  assert.equal(mac.identity.byline(mismatchedStamp).you, false);
  assert.equal(mac.identity.byline(mismatchedStamp).person, null);
  assert.equal(mac.identity.byline(mismatchedStamp).name, "");

  const imported = { by: { person: mac.person }, device: mac.host.id, old: { from: "team/comments" } };
  assert.equal(mac.identity.author(imported), null);
  assert.equal(mac.identity.who(mac.person, { device: mac.host.id, old: { from: "team/comments" } }), null);

  const [oldPersonalMe] = readOldAuthors({ edition: "personal", authors: ["me"] });
  const [oldPersonalAnn] = readOldAuthors({ edition: "personal", authors: ["Ann"] });
  const [oldTeamBob] = readOldAuthors({ edition: "team", authors: ["agent", "Bob"], agent: { harness: "Pi+", model: "M" } });
  const oldMeLine = mac.identity.byline({ by: oldPersonalMe!, device: null, old: { from: "personal/comments" } });
  assert.deepEqual(oldMeLine, { you: false, name: "Earlier Personal version", person: null, agent: null, sure: "as-written" });
  const oldAnnLine = mac.identity.byline({ by: oldPersonalAnn!, device: null, old: { from: "personal/comments" } });
  assert.equal(oldAnnLine.name, "Ann");
  const oldBobLine = mac.identity.byline({ by: oldTeamBob!, device: null, old: { from: "team/comments" } });
  assert.equal(oldBobLine.name, "bob");
  assert.deepEqual(oldBobLine.agent, { name: "Pi+", model: "M", mine: false });

  await mac.press(linkRecords, { source: oldName("personal/comments", "me") });
  assert.equal(mac.identity.byline({ by: oldPersonalMe!, device: null, old: { from: "personal/comments" } }).you, true);
  assert.equal(mac.identity.author({ by: oldPersonalMe!, device: null, old: { from: "personal/comments" } }), null);
  assert.equal((await mac.devices()).some(row => row.source.startsWith("old:")), false);
  await mac.press(unlinkRecords, { source: oldName("personal/comments", "me") });
  assert.equal(mac.identity.byline({ by: oldPersonalMe!, device: null, old: { from: "personal/comments" } }).you, false);
});

test("step 2: local agents have display names on day one, rename cleanly, and stay separate from remote agents", { tags: ["identity.agents"] }, async t => {
  const mac = await Seat.at("Mac", { called: "Ada", language: "en" });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });

  assert.deepEqual(mac.identity.localAgents(), [{ id: "alphaino", name: "AlphainO", answers: false }]);
  assert.deepEqual((await mac.orbit.me.call(getIdentity, {})).out.agents, [{ id: "alphaino", name: "AlphainO", answers: false }]);
  assert.deepEqual((await mac.orbit.me.call(listAgents, {})).out, []);

  const dayOneAgent = mac.identity.byline({ by: { person: mac.person, agent: { id: "alphaino", model: "Opus 5.6" } }, device: mac.host.id });
  assert.deepEqual(dayOneAgent, {
    you: false,
    name: "Ada",
    person: mac.person,
    agent: { name: "AlphainO", model: "Opus 5.6", mine: true },
    sure: "known",
  });

  await mac.press(updateAgent, { agent: "alphaino", name: "My Custom AlphainO", answers: true });
  assert.deepEqual(mac.identity.localAgents(), [{ id: "alphaino", name: "My Custom AlphainO", answers: true }]);
  assert.equal(mac.identity.answers("alphaino"), true);
  assert.deepEqual((await mac.orbit.me.call(listAgents, {})).out, []);

  const renamedAgent = mac.identity.byline({ by: { person: mac.person, agent: { id: "alphaino" } }, device: mac.host.id });
  assert.equal(renamedAgent.agent?.name, "My Custom AlphainO");
  assert.equal(renamedAgent.agent?.mine, true);

  await mac.press(updateAgent, { agent: "claude", name: "Claude Code", answers: false });
  assert.deepEqual(mac.identity.localAgents(), [
    { id: "alphaino", name: "My Custom AlphainO", answers: true },
    { id: "claude", name: "Claude Code", answers: false },
  ]);
  assert.equal(
    mac.identity.byline({ by: { person: mac.person, agent: { id: "claude" } }, device: mac.host.id }).agent?.name,
    "Claude Code",
  );
});

test("writes immediately after open succeed and identical updates do not churn card number", { tags: ["identity.devices"] }, async t => {
  const mac = await Seat.at("Mac", { called: "Ada", language: "en" });
  await mac.orbit.close();
  await mac.open({ settle: false });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });

  await mac.press(update, { called: "Lin", device: "Mac" });
  assert.equal(mac.identity.here().called, "Lin");

  let updates = 0;
  mac.orbit.me.on(identityChanged, () => { updates += 1; });
  await mac.press(update, { called: "Lin", device: "Mac" });
  assert.equal(updates, 0);
});

test("unsigned device works without a key, shows no fabricated comparison code, returns no remote places, and renews without looping", { tags: ["identity.devices", "identity.trust"] }, async t => {
  const phone = await Seat.at("iPhone", { form: "phone", unsigned: true, called: "Ada" });
  t.after(async () => {
    assert.deepEqual(phone.orbit.problems, []);
    await phone.orbit.close();
  });

  const info = phone.identity.here();
  assert.equal(info.key, null);
  assert.equal(info.code, null);
  assert.equal(info.person, phone.person);
  assert.deepEqual(phone.identity.places(), []);

  const rows = await phone.devices();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.is, "this");
  assert.equal(rows[0]!.code, null);
  assert.equal(rows[0]!.source, `unsigned:${phone.host.id}`);

  assert.equal(phone.identity.author({ by: { person: phone.person }, device: phone.host.id }), phone.person);
  assert.equal(
    phone.identity.byline({ by: { person: phone.person, agent: { id: "alphaino" } }, device: phone.host.id }).agent?.name,
    "AlphainO",
  );

  const firstId = phone.host.id;
  await phone.press(renewDevice, { before: "me" });
  assert.equal(phone.renewCalls.length, 1);
  assert.notEqual(phone.host.id, firstId);

  await phone.restart();
  assert.equal(phone.renewCalls.length, 1);
  await phone.restart();
  assert.equal(phone.renewCalls.length, 1);
});

test("writes recheck live device identity instead of relying on cached status, and retry cleanly after reopen", { tags: ["identity.me"] }, async t => {
  const mac = await Seat.at("Mac", { called: "Ada", language: "en" });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });

  assert.equal(mac.identity.here().called, "Ada");
  assert.equal(mac.identity.here().person, mac.person);

  await mac.host.renew("removed");
  await assert.rejects(mac.press(update, { called: "Stale" }), { code: "over" });

  await mac.restart();
  await mac.press(update, { called: "Lin" });
  assert.equal(mac.identity.here().called, "Lin");
});

test("closing Orbit while an identity write is in flight announces nothing to modules that are already stopping", { tags: ["identity.me"] }, async t => {
  const world = new World(1), gate = Promise.withResolvers<void>();
  let heard = 0;
  const hearer = contract({ id: "hearer", name: { en: "Hearer", zh: "听者" }, needs: [identityModule] });
  const module: Module = { of: hearer, load: async () => ({ default: implement(hearer, context => {
    context.hear(identityChanged, () => { heard += 1; });
    context.defer(() => gate.promise);
    return {};
  }) }) };
  const device = new Device(world, [module, { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }], "me");
  const orbit = await device.open();
  await world.finish(orbit.caughtUp());
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("hearer").start());
  const write = orbit.me.call(update, { called: "Lin", device: "Mac" });
  let written = false;
  void write.then(() => { written = true; }, () => { written = true; });
  for (let i = 0; i < 200 && !written; i++) await world.run(world.now);
  const closing = orbit.close();
  let closed = false;
  void closing.then(() => { closed = true; }, () => { closed = true; });
  await world.run(world.now + 5);
  const during = orbit.problems.map(p => [p.where, String((p.error as Error).message)]);
  gate.resolve();
  for (let i = 0; i < 200 && !closed; i++) await world.run(world.now + 20);
  t.after(() => assert.equal(closed, true));
  assert.deepEqual(during, []);
  assert.equal(heard, 0);
});
