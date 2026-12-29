import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { groups, identityLink, identityModule, invite, join, known, linkRecords, memberFolders, members, people, removeDevice, trustDevice, type Members } from "../../../src/contracts/identity.ts";
import { Orbit, undo } from "../../../src/kernel/index.ts";
import { available } from "../../../src/modules/identity/team/devices/devices.ts";
import { screens } from "../../../src/ui/host.ts";
import { readLink, registerLinks } from "../../../src/ui/shell/links.ts";
import { review } from "./review.ts";
import { meet, Seat } from "./seats.ts";

async function seat(t: TestContext, name: string, team = true) {
  const at = await Seat.at(name, { team });
  t.after(async () => {
    await at.orbit.close();
    assert.deepEqual(at.orbit.problems.map(p => p.where), []);
  });
  let roster: Members | undefined;
  const off = at.orbit.me.items(members, list => { roster = list[0]?.code; });
  await at.rest();
  off();
  if (team) assert.ok(roster);
  return Object.assign(at, { roster });
}

test("a colleague's entry stays theirs on another device even after that device is recognised, then removed", { tags: ["identity.join"] }, async t => {
  const lin = await seat(t, "iPad"), ada = await seat(t, "Mac");
  await lin.press(join, { name: "Lin" });
  await meet(lin, ada);
  const choice = { name: "Lin", as: lin.person }, key = lin.host.key!;
  const refused = async () => {
    await assert.rejects(ada.press(join, choice), { code: "joined-elsewhere" });
    assert.deepEqual(ada.identity.mine(), [ada.person]);
  };
  await refused();
  await ada.press(trustDevice, { key, person: lin.person });
  await refused();
  await ada.press(removeDevice, { key });
  await refused();
  const agent = ada.orbit.as({ person: ada.person, agent: { id: "bot" } }, "agent");
  await assert.rejects(Promise.resolve(agent.call(join, choice)), { code: "person-only" });
  assert.deepEqual(ada.orbit.me.get(people, lin.person)?.ids, [lin.person]);
});

test("explicitly linking earlier writing allows a join, but undo removes the joined ID even after restart", { tags: ["identity.join"] }, async t => {
  const old = await seat(t, "Laptop"), fresh = await seat(t, "Tablet");
  await old.press(join, { name: "Lin" });
  await meet(old, fresh);
  await fresh.press(linkRecords, { source: old.host.key! });
  assert.deepEqual(fresh.identity.mine(), [fresh.person]);
  const { act } = await fresh.orbit.me.call(join, { name: "Lin", as: old.person }, { press: fresh.orbit.press() });
  await fresh.rest();
  assert.ok(fresh.identity.mine().includes(old.person));
  await fresh.press(undo, { act: act! });
  await fresh.restart();
  assert.deepEqual(fresh.identity.mine(), [fresh.person]);
  assert.equal(fresh.identity.owner(old.host.key!), null);
});

test("two people named Bob keep separate entries and separate membership after a later sync", { tags: ["identity.join"] }, async t => {
  const left = await seat(t, "A"), right = await seat(t, "B");
  for (const one of [left, right]) await one.press(join, { name: "Bob" });
  await meet(left, right);
  for (const one of [left, right]) {
    const bobs = one.roster!.list().filter(row => row.name === "Bob");
    assert.deepEqual(bobs.map(row => row.key).sort(), [left.person, right.person].sort());
    assert.deepEqual(bobs.filter(row => row.me).map(row => row.key), [one.person]);
    assert.deepEqual(one.identity.mine(), [one.person]);
  }
});

test("neither an unconfirmed nor a removed tablet can replace a confirmed name", { tags: ["identity.members", "identity.join"] }, async t => {
  const seen: unknown[] = [];
  for (const state of ["unconfirmed", "removed"]) {
    const bob = await seat(t, "Computer"), reader = await seat(t, "Reader"), pad = await seat(t, "Tablet");
    await bob.press(join, { name: "Bob" });
    await meet(bob, reader, pad);
    await reader.press(trustDevice, { key: bob.host.key!, person: bob.person });
    if (state === "removed") {
      await reader.press(trustDevice, { key: pad.host.key!, person: bob.person });
      await reader.press(removeDevice, { key: pad.host.key! });
    }
    await pad.press(trustDevice, { key: bob.host.key! });
    await pad.press(join, { as: bob.person, name: "Sam" });
    await meet(pad, reader);
    assert.deepEqual(reader.identity.mine(), [reader.person]);
    assert.equal(reader.orbit.me.get(known, bob.host.key!)?.card?.called, "Bob");
    const confirmed = reader.roster!.of(bob.person), disputed = reader.roster!.of(pad.person);
    seen.push([state, confirmed?.stands, confirmed?.name, disputed?.stands]);
  }
  assert.deepEqual(seen, [["unconfirmed", "confirmed", "Bob", "disputed"], ["removed", "confirmed", "Bob", "disputed"]]);
});

test("a confirmed computer does not sign a shared name change made by a tablet it never confirmed", { tags: ["identity.members", "identity.join"] }, async t => {
  const bob = await seat(t, "Computer"), pad = await seat(t, "Tablet"), reader = await seat(t, "Reader");
  await bob.press(join, { name: "Bob" });
  await meet(bob, pad, reader);
  await reader.press(trustDevice, { key: bob.host.key!, person: bob.person });
  await pad.press(trustDevice, { key: bob.host.key! });
  await pad.press(join, { as: bob.person, name: "Sam" });
  await meet(bob, pad, reader);
  assert.equal(bob.orbit.me.get(people, bob.person)?.name, "Sam");
  assert.equal(bob.identity.here().called, "Bob");
  assert.equal(reader.orbit.me.get(known, bob.host.key!)?.card?.called, "Bob");
  assert.equal(reader.roster!.of(bob.person)?.name, "Bob");
  await bob.press(join, { name: "Robert" });
  await meet(bob, reader);
  assert.equal(reader.roster!.of(bob.person)?.name, "Robert");
});

test("an invite opens only the named vault's review, with nothing checked, even on replay or a changed key", { tags: ["identity.invite"] }, async t => {
  const lin = await seat(t, "iPad");
  await lin.press(join, { name: "Lin" });
  const opened: unknown[] = [], told: unknown[] = [];
  const start = Orbit.open;
  t.mock.method(Orbit, "open", (...[host, modules, setup]: Parameters<typeof Orbit.open>) => start(host, modules, {
    ...setup, services: [...setup.services ?? [], [screens, { open: async (_page: unknown, input: unknown) => { opened.push(input); } }]],
  }));
  const ada = await seat(t, "Mac");
  await meet(lin, ada);
  const { address } = (await lin.orbit.me.call(invite, {})).out;
  const fields = Object.fromEntries(new URL(address).searchParams), key = lin.host.key!;
  assert.deepEqual(fields, { open: "identity", source: key, invitedBy: "Lin", vault: "Vault" });
  const handlers = new Map<string, (input: Record<string, string>) => Promise<void>>();
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, input => handler({ action, ...input })); } }, [identityModule], () => ada.orbit, message => told.push(message));
  const open = handlers.get("orbit")!;
  await open({ ...fields, vault: "Other" });
  assert.equal(told.length, 1);
  assert.equal(opened.length, 0);
  for (let i = 0; i < 2; i++) {
    await open(fields);
    const draw = await review(ada, key);
    assert.deepEqual(draw().flatMap(c => c.props.checked ? [c.props.checked.value] : []), [false]);
  }
  const changed = (key.startsWith("A") ? "B" : "A") + key.slice(1);
  await open({ ...fields, source: changed });
  assert.deepEqual(opened, [readLink(identityLink, address), readLink(identityLink, address), { source: changed, invitedBy: "Lin" }]);
  assert.equal((await review(ada, changed))().filter(c => c.props.checked).length, 0);
  assert.equal(await ada.is(lin), "waiting");
  assert.equal(ada.identity.owner(key), null);
});

test("an unchecked colleague invitation names the colleague, not a claim of local ownership", { tags: ["identity.invite"] }, async t => {
  const lin = await seat(t, "iPad"), ada = await seat(t, "Mac");
  await lin.press(join, { name: "Lin" });
  await meet(lin, ada);
  const draw = await review(ada, lin.host.key!);
  const actions = draw().filter(c => c.props.label?.[1]?.startsWith("Confirm as"));
  assert.deepEqual(actions.map(c => c.props.label?.[1]), ["Confirm as devices of Lin"]);
  assert.ok(actions[0]?.props.blocked);
  assert.equal(ada.identity.owner(lin.host.key!), null);
});

test("an invitation names the colleague from its link while their join does not count here yet", { tags: ["identity.invite"] }, async t => {
  const lin = await seat(t, "iPad");
  await lin.press(join, { name: "Lin" });
  const { address } = (await lin.orbit.me.call(invite, {})).out;
  const fields = Object.fromEntries(new URL(address).searchParams);
  const ada = await seat(t, "Mac");
  for (const [path, text] of lin.disk.data) if (!text.includes("identity.join")) ada.disk.data.set(path, text);
  ada.disk.notify();
  await ada.rest();
  assert.equal(ada.roster!.of(lin.person), null);
  const draw = await review(ada, lin.host.key!, fields.invitedBy);
  const actions = draw().filter(c => c.props.label?.[1]?.startsWith("Confirm as"));
  assert.deepEqual(actions.map(c => c.props.label?.[1]), ["Confirm as devices of Lin"]);
  assert.ok(actions[0]?.props.blocked);
  assert.equal(ada.identity.owner(lin.host.key!), null);
});

test("confirming Lin's iPad and second device stores the same colleague, separate from the local ownership action", { tags: ["identity.invite", "identity.known-devices"] }, async t => {
  const lin = await seat(t, "iPad"), ada = await seat(t, "Mac"), other = await seat(t, "Laptop");
  await lin.press(join, { name: "Lin" });
  await meet(lin, ada, other);
  const key = lin.host.key!;
  const confirm = async (at: typeof ada, source: string, action: string) => {
    const draw = await review(at, source);
    const find = (label: string) => draw().find(c => c.props.label?.[1] === label)?.props;
    const own = find("Confirm as my devices");
    if (own) assert.ok(own.blocked);
    const check = draw().find(c => c.props.checked)?.props.checked;
    assert.ok(check && !check.value);
    check.value = true;
    const press = find(action)?.onPress;
    assert.ok(press);
    await press({ event: {} });
    await at.rest();
  };
  const colleague = "Confirm as devices of Lin";
  await confirm(ada, key, colleague);
  assert.equal(ada.orbit.me.get(known, key)?.whose, lin.person);
  assert.ok(!ada.identity.mine().includes(lin.person));
  await confirm(other, key, "Confirm as my devices");
  assert.equal(other.orbit.me.get(known, key)?.whose, other.person);
  assert.ok(other.identity.mine().includes(lin.person));

  const phone = await seat(t, "Phone");
  await meet(lin, phone);
  await phone.press(trustDevice, { key });
  await phone.press(join, { name: "Lin", as: lin.person });
  await meet(ada, phone);
  assert.equal(ada.roster!.of(phone.person)?.stands, "disputed");
  await confirm(ada, phone.host.key!, colleague);
  const whose = ada.orbit.me.get(known, phone.host.key!)?.whose;
  assert.deepEqual({
    sameColleague: whose === lin.person, local: whose === ada.person, needsReview: ada.roster!.of(phone.person)?.stands === "disputed",
  }, { sameColleague: true, local: false, needsReview: false });
});

test("an invitation cannot offer a tablet removed on my other computer, even after reopening", { tags: ["identity.known-devices"] }, async t => {
  const mac = await seat(t, "Mac"), laptop = await seat(t, "Laptop"), pad = await seat(t, "iPad");
  await pad.press(join, { name: "Lin" });
  await meet(mac, laptop, pad);
  const key = pad.host.key!;
  await mac.press(trustDevice, { key: laptop.host.key! });
  await laptop.press(removeDevice, { key });
  await meet(mac, laptop);
  for (let i = 0; i < 2; i++) {
    assert.equal((await mac.devices()).some(r => r.source === key && available(r)), false);
    assert.equal((await review(mac, key))().filter(c => c.props.checked).length, 0);
    await assert.rejects(mac.press(trustDevice, { key, person: pad.person, seen: [] }), { code: "look-again" });
  }
});

test("a solo start subscribes to no roster, reads no team entries and exposes no colleague list", { tags: ["identity.members"] }, async t => {
  const start = Orbit.open, reads: string[] = [];
  const teamOnly = new Set<string>([people.id, groups.id, memberFolders.id]);
  t.mock.method(Orbit, "open", (...[host, modules, setup]: Parameters<typeof Orbit.open>) => start(host, [{
    of: identityModule,
    load: async () => {
      const identity = (await modules[0]!.load()).default;
      return { default: (context, caller) => {
        const watched = { ...context };
        for (const call of ["live", "get", "all", "newest"] as const) {
          const original = context[call];
          Object.assign(watched, { [call]: (...args: [{ id: string }, ...unknown[]]) => {
            if (teamOnly.has(args[0].id)) reads.push(args[0].id);
            return Reflect.apply(original, context, args);
          } });
        }
        return identity(watched, caller);
      } };
    },
  }], setup));
  const solo = await seat(t, "Only me", false);
  assert.deepEqual(solo.roster?.list() ?? [], []);
  assert.ok(!solo.roster);
  assert.deepEqual(solo.identity.mine(), [solo.person]);
  assert.deepEqual(reads, []);
});
