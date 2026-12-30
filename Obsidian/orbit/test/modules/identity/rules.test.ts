import { strict as assert } from "node:assert";
import { test } from "node:test";
import { devices, groups, identityModule, known, memberFolders, members, people } from "../../../src/contracts/identity.ts";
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

const accept = (list: List, me: Me, found: rules.Found, device: ThisDevice, whose: string) =>
  rules.hear(put(list, rules.trust(list, me, device.key!, found.get(device.key!), whose, [])), me, found, [device.key!]);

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

test("only the current, verified card of the writer resolves a listed recipient", { tags: ["identity.trust", "identity.devices", "identity.remove-device"] }, async () => {
  const [self, writer, other] = await Promise.all([host(), host(), host()]);
  const me = meOf(self), key = writer.key!, alias = "gh-lin";
  const stamp = { device: writer.id, key, by: { person: "writer" }, act: "written" };
  const plain = cardOf(writer, "writer", { called: "Lin" });
  const listing = { ...plain, knows: [me.key], listed: { [me.key]: alias } };
  const card = await proven(writer, listing), elsewhere = await proven(other, { ...listing, key: other.key!, device: other.id });
  const found = new Map([[key, card], [other.key!, elsewhere]]);
  const local = rules.begin(me, { name: "Phone", form: "phone", called: "Lin" });
  const list = accept(local, me, found, writer, "writer");
  const read = (source: rules.Found, current = true, rows: List = list) =>
    rules.who(rows, me, alias, stamp, false, null, source, current) ?? alias;
  assert.equal(read(new Map()), alias, "missing card");
  assert.equal(read(new Map([[other.key!, elsewhere]])), alias, "someone else's card");
  assert.equal(read(found, false), alias, "still loading");
  assert.equal(read(found, true, local), alias, "unconfirmed writer");
  const changed = await signed(writer, plain);
  const rejected = await rules.Proven.read({ ...changed, line: JSON.stringify(listing) });
  assert.equal(rejected, null);
  assert.equal(read(new Map(rejected ? [[key, rejected]] : [])), alias, "invalid card");
  for (const [reason, values] of [
    ["same name only", plain],
    ["unconfirmed", { ...listing, knows: [] }],
    ["removed", { ...listing, gone: [me.key] }],
  ] as const) {
    const other = await proven(writer, values);
    assert.equal(read(new Map([[key, other]])), alias, reason);
    assert.equal(read(new Map([[key, rules.Proven.together([card, other])!]])), alias, `conflicting cards: ${reason}`);
  }
  assert.equal(read(found), me.person);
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
    for (const one of [...order, order[0]!]) now = rules.hear(now, me, new Map([[one.card.key, one]]));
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
  const found = new Map([
    [mine.key!, await proven(mine, cardOf(mine, "p-1"))],
    [bobs.key!, await proven(bobs, cardOf(bobs, "p-bob", { gone: [mine.key!, me.key] }))],
    [eve.key!, await proven(eve, cardOf(eve, "p-eve", { gone: [bobs.key!] }))],
  ]);
  let list: List = rules.begin(me, { name: "Mac", form: "computer", called: "" });
  list = accept(list, me, found, mine, me.person);
  list = accept(list, me, found, bobs, "p-bob");
  assert.deepEqual([rules.standing(list, me, mine.key!), rules.stops(list, me, me.key).length], ["alive", 0]);
  assert.equal(rules.trust(list, me, mine.key!, await proven(mine, cardOf(mine, me.person)), "p-bob", []), "taken");

  list = accept(list, me, found, eve, me.person);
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

test("only a person can grant trust, remove a device or accept a security change; agents may change the name only", { tags: ["identity.trust", "identity.remove-device"] }, () => {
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
    const agents = writers.filter(op => op.agent !== "never");
    assert.deepEqual(agents.map(op => op.id), field === "answer" || field === "whose" ? ["identity.link-records", "identity.unlink-records", "identity.update", "identity.update-known"] : [], field);
    for (const op of agents) {
      assert.ok("writes" in op);
      const linking = op.id === "identity.link-records" || op.id === "identity.unlink-records";
      assert.deepEqual(op.writes.find(rule => rule.in === known.id)?.only?.answer, linking ? ["words", "no", null] : ["words", null]);
    }
  }
  assert.deepEqual(Object.keys(devices.fields), ["line", "signature"]);
});

test("alone no word about others stands in a command, tool, field or refusal", { tags: ["identity.me", "identity.overview"] }, () => {
  const teamOnly = new Set<unknown>([people, groups, memberFolders, members]);
  const words = JSON.stringify(identityModule, (key, value) => (teamOnly.has(value) || value?.when?.workspace === "team" || ["replaces", "feature", "member"].includes(key) || typeof value === "function" ? undefined : value));
  assert.deepEqual(words.match(/成员|同事|队友|团队|名册|指派|协作|\b(member|colleague|teammate|team|roster|assign)\w*/gi), null);
});

test("old by-lines keep every letter, never leak internal IDs, and no old label can be asked", () => {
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
  assert.equal(oldDisplayName("personal/comments", "me", "zh"), "早先的个人版");
  assert.equal(oldDisplayName("team/comments", "gh-bob", "en"), "bob");
  assert.equal(oldDisplayName("personal/comments", "old:Ann", "en"), "Ann");
  assert.equal(oldDisplayName("team/comments", "unknown", "en"), "");
  assert.equal(rules.loginFromEmail("123+Alice@users.noreply.github.com\n"), "alice");
  assert.equal(rules.loginFromEmail("alice@users.noreply.github.com"), "alice");
  for (const bad of ["alice@example.com", "Alice <alice@users.noreply.github.com>", "-a@users.noreply.github.com", "a--b@users.noreply.github.com", "", null]) {
    assert.equal(rules.loginFromEmail(bad), null);
  }
});

test("400 random lives of four devices: what was once removed comes back only by a hand here, whatever arrives and whoever is removed, unlinked, renewed or restored", { tags: ["identity.trust", "identity.agents", "identity.remove-device"] }, async () => {
  const pick = random(24), some = <T>(all: readonly T[]) => all.filter(() => pick(4) === 0);
  const others = await Promise.all(Array.from({ length: 4 }, host)), keys = others.map(one => one.key!);
  const steps = { hidden: 0, lifted: 0, renewed: 0, restored: 0 };
  for (let life = 0; life < 400; life++) {
    let self = await host(), me = meOf(self), n = 1;
    const found = new Map<string, rules.Proven>();
    for (const one of others) found.set(one.key!, await proven(one, cardOf(one, me.person, { knows: keys, agents: [{ id: "agent", name: "Agent", answers: true }] })));
    let list = rules.begin(me, { name: "Mac", form: "computer", called: "" });
    const hold = async () => {
      const card = rules.ownCard(list, me, found.get(me.key), list.get(me.key)!.card!.n ? list.get(me.key)!.card : null);
      list = new Map(list).set(me.key, { ...list.get(me.key)!, card });
      found.set(me.key, await proven(self, card));
    };
    const press = (row: Row | rules.No) => { if (typeof row !== "string") list = rules.hear(new Map(list).set(row.source, row), me, found, row.source === me.key ? [] : [row.source]); };
    for (const key of keys) press(rules.trust(list, me, key, found.get(key), me.person, rules.stops(list, me, key)));
    await hold();
    let backup = list;
    const shut = new Set<string>();
    for (let step = 0; step < 12; step++) {
      const at = pick(4), device = others[at]!, key = keys[at]!, act = pick(9);
      if (act < 3) {
        const gone = some(keys.filter(one => one !== key)), told = gone.filter(() => pick(2) === 0);
        const next = await proven(device, cardOf(device, me.person, { n: ++n, gone, agents: [{ id: "agent", name: "Agent", answers: pick(3) > 0 }],
          ...told.length > 0 && { heard: Object.fromEntries(told.map(one => [one, [keys[pick(4)]!]])) } }));
        found.set(key, pick(3) ? next : rules.Proven.together([found.get(key)!, next])!);
      } else if (act === 3) press(rules.remove(list, me, key, found.get(key)));
      else if (act === 4) press(rules.claim(list, me, key, found.get(key), false));
      else if (act === 5) {
        const row = rules.trust(list, me, key, found.get(key), me.person, rules.stops(list, me, key));
        if (typeof row !== "string" && shut.delete(key)) steps.lifted++;
        press(row);
      } else if (act === 6) {
        press(rules.renew(list.get(me.key)!, me, "me", false));
        const before = list, previous = me.key;
        self = await host();
        me = meOf(self);
        list = rules.begin(me, { name: "Mac", form: "computer", called: "" }, before, previous);
        backup = list;
        steps.renewed++;
      } else if (act === 7) backup = list;
      else if (backup.get(me.key)?.card?.n) {
        list = new Map(backup);
        steps.restored++;
      }
      list = rules.hear(list, me, found);
      await hold();
      const { card } = list.get(me.key)!;
      for (const one of keys) {
        const is = rules.standing(list, me, one);
        if (is === "stopped" || is === "gone") {
          shut.add(one);
          steps.hidden++;
        } else assert.ok(is !== "alive" || !shut.has(one), `life ${life}, step ${step}: ${act}`);
        assert.equal(card!.gone.includes(one), is === "stopped" || is === "gone" || rules.stops(list, me, one).length > 0);
        assert.equal(card!.knows.includes(one), is === "alive");
        if (rules.answers(list, me, "agent", one)) assert.ok(is === "alive" && found.get(one)!.versions.every(version => version.agents[0]!.answers));
      }
    }
  }
  assert.ok(Object.values(steps).every(count => count > 100), JSON.stringify(steps));
});

test("a list keeps room for the devices of this person however many strangers are called gone", { tags: ["identity.remove-device"] }, async () => {
  const [self, pad, phone] = await Promise.all([host(), host(), host()]), me = meOf(self), found = new Map<string, rules.Proven>();
  const add = async (device: ThisDevice, more: Partial<Card> = {}) => void found.set(device.key!, await proven(device, cardOf(device, me.person, more)));
  await Promise.all([add(pad), add(phone), ...Array.from({ length: 600 }, async () => add(await host()))]);
  const strangers = [...found.keys()].filter(key => key !== pad.key && key !== phone.key);
  let list = rules.begin(me, { name: "Mac", form: "computer", called: "" });
  for (const device of [pad, phone]) list = accept(list, me, found, device, me.person);
  for (const gone of [strangers.slice(0, 400), strangers.slice(200), [phone.key!]]) {
    await add(pad, { n: found.get(pad.key!)!.card.n + 1, gone });
    list = rules.hear(list, me, found);
  }
  assert.equal(rules.standing(list, me, phone.key!), "stopped");
  assert.ok(known.fields.heard.check(list.get(me.key)!.heard).ok);
  const card = rules.ownCard(list, me);
  assert.ok(card.gone.includes(phone.key!));
  assert.ok(known.fields.card.check(card).ok);
  assert.ok(devices.fields.line.check(JSON.stringify(card)).ok);
});

test("pre-team solo me records map consistently to the joined team person across trusted devices without granting untrusted rights", { tags: ["identity.join", "identity.writer"] }, async () => {
  const [annDev, bobDev, strangerDev] = (await Promise.all([host(), host(), host()])) as [ThisDevice, ThisDevice, ThisDevice];
  const annMe: Me = { key: annDev.key!, device: annDev.id, person: "ann" };
  const bobMe: Me = { key: bobDev.key!, device: bobDev.id, person: "bob" };
  const annFirst = { name: "Ann Mac", form: "computer" as const, called: "Ann" };
  const bobFirst = { name: "Bob Mac", form: "computer" as const, called: "Bob" };
  const annFound = new Map([[annDev.key!, await proven(annDev, cardOf(annDev, "ann", { name: "Ann Mac", called: "Ann" }))]]);
  const strangerFound = new Map([[strangerDev.key!, await proven(strangerDev, cardOf(strangerDev, "eve", { name: "Eve Mac" }))]]);

  const annList = rules.begin(annMe, annFirst);
  let bobList: List = rules.begin(bobMe, bobFirst);
  const soloStamp = { by: { person: rules.ME }, device: annDev.id };

  assert.equal(rules.who(annList, annMe, rules.ME, { device: annDev.id }), "ann");
  assert.equal(rules.author(annList, annMe, soloStamp), "ann");
  assert.deepEqual(
    { you: true, name: "Ann", person: "ann", sure: "known" },
    (({ you, name, person, sure }) => ({ you, name, person, sure }))(rules.byline(annList, annMe, annFirst, soloStamp, () => undefined)),
  );

  assert.equal(rules.who(bobList, bobMe, rules.ME, { device: annDev.id }), null);
  assert.equal(rules.author(bobList, bobMe, soloStamp), null);
  assert.equal(rules.byline(bobList, bobMe, bobFirst, soloStamp, () => undefined).person, null);

  bobList = accept(bobList, bobMe, annFound, annDev, "ann");
  assert.equal(rules.who(bobList, bobMe, rules.ME, { device: annDev.id }), "ann");
  assert.equal(rules.author(bobList, bobMe, soloStamp), "ann");
  assert.deepEqual(
    { you: false, name: "Ann", person: "ann", sure: "known" },
    (({ you, name, person, sure }) => ({ you, name, person, sure }))(rules.byline(bobList, bobMe, bobFirst, soloStamp, () => undefined)),
  );

  const wordsOnly = put(bobList, rules.claim(bobList, bobMe, strangerDev.key!, strangerFound.get(strangerDev.key!), true));
  const strangerSolo = { by: { person: rules.ME }, device: strangerDev.id };
  assert.equal(rules.who(wordsOnly, bobMe, rules.ME, { device: strangerDev.id }), null);
  assert.equal(rules.author(wordsOnly, bobMe, strangerSolo), null);
  assert.equal(rules.byline(wordsOnly, bobMe, bobFirst, strangerSolo, () => undefined).sure, "named");

  assert.equal(rules.who(annList, annMe, rules.ME, { device: null }), null);
  assert.equal(rules.who(annList, annMe, rules.ME, { device: annDev.id, old: { from: "personal/decisions" } }), null);
  assert.equal(rules.author(annList, annMe, { ...soloStamp, old: { from: "personal/decisions" } }), null);
  assert.equal(rules.author(annList, annMe, { by: { person: "gh-stranger" }, device: annDev.id }), null);
});

test("byline validates and exposes agent program and model in solo and team without accepting control chars or @", { tags: ["identity.writer"] }, async () => {
  const self = await host();
  const me: Me = { key: self.key!, device: self.id, person: "me" };
  const first = { name: "Mac", form: "computer" as const, called: "Ada" };
  const list = rules.begin(me, first);
  const clean = rules.byline(
    list,
    me,
    first,
    { by: { person: "me", agent: { id: "alphaino", program: "  Claude  Code  ", model: " Opus 4.6 " } }, device: self.id },
    () => undefined,
  );
  assert.deepEqual(clean.agent, { name: "AlphainO", program: "Claude Code", model: "Opus 4.6", mine: true });

  const invalid = rules.byline(
    list,
    me,
    first,
    { by: { person: "me", agent: { id: "alphaino", program: "bad@prog", model: "line1\nline2" } }, device: self.id },
    () => undefined,
  );
  assert.deepEqual(invalid.agent, { name: "AlphainO", model: null, mine: true });

  const tooLong = rules.byline(
    list,
    me,
    first,
    { by: { person: "me", agent: { id: "alphaino", program: "a".repeat(41), model: "b".repeat(41) } }, device: self.id },
    () => undefined,
  );
  assert.deepEqual(tooLong.agent, { name: "AlphainO", model: null, mine: true });
});

test("repeated bylines skip unrelated devices and follow the current list, not an earlier answer", { tags: ["identity.writer"] }, async () => {
  const [self, bob, other] = await Promise.all([host(), host(), host()]);
  const me = meOf(self), group = "g".repeat(20);
  const make = (card: Card): Row => ({
    source: card.key, self: false, answer: "yes", whose: card.person, gone: false,
    card, agents: null, heard: {}, kept: [], conflict: false,
  });
  const first = make(cardOf(bob, "bob", { brought: [group] }));
  const unrelated = cardOf(other, "other");
  let touched = 0;
  const neighbor = { ...make(unrelated), get card() { touched++; return unrelated; } };
  let now: List = new Map([[neighbor.source, neighbor], [first.source, first]]);
  const display = rules.displayList(() => now);
  const stamp = { device: bob.id, key: first.source, by: { person: "bob" } };
  const before = { device: bob.id, by: { person: "bob" }, group };
  const shown = () => [
    rules.proof(display(), me, new Map(), stamp, false, me.person).person,
    rules.proof(display(), me, new Map(), before).person,
    rules.who(display(), me, "bob", stamp),
  ];
  assert.deepEqual(shown(), ["bob", "bob", "bob"]);
  touched = 0;
  assert.deepEqual(shown(), ["bob", "bob", "bob"]);
  assert.equal(touched, 0, "another record in the same list must not scan unrelated cards");
  now = put(now, { ...first, whose: "listed-bob", card: cardOf(bob, "bob") });
  assert.deepEqual(shown(), ["listed-bob", null, "listed-bob"]);
  now = new Map([[neighbor.source, neighbor]]);
  assert.deepEqual(shown(), [null, null, null]);
});

test("brought lookups over a card with 20,000 sums run in constant time for 2,000 records", () => {
  const sums = Array.from({ length: 20_000 }, (_, i) => i.toString(36).padStart(20, "0"));
  const missing = "z".repeat(20);
  const card: Card = {
    n: 1, key: "K".repeat(43), device: "dev-bob", person: "bob", name: "Bob Mac", form: "computer", called: "Bob",
    agents: [], knows: [], gone: [], brought: sums,
  };
  const row: Row = {
    source: card.key, self: false, answer: "yes", whose: "bob", gone: false,
    card, agents: null, heard: {}, kept: [], conflict: false,
  };
  const list: List = new Map([[card.key, row]]);
  const me: Me = { key: "M".repeat(43), device: "dev-me", person: "p-me" };
  const wrote = { device: "dev-bob", by: { person: "bob" }, group: missing };
  const started = performance.now();
  for (let i = 0; i < 2_000; i++) rules.proof(list, me, new Map(), wrote, false, null, true, true);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 20, `2000 brought lookups took ${elapsed.toFixed(1)} ms`);
});

test("a device that is gone here writes no more: author and who refuse it while its byline and an alive device of the same person stay", { tags: ["identity.remove-device", "identity.writer"] }, async () => {
  const [annDev, padDev, bobDev] = (await Promise.all([host(), host(), host()])) as [ThisDevice, ThisDevice, ThisDevice];
  const annMe: Me = { key: annDev.key!, device: annDev.id, person: "ann" };
  const bobMe: Me = { key: bobDev.key!, device: bobDev.id, person: "bob" };
  const annFirst = { name: "Ann Mac", form: "computer" as const, called: "Ann" };
  const bobFirst = { name: "Bob Mac", form: "computer" as const, called: "Bob" };
  const annFound = new Map([[annDev.key!, await proven(annDev, cardOf(annDev, "ann", { name: "Ann Mac", called: "Ann" }))]]);
  const padFound = new Map([[padDev.key!, await proven(padDev, cardOf(padDev, "ann", { name: "Ann iPad", called: "Ann" }))]]);

  const list = accept(rules.begin(bobMe, bobFirst), bobMe, annFound, annDev, "ann");
  const stamp = { by: { person: rules.ME }, device: annDev.id };
  assert.deepEqual(
    [rules.author(list, bobMe, stamp), rules.who(list, bobMe, rules.ME, { device: annDev.id }), rules.who(list, bobMe, "ann", { device: annDev.id })],
    ["ann", "ann", "ann"],
  );

  const gone = put(list, rules.remove(list, bobMe, annDev.key!));
  assert.equal(rules.isGone(gone, bobMe, annDev.key!), true);
  assert.deepEqual(
    [rules.author(gone, bobMe, stamp), rules.who(gone, bobMe, rules.ME, { device: annDev.id }), rules.who(gone, bobMe, "ann", { device: annDev.id }), rules.who(gone, bobMe, "ann", { device: bobDev.id })],
    [null, null, null, null],
    "a removed device is nobody's writer, and a person whose only device is removed is nobody",
  );
  assert.equal(rules.byline(gone, bobMe, bobFirst, stamp, () => undefined).name, "Ann", "what it wrote keeps its byline");
  assert.equal(rules.wasVouched(gone, bobMe, annDev.key!, annDev.id, "ann"), true, "what it vouched before stays provable");
  assert.equal(rules.vouches(gone, bobMe, annDev.key!, annDev.id, "ann"), false);

  const withPad = accept(gone, bobMe, padFound, padDev, "ann");
  assert.deepEqual(
    [rules.author(withPad, bobMe, { by: { person: rules.ME }, device: padDev.id }), rules.who(withPad, bobMe, "ann", { device: padDev.id }), rules.who(withPad, bobMe, "ann", { device: bobDev.id })],
    ["ann", "ann", "ann"],
    "the alive device of the same person still writes",
  );
  assert.deepEqual(
    [rules.author(withPad, bobMe, stamp), rules.who(withPad, bobMe, rules.ME, { device: annDev.id })],
    [null, null],
  );
});
