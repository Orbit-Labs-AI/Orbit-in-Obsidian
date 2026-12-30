import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  approveReview, checkReview, openAsk, reviews, submitReview, updateReview,
} from "../../../src/contracts/review.ts";
import {
  createMember, members as membersPoint, updateMember, type Members,
} from "../../../src/contracts/identity.ts";
import { fileRegister } from "../../../src/contracts/document.ts";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import { privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { contract, give, implement, Orbit as Kernel, updateSettings, type Draw, type Module, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const note = "Notes/Plan.md", due = "2027-01-12" as const;
const body = "# Plan\n\nReview this.\n";
const needed = new Set(["access", "identity", "review", "inbox", "comment", "detail", "editor", "guard"]);
const guardContract = contract({
  id: "guard", fixed: true, name: { zh: "保护", en: "Guard" }, what: { zh: "保护私有文件。", en: "Keep files private." },
  points: [transferGuard], gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
});
const guardModule = (): Module => ({
  of: guardContract,
  load: async () => ({ default: implement(guardContract, () => ({ gives: { "guard.check": { privacy: () => "shared", excluded: () => false } as unknown as Guard } })) }),
});

async function drive<T>(world: World, work: PromiseLike<T>, span = 1, turns = 300): Promise<T> {
  let done: { readonly value: T } | { readonly error: unknown } | undefined;
  Promise.resolve(work).then(value => { done = { value }; }, error => { done = { error }; });
  for (let turn = 0; turn < turns && !done; turn += 1) await world.run(world.now + span);
  if (!done) throw new Error("work did not finish");
  if ("error" in done) throw done.error;
  return done.value;
}

async function openTeam(t: TestContext, options: { readonly gate?: boolean } = {}) {
  const world = new World(231);
  let release = () => {};
  const opened = new Promise<void>(resolve => { release = resolve; });
  const mods = modules
    .filter(module => needed.has(module.of.id) && !(options.gate && module.of.id === "guard"))
    .map((module): Module => {
      if (module.of.id !== "identity" || !options.gate) return module;
      return { of: module.of, load: async () => { await opened; return module.load(); } };
    });
  if (options.gate) mods.push(guardModule());
  const device = new VaultDevice(world, mods, "gh-ann");
  const base = device.setup.bind(device);
  device.setup = (): Setup => ({ ...base(), workspace: { kind: "team", name: "Harbour" }, language: "en" });
  device.vault.seed(note, body, 1000);
  const orbit = await world.finish(Kernel.open(device.host(), device.modules, device.setup()));
  device.orbit = orbit;
  t.after(() => device.close());
  await drive(world, orbit.caughtUp());
  if (!options.gate) {
    const role = orbit.me.role();
    orbit.setRole("maintainer");
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
    orbit.setRole(role);
  }
  await drive(world, orbit.part("document").start());
  await drive(world, orbit.part("review").start());
  await ready(world, orbit);
  return { world, device, orbit, release };
}

async function ready(world: World, orbit: Orbit) {
  let register: unknown;
  const stop = orbit.me.items(fileRegister, items => { if (items[0]?.code) register = items[0].code; });
  for (let turn = 0; turn < 300 && !register; turn += 1) await world.run(world.now + 1);
  stop();
  assert.ok(register, "document register did not start");
}

async function rosterOf(world: World, orbit: Orbit): Promise<Members> {
  let found: Members | undefined;
  const stop = orbit.me.items(membersPoint, ([item]) => { if (item?.code) found = item.code; });
  for (let turn = 0; turn < 300 && !found; turn += 1) await world.run(world.now + 1);
  stop();
  assert.ok(found, `identity did not start at ${world.now}: ${JSON.stringify(orbit.parts())} ${JSON.stringify(orbit.problems.map(one => [one.where, String(one.error)]))}`);
  return found;
}

async function addMembers(world: World, orbit: Orbit, people: readonly { readonly name: string; readonly username: string }[]) {
  const { out } = await world.finish(orbit.me.call(createMember, { members: people }, { press: orbit.press() }));
  return out.added;
}

async function flush(env: ReturnType<typeof domHost>) {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise(done => setTimeout(done, 5));
    env.flushFrames();
  }
}

async function settle(world: World, env: ReturnType<typeof domHost>) {
  for (let turn = 0; turn < 3; turn += 1) {
    await world.run();
    await flush(env);
  }
}

function mountAsk(t: TestContext, orbit: Orbit, input: unknown) {
  const env = domHost();
  const el = env.dom.document.createElement("div") as unknown as HTMLElement;
  env.dom.document.body.appendChild(el as unknown as Node);
  const stop = new AbortController();
  const stay = orbit.stay(orbit.me, stop.signal);
  const draw = orbit.part("review").living?.handlers.gives?.["review.ask"];
  assert.ok(typeof draw === "function", "review.ask dialog is registered");
  (draw as Draw)({ el, signal: stop.signal, input, title() {}, close() {}, pressed: () => undefined, host: env.host } as never, stay);
  t.after(() => { stop.abort(); el.remove(); env.dispose(); });
  return { env, el };
}

async function options(world: World, env: ReturnType<typeof domHost>, el: HTMLElement): Promise<readonly string[]> {
  const add = el.querySelector<HTMLButtonElement>(".orbit-picker-add");
  assert.ok(add, "the dialog offers a people field");
  add.click();
  await settle(world, env);
  return [...env.dom.document.querySelectorAll<HTMLElement>(".orbit-picker-list-option")].map(option => option.textContent ?? "");
}

test("a team review asks real members with the day and the rule, reaches Bob's inbox with the day, and Ann replaces Carol", {
  tags: ["review.request", "review.several", "review.ask"],
}, async t => {
  const { world, orbit } = await openTeam(t);
  const roster = await rosterOf(world, orbit);
  assert.deepEqual(roster.list().map(member => member.name), []);
  const [, bob, carol, dan] = await addMembers(world, orbit, [
    { name: "Ann", username: "ann" }, { name: "Bob", username: "bob" }, { name: "Carol", username: "carol" }, { name: "Dan", username: "dan" },
  ]);
  assert.ok(bob && carol && dan);
  assert.deepEqual((await rosterOf(world, orbit)).list().map(member => member.name), ["Ann", "Bob", "Carol", "Dan"]);
  const request = { path: note, people: [bob, carol], due, enough: "every" } as const;
  const submitted = await world.finish(orbit.me.call(submitReview, request, { press: orbit.press() }));
  assert.equal(submitted.out.state, "waiting");
  const checked = async () => (await world.finish(orbit.me.call(checkReview, { path: note }))).out;
  const now = await checked();
  assert.equal(now.due, due);
  assert.equal(now.enough, "every");
  assert.equal(now.askedBy?.person, "gh-ann");
  assert.deepEqual(now.turn.toSorted(), [bob, carol].toSorted());
  assert.deepEqual(now.people.map(one => [one.person, one.is]).toSorted(), [[bob, "waiting"], [carol, "waiting"]].toSorted());

  await world.finish(orbit.part("inbox").start());
  const bobInbox = (await world.finish(orbit.as({ person: bob }, "window").call(listWaiting, {}))).out;
  const entry = bobInbox.entries.find(one => one.kind === "review");
  assert.ok(entry, "Bob finds the review in his inbox");
  assert.equal(entry.title, "Plan");
  assert.equal(entry.due, due);
  assert.equal(entry.line, "Due Tue 12 Jan.", "the row names Ann and the question by itself; its excerpt adds only the day");

  const replaced = await world.finish(orbit.me.call(updateReview, { path: note, people: { remove: [carol], add: [dan] } }, { press: orbit.press() }));
  assert.equal(replaced.out.state, "waiting");
  const after = await checked();
  assert.deepEqual(after.turn.toSorted(), [bob, dan].toSorted());
  assert.deepEqual(after.people.map(one => one.person).toSorted(), [bob, dan].toSorted());
  await assert.rejects(world.finish(orbit.as({ person: bob }, "window").call(updateReview, { path: note, due: "2027-01-20" as const }, { press: orbit.press() })), { code: "not-yours" });
});

test("while members load the dialog says so and no unverified name is saved or called unknown", {
  tags: ["review.request", "review.ask"],
}, async t => {
  const { world, orbit, release } = await openTeam(t, { gate: true });
  const { env, el } = mountAsk(t, orbit, { path: note });
  await flush(env);
  assert.match(el.textContent ?? "", /Loading team members/);
  assert.equal(el.querySelector(".orbit-picker-add"), null, "no empty team is offered while the members are loading");
  const submit = (person: string) => drive(world, orbit.me.call(submitReview, { path: note, people: [person], due }, { press: orbit.press() }));
  await assert.rejects(submit("nobody"), { code: "members-unavailable" });
  await assert.rejects(submit("gh-bob"), { code: "members-unavailable" });
  const agent = orbit.as({ person: "gh-ann", agent: { id: "alphaino", session: "s1", model: "local" } }, "agent");
  const askByAgent = () => drive(world, agent.call(submitReview, { path: note, people: ["nobody"] }));
  await assert.rejects(askByAgent(), { code: "members-unavailable" });
  assert.equal([...orbit.me.all(reviews)].length, 0);
  release();
  await rosterOf(world, orbit);
  await settle(world, env);
  assert.doesNotMatch(el.textContent ?? "", /Loading team members/);
  assert.ok(el.querySelector(".orbit-picker-add"), "the dialog offers the members once they are loaded");
  const [bob] = await addMembers(world, orbit, [{ name: "Bob", username: "bob" }]);
  await settle(world, env);
  assert.ok((await options(world, env, el)).some(text => text.includes("Bob")));
  env.pressKey("Escape");
  await settle(world, env);
  await assert.rejects(submit("nobody"), { code: "unknown-person" });
  await assert.rejects(askByAgent(), { code: "unknown-person" });
  assert.ok(bob);
  const submitted = await submit(bob);
  assert.deepEqual(orbit.me.get(reviews, submitted.out.review)!.asked, [bob]);
  await world.finish(orbit.me.call(updateMember, { person: bob, left: true }, { press: orbit.press() }));
  await settle(world, env);
  assert.equal((await options(world, env, el)).some(text => text.includes("Bob")), false, "who has left is not offered");
});

test("a person who left and an unknown name are refused, and one who has answered keeps his name after leaving", {
  tags: ["review.request", "review.new-reviewer", "review.ask"],
}, async t => {
  const { world, orbit } = await openTeam(t);
  await rosterOf(world, orbit);
  const [bob, carol, erin] = await addMembers(world, orbit, [
    { name: "Bob", username: "bob" }, { name: "Carol", username: "carol" }, { name: "Erin", username: "erin" },
  ]);
  assert.ok(bob && carol && erin);
  await world.finish(orbit.me.call(updateMember, { person: erin, left: true }, { press: orbit.press() }));
  const submit = (people: readonly string[]) => {
    const request = { path: note, people, enough: "every" } as const;
    return world.finish(orbit.me.call(submitReview, request, { press: orbit.press() }));
  };
  await assert.rejects(submit([erin]), { code: "unknown-person" });
  await assert.rejects(submit(["nobody"]), { code: "unknown-person" });
  assert.equal([...orbit.me.all(reviews)].length, 0);
  const { version } = (await submit([bob, carol])).out;
  await world.finish(orbit.as({ person: carol }, "window").call(approveReview, { path: note, version }, { press: orbit.press() }));
  await world.finish(orbit.me.call(updateMember, { person: carol, left: true }, { press: orbit.press() }));
  const now = (await world.finish(orbit.me.call(checkReview, { path: note }))).out;
  assert.deepEqual(now.turn, [bob]);
  assert.deepEqual(now.people.filter(one => one.person === carol).map(one => one.is), ["approved"]);
  const { env, el } = mountAsk(t, orbit, { path: note });
  await settle(world, env);
  const shown = await options(world, env, el);
  assert.ok(shown.some(text => text.includes("Bob")));
  const kept = shown.find(text => text.includes("Carol"));
  assert.ok(kept, "a member who answered keeps his name in the dialog");
  assert.match(kept, /Left the team/);
  assert.equal(shown.some(text => text.includes("Erin")), false, "a member who has left without answering is not offered");
});

test("alone nothing changes: the dialog has no people and a review asks nobody", {
  tags: ["review.ask", "review.request"],
}, async t => {
  const world = new World(233);
  const mods = modules.filter(module => needed.has(module.of.id));
  const device = new VaultDevice(world, mods, "ann");
  device.vault.seed(note, body, 1000);
  const orbit = await device.open();
  t.after(() => device.close());
  await drive(world, orbit.part("review").start());
  await ready(world, orbit);
  assert.equal(orbit.me.may(openAsk, { path: note }).yes, false);
  const { env, el } = mountAsk(t, orbit, { path: note });
  await settle(world, env);
  const shown = await options(world, env, el);
  assert.deepEqual(shown, []);
  const submitted = await world.finish(orbit.me.call(submitReview, { path: note }, { press: orbit.press() }));
  assert.equal(submitted.out.state, "waiting");
  const now = (await world.finish(orbit.me.call(checkReview, { path: note }))).out;
  assert.deepEqual(now.people, []);
  assert.deepEqual(now.turn, []);
});

test("the ask dialog leaves out me on new or reopen and the asker when updating a running review", { tags: ["review.ask", "review.request"] }, async t => {
  await t.test("new and reopen do not offer me", async t => {
    const { world, orbit } = await openTeam(t);
    await rosterOf(world, orbit);
    const [ann, bob] = await addMembers(world, orbit, [{ name: "Ann", username: "ann" }, { name: "Bob", username: "bob" }]);
    assert.ok(ann && bob);
    const fresh = mountAsk(t, orbit, { path: note });
    await settle(world, fresh.env);
    const freshOpts = await options(world, fresh.env, fresh.el);
    assert.ok(!freshOpts.some(text => text.includes("Ann")), "new dialog does not offer me");
    assert.ok(freshOpts.some(text => text.includes("Bob")));

    const { out: { version } } = await world.finish(orbit.me.call(submitReview, { path: note, people: [bob] }, { press: orbit.press() }));
    await world.finish(orbit.as({ person: bob }, "window").call(approveReview, { path: note, version }, { press: orbit.press() }));
    const reopened = mountAsk(t, orbit, { path: note });
    await settle(world, reopened.env);
    const reopenOpts = await options(world, reopened.env, reopened.el);
    assert.ok(!reopenOpts.some(text => text.includes("Ann")), "reopen dialog does not offer me");
    assert.ok(reopenOpts.some(text => text.includes("Bob")));
  });
  await t.test("update leaves out the asker and not someone else", async t => {
    const { world, orbit } = await openTeam(t);
    await rosterOf(world, orbit);
    const [, bob, carol] = await addMembers(world, orbit, [{ name: "Ann", username: "ann" }, { name: "Bob", username: "bob" }, { name: "Carol", username: "carol" }]);
    assert.ok(bob && carol);
    await world.finish(orbit.as({ person: bob }, "window").call(submitReview, { path: note, people: [carol] }, { press: orbit.press() }));
    const updating = mountAsk(t, orbit, { path: note });
    await settle(world, updating.env);
    const updateOpts = await options(world, updating.env, updating.el);
    assert.ok(!updateOpts.some(text => text.includes("Bob")), "update dialog does not offer the round's asker");
    assert.ok(updateOpts.some(text => text.includes("Ann")), "update dialog still offers someone who did not ask");
  });
});
