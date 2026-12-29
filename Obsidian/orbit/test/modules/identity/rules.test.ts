import { strict as assert } from "node:assert";
import { test } from "node:test";
import { devices, identityModule, known } from "../../../src/contracts/identity.ts";
import type { Card, Signed, ThisDevice } from "../../../src/contracts/identity.ts";
import { device as thisDeviceOf } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import * as rules from "../../../src/modules/identity/rules.ts";
import type { List, Me, Row } from "../../../src/modules/identity/rules.ts";
import { random } from "../../kernel/store/disk.ts";

const host = () => thisDeviceOf(projection());
const cardOf = (device: ThisDevice, person: string, more: Partial<Card> = {}): Card => ({
  n: 1,
  key: device.key!,
  device: device.id,
  person,
  name: person,
  form: "computer",
  called: "",
  agents: [],
  knows: [],
  gone: [],
  ...more,
});
const signed = async (device: ThisDevice, card: object): Promise<Signed> => device.sign("identity", JSON.stringify(card));
const proven = async (device: ThisDevice, card: object) => (await rules.Proven.read(await signed(device, card)))!;
const meOf = (device: ThisDevice): Me => ({ key: device.key!, device: device.id, person: "p-me" });
const put = (list: List, row: Row | rules.No | null): List => {
  if (typeof row === "string") throw new Error(row);
  return row ? new Map(list).set(row.source, row) : list;
};

test("only a card that was checked can be heard, and malformed keys never throw", { tags: ["identity.trust", "identity.devices"] }, async () => {
  const [a, b] = await Promise.all([host(), host()]);
  const card = cardOf(a, "a");
  const good = await signed(a, card);
  assert.equal((await rules.Proven.read(good))!.card.person, "a");
  assert.equal(await rules.Proven.read({ ...good, line: good.line.replace('"a"', '"b"') }), null);
  assert.equal(await rules.Proven.read(await signed(b, card)), null);
  assert.equal(await rules.Proven.read(await a.sign("delivery", JSON.stringify(card))), null);
  assert.equal(await rules.Proven.read({ ...good, key: "x" }), null);
  assert.equal(await rules.Proven.read({ ...good, key: "!".repeat(43) }), null);
  assert.equal(await rules.Proven.read({ ...good, key: "_".repeat(43), signature: "_".repeat(86) }), null);
});

test("a card of a newer Orbit still stops what it says is gone", { tags: ["identity.remove-device"] }, async () => {
  const [a, b] = await Promise.all([host(), host()]);
  assert.deepEqual((await proven(a, { ...cardOf(a, "a", { gone: [b.key!] }), mood: "new" })).card.gone, [b.key]);
});

test("cards in any order, repeated and outdated, leave the same list; none adds a key or gives an answer", { tags: ["identity.trust", "identity.remove-device"] }, async () => {
  const [self, a, b, c, stranger] = (await Promise.all([host(), host(), host(), host(), host()])) as [
    ThisDevice, ThisDevice, ThisDevice, ThisDevice, ThisDevice,
  ];
  const me = meOf(self);
  let list: List = new Map([[me.key, { ...rules.blank(me.key, cardOf(self, me.person)), self: true }]]);
  for (const one of [a, b, c]) {
    list = put(list, rules.trust(list, me, one.key!, await proven(one, cardOf(one, "p-" + one.id)), me.person, []));
  }
  const arrive = await Promise.all([
    proven(a, cardOf(a, "p-" + a.id, { n: 2, gone: [b.key!] })),
    proven(a, cardOf(a, "p-" + a.id, { n: 3, name: "newer", gone: [] })),
    proven(b, cardOf(b, "p-" + b.id, { n: 2, gone: [a.key!] })),
    proven(c, cardOf(c, "p-" + c.id, { n: 5, name: "c5", knows: [stranger.key!] })),
    proven(c, cardOf(c, "p-other", { n: 9 })),
    proven(stranger, cardOf(stranger, "p-s", { n: 9, gone: [c.key!, me.key] })),
  ]);
  const orders = function* (all: readonly rules.Proven[]): Generator<rules.Proven[]> {
    if (!all.length) yield [];
    for (const [at, one] of all.entries()) {
      for (const rest of orders(all.toSpliced(at, 1))) yield [one, ...rest];
    }
  };
  const ends = new Set<string>();
  for (const order of orders(arrive)) {
    let now = list;
    for (const one of [...order, order[0]!]) now = put(now, rules.hear(now, me, one));
    assert.deepEqual(
      [...now].map(([key, row]) => [key, row.answer, row.whose, row.gone, row.kept]),
      [...list].map(([key, row]) => [key, row.answer, row.whose, row.gone, row.kept]),
    );
    assert.deepEqual([now.get(c.key!)!.card!.n, now.get(c.key!)!.card!.person], [5, "p-" + c.id]);
    ends.add(
      JSON.stringify([...now].sort(([x], [y]) => (x < y ? -1 : 1)))
        + [a, b, c, stranger].map(one => rules.standing(now, me, one.key!)),
    );
  }
  assert.equal(ends.size, 1);
  assert.match([...ends][0]!, /stopped,stopped,alive,waiting$/);
});

test("the word of another person's device or an unconfirmed row stops nothing of mine", { tags: ["identity.trust", "identity.remove-device"] }, async () => {
  const [self, mine, bobs, eve] = (await Promise.all([host(), host(), host(), host()])) as [
    ThisDevice, ThisDevice, ThisDevice, ThisDevice,
  ];
  const me = meOf(self);
  let list: List = new Map([[me.key, { ...rules.blank(me.key, cardOf(self, me.person)), self: true }]]);
  list = put(list, rules.trust(list, me, mine.key!, await proven(mine, cardOf(mine, "p-1")), me.person, []));
  list = put(list, rules.trust(list, me, bobs.key!, await proven(bobs, cardOf(bobs, "p-bob", { gone: [mine.key!, me.key] })), "p-bob", []));
  assert.deepEqual([rules.standing(list, me, mine.key!), rules.stops(list, me, me.key, me.person).length], ["alive", 0]);
  assert.equal(rules.trust(list, me, mine.key!, await proven(mine, cardOf(mine, me.person)), "p-bob", []), "taken");

  list = put(list, rules.trust(list, me, eve.key!, await proven(eve, cardOf(eve, "p-eve", { gone: [bobs.key!] })), me.person, []));
  assert.equal(rules.standing(list, me, bobs.key!), "alive");
  list = put(list, rules.claim(list, me, eve.key!, undefined, false));
  assert.equal(rules.standing(list, me, bobs.key!), "alive");
});

test("the comparison code is sixty bits of the key, readable aloud, and null for unsigned keys", { tags: ["identity.trust", "identity.devices"] }, async () => {
  const { key } = await host();
  assert.match(rules.codeOf(key!), /^[0-9A-HJKMNP-TV-Z]{4}( [0-9A-HJKMNP-TV-Z]{4}){2}$/);
  assert.notEqual(rules.codeOf(key!), rules.codeOf((await host()).key!));
  assert.equal(rules.isUnsigned("unsigned:abc123"), true);
  assert.equal(rules.isUnsigned(key!), false);
});

test("only operations that need a press write answer, whose, gone or kept; the vault never holds the list", { tags: ["identity.trust", "identity.remove-device"] }, () => {
  assert.equal(known.place, "device");
  const all = Object.values(identityModule.operations);
  for (const field of ["answer", "whose", "gone", "kept"]) {
    const writers = all.filter(
      op =>
        "writes" in op
        && op.writes.some(
          (one: { in: string; fields?: readonly string[]; only?: object }) =>
            one.in === known.id && (one.fields?.includes(field) || Object.hasOwn(one.only ?? {}, field)),
        ),
    );
    assert.ok(writers.length, field);
    assert.deepEqual(writers.filter(op => op.agent !== "never").map(op => op.id), [], field);
  }
  assert.deepEqual(Object.keys(devices.fields), ["line", "signature"]);
});

test("alone no word about others stands in a command, tool, field or refusal", { tags: ["identity.me", "identity.overview"] }, () => {
  const words = JSON.stringify(identityModule, (key, value) => (key === "replaces" || typeof value === "function" ? undefined : value));
  assert.deepEqual(words.match(/成员|同事|队友|团队|名册|指派|协作|\b(member|colleague|teammate|team|roster|assign)\w*/gi), null);
});

test("old by-lines keep every letter, never leak internal IDs, and no old label can be asked", { tags: ["identity.writer"] }, () => {
  const { readOldAuthors: read, agentOfHarness: label, oldDisplayName } = rules;
  assert.deepEqual(read({ edition: "team", authors: ["agent", "Bob"], agent: { harness: "Pi+", model: "M" } }), [
    { person: "gh-bob", agent: { id: "old:Pi+", model: "M" } },
  ]);
  assert.deepEqual(read({ edition: "team", authors: ["agent"], agent: { harness: "!!!", model: "M" } }), [
    { person: "unknown", agent: { id: "old:!!!", model: "M" } },
  ]);
  assert.deepEqual(read({ edition: "personal", authors: ["me", "local"] }), [{ person: "me" }]);
  assert.deepEqual(read({ edition: "personal", authors: ["Ann"] }), [{ person: "old:Ann" }]);
  assert.equal(new Set(["Pi+", "Pi", "pi"].map(label)).size, 3);
  assert.deepEqual(
    [rules.sameReceiver(label("Pi"), label("pi")), rules.sameReceiver(label("Pi+"), label("Pi")), rules.sameReceiver("pi", label("pi"))],
    [true, false, false],
  );
  assert.equal(oldDisplayName("personal/comments", "me", "en"), "Earlier Personal version");
  assert.equal(oldDisplayName("personal/comments", "me", "zh"), "早先的 Personal 版");
  assert.equal(oldDisplayName("team/comments", "gh-bob", "en"), "bob");
  assert.equal(oldDisplayName("personal/comments", "old:Ann", "en"), "Ann");
  assert.equal(oldDisplayName("team/comments", "unknown", "en"), "");
  assert.equal(rules.loginFromEmail("123+Alice@users.noreply.github.com\n"), "alice");
  assert.equal(rules.loginFromEmail("alice@users.noreply.github.com"), "alice");
  for (const bad of ["alice@example.com", "Alice <alice@users.noreply.github.com>", "-a@users.noreply.github.com", "a--b@users.noreply.github.com", "", null]) {
    assert.equal(rules.loginFromEmail(bad), null);
  }
});

test("4,096 orders of three devices, restored midway: any removal wins, answering needs every head, only a verified hand transfer keeps approvals", { tags: ["identity.trust", "identity.agents", "identity.remove-device"] }, async () => {
  const pick = random(24);
  const shuffle = <T>(values: readonly T[]) => {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
      const at = pick(i + 1);
      [result[i], result[at]] = [result[at]!, result[i]!];
    }
    return result;
  };
  const hosts = await Promise.all([host(), host(), host()]);
  const fresh = meOf(await host());
  const keys = hosts.map(one => one.key!);
  const variants = await Promise.all(hosts.map(async (device, i) => {
    const peers = keys.filter(key => key !== device.key);
    return Promise.all([0, 1, 2, 3, 4, 5].map(change => proven(device, cardOf(device, fresh.person, {
      name: "device " + i + " edit " + change,
      n: [1, 3, 3, 4, 5, 9][change]!,
      agents: change === 3 ? [] : [{ id: "agent", name: "Agent", answers: change !== 1 }],
      knows: peers, gone: change === 2 ? peers.slice(0, 1) : change === 4 ? peers.slice(1) : [],
    }))));
  }));
  for (let round = 0; round < 4096; round++) {
    const order = shuffle([0, 1, 2]);
    const me = meOf(hosts[order[0]!]!);
    const branches = variants.map(cards => shuffle(cards).slice(0, 1 + pick(cards.length)));
    const backup = new Map(keys.map((key, i) => [key, {
      ...rules.blank(key, variants[i]![0]!.card), self: key === me.key,
      answer: key === me.key ? null : "yes" as const, whose: key === me.key ? null : me.person,
    }]));
    let list: List = backup;
    const schedule = shuffle(branches.flat());
    const seen = new Map<string, rules.Proven[]>();
    const cut = 1 + pick(schedule.length - 1);
    for (const [step, head] of schedule.entries()) {
      if (step === cut) list = new Map(backup);
      const at = seen.get(head.card.key) ?? [];
      at.push(head);
      seen.set(head.card.key, at);
      if (step === cut) {
        for (const group of shuffle([...seen.values()])) list = put(list, rules.hear(list, me, rules.Proven.together(group)!));
      } else list = put(list, rules.hear(list, me, rules.Proven.together(at)!));
    }
    const removed = (i: number, key: string) => branches[i]!.some(head => head.card.gone.includes(key));
    const own = order[0]!;
    for (const i of order.slice(1)) {
      const other = order.find(index => index !== own && index !== i)!;
      const gone = removed(own, keys[i]!);
      const stopped = !removed(own, keys[other]!) && removed(other, keys[i]!);
      const on = branches[i]!.every(head => head.card.agents.some(agent => agent.id === "agent" && agent.answers));
      assert.equal(rules.standing(list, me, keys[i]!), gone ? "gone" : stopped ? "stopped" : "alive", "order " + round);
      assert.equal(rules.answers(list, me, "agent", keys[i]!), !gone && !stopped && on, "order " + round);
    }
    const heads = rules.Proven.together(branches[own]!)!;
    const hand = pick(2) === 1, readable = pick(4) !== 0;
    const prior = hand ? put(list, rules.renew(list, me, "me", heads)) : list;
    const next = rules.transfer(prior, fresh, hand ? me.key : undefined, readable ? heads : undefined);
    assert.equal(rules.answers(next, fresh, "agent"), false);
    for (const key of keys.filter(key => key !== me.key)) {
      assert.equal(next.has(key), hand && readable);
      assert.equal(rules.isGone(next, fresh, key), hand && readable && removed(own, key));
    }
  }
});
