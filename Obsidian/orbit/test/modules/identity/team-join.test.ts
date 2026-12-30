import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import { devices, join, linkRecords, members, people, trustDevice, update, type Members } from "../../../src/contracts/identity.ts";
import { PlainField } from "../../../src/ui/index.ts";
import { joining } from "../../../src/modules/identity/team/join/view.ts";
import { undo } from "../../../src/kernel/index.ts";
import { readLine, type Seal } from "../../../src/kernel/store/act.ts";
import { logKeys } from "../../../src/platform/host/device.ts";
import { meet, Seat } from "./seats.ts";

async function open(t: TestContext, name: string, options: { readonly signedLog?: boolean } = {}) {
  const seat = await Seat.at(name, { team: true, ...options });
  t.after(async () => {
    assert.deepEqual(seat.orbit.problems.map(p => p.where), []);
    await seat.orbit.close();
  });
  let roster: Members | undefined;
  const off = seat.orbit.me.items(members, items => { roster = items[0]?.code; });
  await seat.rest();
  off();
  assert.ok(roster);
  return Object.assign(seat, { roster });
}

test("a joined name takes precedence, and undo restores the saved pre-join name", { tags: ["identity.alias", "identity.join"] }, async t => {
  const a = await open(t, "Mac");
  await a.press(update, { called: "Before" });
  assert.equal(a.identity.here().called, "Before");
  const { act } = await a.orbit.me.call(join, { name: "Member" }, { press: a.orbit.press() });
  await a.rest();
  await a.press(update, { called: "Override" });
  assert.equal(a.identity.here().called, "Member");
  await a.press(undo, { act: act! });
  assert.equal(a.identity.here().called, "Before");
});

test("joining is a hand press, adds my own name to the shared list and repeats it on my signed card", { tags: ["identity.join", "identity.alias"] }, async t => {
  const a = await open(t, "Mac"), me = a.orbit.me;
  await assert.rejects(Promise.resolve(me.call(join, { name: "Ada" })), { code: "person-only" });
  await assert.rejects(Promise.resolve(a.orbit.as({ person: a.person, agent: { id: "bot" } }, "agent").call(join, { name: "Ada" })), { code: "person-only" });
  for (const name of [" Alice", "A.", "@A", "A/B", "A\nB"]) await assert.rejects(a.press(join, { name }), { code: "shape" });
  for (const name of ["所有人", "ALL", "ｅｖｅｒｙｏｎｅ"]) await assert.rejects(a.press(join, { name }), { code: "everyone" });
  const { person } = await a.press(join, { name: "Ada" });
  assert.equal(person, a.person);
  assert.equal(a.roster.of(person)?.me, true);
  assert.equal(a.identity.here().called, "Ada");
  assert.equal(JSON.parse(me.get(devices, a.host.key!)!.line).called, "Ada");
  await a.press(join, { name: "艾达" });
  assert.deepEqual(me.get(people, person)?.was, ["Ada"]);
  assert.equal(a.roster.list().length, 1);
  assert.equal(a.identity.here().called, "艾达");
});

test("a name and every earlier spelling stay taken; joining somebody else's entry requires one of their devices to be mine here, and undo drops the key", { tags: ["identity.join", "identity.alias"] }, async t => {
  const a = await open(t, "Mac"), b = await open(t, "Pad");
  const { person } = await a.press(join, { name: "Ada" });
  await a.press(join, { name: "Lin" });
  await meet(a, b);
  for (const name of ["ada", "LIN"]) await assert.rejects(b.press(join, { name }), { code: "taken" });
  await assert.rejects(b.press(join, { name: "Lin", as: person }), { code: "joined-elsewhere" });
  assert.ok(!b.identity.mine().includes(person));
  await b.press(trustDevice, { key: a.host.key!, person });
  await assert.rejects(b.press(join, { name: "Lin", as: person }), { code: "joined-elsewhere" });
  await b.press(trustDevice, { key: a.host.key! });
  const { act } = await b.orbit.me.call(join, { name: "Lin", as: person }, { press: b.orbit.press() });
  await b.rest();
  assert.ok(b.roster.of(b.person)?.me);
  assert.equal(b.identity.here().called, "Lin");
  assert.ok(b.identity.mine().includes(person));
  await b.press(undo, { act: act! });
  assert.ok(!b.roster.list().some(member => member.me));
  assert.equal(b.identity.here().called, "");
});

test("recognising my earlier writing lets me join under its key once; undo removes that key without trusting the device", { tags: ["identity.join"] }, async t => {
  const a = await open(t, "Mac"), b = await open(t, "Tablet");
  const { person } = await a.press(join, { name: "Rin" });
  await meet(a, b);
  await b.press(linkRecords, { source: a.host.key! });
  assert.ok(!b.identity.mine().includes(person));
  const { act } = await b.orbit.me.call(join, { name: "Rin", as: person }, { press: b.orbit.press() });
  await b.rest();
  assert.ok(b.identity.mine().includes(person));
  assert.equal(b.identity.here().called, "Rin");
  assert.notEqual(await b.is(a), "mine");
  await b.press(undo, { act: act! });
  assert.ok(!b.identity.mine().includes(person));
});

test("a Seat signs its log lines with its device key, so a host with keys verifies the joined name it delivers", { tags: ["identity.join"] }, async t => {
  const pad = await open(t, "Pad", { signedLog: true });
  await pad.press(join, { name: "Lin" });
  const keys = logKeys(pad.host, pad.person)!;
  const files = [...pad.disk.data].filter(([name]) => (name.startsWith("log/") || name.includes("/log/")) && name.endsWith(".jsonl"));
  assert.ok(files.length > 0, "the seat wrote its log");
  let sealed = 0;
  for (const [, raw] of files) {
    const lines = raw.split("\n"), decoded = lines.map(readLine);
    for (const [i, entry] of decoded.entries()) {
      if (typeof entry !== "object" || !("seal" in entry)) continue;
      const seal = entry as Seal & { readonly sig?: string };
      assert.match(seal.seal, /^[\w-]{43}$/, "the seal names the signing key");
      assert.equal(typeof seal.sig, "string", "the group carries its signature");
      const group = lines.slice(i - seal.of, i).join("\n") + "\n";
      assert.equal(await keys.authentic!("orbit/log/1\n" + group, { ...seal, sig: seal.sig! }), true);
      sealed += 1;
    }
  }
  assert.ok(sealed > 0, "at least one group is sealed");
});

test("two people who chose the same name apart both stay and neither gains the other’s devices", { tags: ["identity.join", "identity.alias"] }, async t => {
  const a = await open(t, "Mac"), b = await open(t, "Pad");
  for (const seat of [a, b]) await seat.press(join, { name: "Bob" });
  await meet(a, b);
  for (const seat of [a, b]) {
    assert.deepEqual(seat.roster.list().map(row => row.key).sort(), [a.person, b.person].sort());
    assert.deepEqual(seat.identity.mine(), [seat.person]);
  }
});

test("the join form starts with the name he already typed and puts its label directly above the input", () => {
  const form = joining({ screen: {}, stay: {} } as never, { list: () => [] } as never, null, () => {});
  form.begin(undefined, "陈默");
  const drawn = form.draw(undefined) as { props?: { children?: unknown } };
  const found: { value?: { peek(): string }; place?: string }[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const child of node) walk(child); return; }
    const vnode = node as { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
    if (vnode.type === PlainField) found.push(vnode.props as never);
    walk(vnode.props?.children);
  };
  walk(drawn);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.value?.peek(), "陈默", "join field starts with the name already given in the guide");
  assert.equal(found[0]!.place, "dialog", "a person's name field stands with its label above it, not far to the right in a settings row");
});
