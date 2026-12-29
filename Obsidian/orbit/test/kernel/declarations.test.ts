import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";
import { collection, command, contract, event, flag, implement, key, list, operation, Refusal, resolveConflict, service, setting, settings, updateSettings, shape, text, undo, view, way, ways, writes } from "../../src/kernel/index.ts";

const entries = collection({
  id: "later.entries", feature: "later.list", key: { key: key("later") },
  fields: { title: text(300), link: text(2_000), read: flag() },
});

const wasRead = event({ id: "later.read", feature: "later.list", name: { zh: "读完一条", en: "Entry read" }, of: entries, is: "changed", to: { read: [true] } });

const addEntry = operation({
  id: "later.create", feature: "later.add", does: "write", agent: "may",
  name: { zh: "稍后阅读", en: "Read later" },
  what: { zh: "把一个链接记下来，以后再读。", en: "Keep a link to read it later." },
  input: shape({ title: text(300, { zh: "显示的标题", en: "The title that is shown" }), link: text(2_000, { zh: "网址或笔记链接", en: "Address or link to a note" }) }),
  output: shape({ entry: key("later") }),
  writes: [writes(entries, { create: true })],
  says: ({ title }, language) => language === "zh" ? `把“${title}”加入稍后阅读` : `Keep "${title}" to read later`,
  example: { input: { title: "How whales sleep", link: "https://example.org/whales" } },
});

const markEntry = operation({
  id: "later.update", feature: "later.list", does: "write", agent: "may",
  name: { zh: "标记为已读", en: "Mark as read" },
  what: { zh: "说明一条已经读过，或还没读。", en: "Say that an entry has been read, or not yet." },
  input: shape({ entry: key("later", { zh: "哪一条", en: "Which entry" }), read: flag({ zh: "读过了吗", en: "Has it been read" }) }),
  writes: [writes(entries, { fields: ["read"] })],
  says: ({ entry, read }, language, nameOf) => language === "zh" ? `把“${nameOf(entry)}”标记为${read ? "已读" : "未读"}` : `Mark "${nameOf(entry)}" as ${read ? "read" : "not read"}`,
});

const showRead = setting({
  id: "later.show-read", feature: "later.list", type: flag(), agent: "asks", normal: false, for: "person", level: "main",
  name: { zh: "显示已读", en: "Show what has been read" }, what: { zh: "在列表中保留已读的条目。", en: "Keep entries in the list after reading." },
});

const laterModule = contract({
  id: "later", name: { zh: "稍后阅读", en: "Read later" }, what: { zh: "把想读的先记下来。", en: "Keeps what you want to read." },
  collections: [entries], operations: { addEntry, markEntry }, events: [wasRead], settings: [showRead],
  follows: { thinOut: { event: wasRead, runs: "once", feature: "later.list" } },
  gives: [view({ id: "later.list", feature: "later.list", name: { zh: "稍后阅读", en: "Read later" }, icon: "bookmark", place: "side" }), command(addEntry)],
  skill: { zh: "用户说“以后再看”时，用 later.create。", en: "Use later.create when somebody says that he will read something another time." },
});

const start = implement(laterModule, context => ({
  operations: {
    addEntry(tx, { title, link }) {
      const known = [...tx.all(entries)].find(one => one.link === link);
      return { entry: known ? known.key : tx.create(entries, { title, link, read: false }) };
    },
    markEntry(tx, { entry, read }) { tx.change(entries, entry, { read }); },
  },
  follows: {
    async thinOut(happened, caller) {
      const now = happened.now();
      for (const one of context.all(entries)) if (one.link === now?.link && !one.read) await caller.call(markEntry, { entry: one.key, read: true });
    },
  },
  gives: {
    "later.list": (screen, stay) => {
      stay.live(entries, { where: one => !one.read || stay.setting(showRead), order: (a, b) => a.title < b.title ? -1 : 1 }, rows => {
        screen.el.replaceChildren(...rows.map(row => {
          const line = document.createElement("button");
          line.textContent = row.title;
          line.onclick = () => void stay.call(markEntry, { entry: row.key, read: !row.read }, { expect: row.$.revision });
          return line;
        }));
      });
    },
  },
}));

const later = { of: laterModule, load: async () => ({ default: start }) };
const whales = { title: "How whales sleep", link: "https://example.org/whales" };

test("a link that is kept twice stands there once, and reading it can be undone", async () => {
  const world = new World(), orbit = await new Device(world, [later], "ada").open();
  const { out } = await world.finish(orbit.me.call(addEntry, whales));
  deepStrictEqual((await world.finish(orbit.me.call(addEntry, whales))).out, out);
  const read = await world.finish(orbit.me.call(markEntry, { entry: out.entry, read: true }));
  strictEqual(orbit.me.get(entries, out.entry)?.read, true);
  await world.finish(orbit.me.call(undo, { act: read.act! }));
  strictEqual(orbit.me.get(entries, out.entry)?.read, false);
});

const name = { en: "Review", zh: "评审" };
const reviews = collection({ id: "reviews.requests", feature: "review.ask", key: { id: key("review") }, fields: { owner: text(50), due: text(50), status: text(30) } });
const ask = operation({ id: "reviews.request", name, what: name, feature: "review.ask", does: "write", agent: "may",
  input: shape({ owner: text(50), due: text(50) }), output: shape({ id: key("review") }), writes: [writes(reviews, { create: true })], says: input => input.owner });
const decide = operation({ id: "reviews.approve", name, what: name, feature: "review.approve", does: "write", agent: "never",
  input: shape({ id: key("review") }), writes: [writes(reviews, { only: { status: ["approved"] } })], says: input => input.id });
const overdue = operation({ id: "reviews.mark-overdue", name, what: name, feature: "review.ask", does: "write", agent: "may",
  input: shape({ id: key("review") }), writes: [writes(reviews, { only: { status: ["overdue"] } })], says: input => input.id });
test("an unavailable team writer never shadows a solo writer of the same field, and no unavailable or person-only field is granted", async t => {
  const assign = operation({
    id: "reviews.assign", name, what: name, feature: "review.ask", does: "write", agent: "may", when: { workspace: "team" },
    input: shape({ id: key("review") }), writes: [writes(reviews, { fields: ["owner"], only: { due: ["team"] } })], says: () => "Assign",
  });
  const create = operation({
    id: "reviews.create", name, what: name, feature: "review.ask", does: "write", agent: "may",
    input: shape({ due: text(50), status: text(30) }), output: shape({ id: key("review") }),
    writes: [writes(reviews, { create: true, fields: ["owner"] })], says: () => "Request",
  });
  const of = contract({ id: "reviews", name, what: name, collections: [reviews], operations: { assign, create, decide } });
  const start = implement(of, () => ({ operations: {
    assign(tx, { id }) { tx.change(reviews, id, { owner: tx.by.person, due: "team" }); },
    decide(tx, { id }) { tx.change(reviews, id, { status: "approved" }); },
    create(tx, input) { return { id: tx.create(reviews, { owner: tx.by.person, ...input }) }; },
  } }));
  const world = new World(106), device = new Device(world, [{ of, load: async () => ({ default: start }) }], "bob");
  const orbit = await device.open();
  t.after(() => device.close());
  const agent = orbit.as({ person: "bob", agent: { id: "helper" } }, "agent");
  const { out } = await world.finish(agent.call(create, { due: "", status: "waiting" }));
  strictEqual(orbit.me.get(reviews, out.id)?.owner, "bob");
  await rejects(world.finish(agent.call(create, { due: "team", status: "waiting" })), { code: "off" });
  await rejects(world.finish(agent.call(create, { due: "", status: "approved" })), { code: "person-only" });
  strictEqual([...orbit.me.all(reviews)].length, 1);
});

const requested = event({ id: "reviews.requested", name, feature: "review.ask", of: reviews, is: "created" });
const reminders = setting({ id: "reviews.notify", name, what: name, feature: "review.ask", for: "person", level: "main", type: flag(), agent: "asks", normal: true });
const request = contract({ id: "reviews", name, what: name, collections: [reviews], operations: { ask, decide, overdue }, settings: [reminders],
  events: [requested], follows: { remind: { event: requested, runs: "once", feature: "review.ask" } } });

const letters = collection({ id: "post.letters", feature: "post.send", key: { id: key("letter") }, fields: { to: text(50) } });
const send = operation({ id: "post.send", name, what: name, feature: "post.send", does: "write", agent: "may",
  input: shape({ to: text(50) }), writes: [writes(letters, { create: true })], says: input => input.to });
const post = contract({ id: "post", name, what: name, collections: [letters], operations: { send } });
const deliver = implement(post, () => ({ operations: { send(tx, input) { tx.create(letters, input); } } }));

const inbox = collection({ id: "inbox.rows", feature: "inbox.new", key: { id: key("row") }, fields: { owner: text(50) } });
const notify = operation({ id: "inbox.add", name, what: name, feature: "inbox.new", does: "write", agent: "may",
  input: shape({ owner: text(50) }), writes: [writes(inbox, { create: true })], says: input => input.owner });
const bell = contract({ id: "inbox", name, what: name, collections: [inbox], operations: { notify } });
const ring = implement(bell, () => ({ operations: { notify(tx, input) { tx.create(inbox, input); } } }));

const review = implement(request, context => ({
  operations: {
    ask(tx, input) { return { id: tx.create(reviews, { ...input, status: "pending" }) }; },
    decide(tx, { id }) {
      if (tx.get(reviews, id)?.owner !== tx.by.person) throw new Refusal("not-allowed", "Only the assigned reviewer decides");
      tx.change(reviews, id, { status: "approved" });
    },
    overdue(tx, { id }) { if (tx.get(reviews, id)?.status === "pending") tx.change(reviews, id, { status: "overdue" }); },
  },
  follows: {
    async remind(ev, caller) {
      const row = ev.now();
      if (!row) return;
      context.work.at(row.due, row.id, async c => { await c.call(overdue, { id: row.id }); });
      if (context.setting(reminders)) await caller.call(send, { to: row.owner });
      await caller.call(notify, { owner: row.owner });
    },
  },
}));

test("review requests notify the reviewer, respect their switch and expire on time", async () => {
  const world = new World();
  const mac = new Device(world, [{ of: request, load: async () => ({ default: review }) }, { of: post, load: async () => ({ default: deliver }) }, { of: bell, load: async () => ({ default: ring }) }], "bob");
  const orbit = await mac.open();
  const agent = orbit.as({ person: "bob", agent: { id: "helper" } }, "agent");
  const input = { owner: "bob", due: new Date(world.now + 5000).toISOString() };
  const first = agent.call(ask, input);
  await world.run(world.now + 100);
  const { out } = await first;
  strictEqual([...orbit.me.all(letters)].length, 1);
  strictEqual([...orbit.me.all(inbox)].length, 1);
  await rejects(Promise.resolve(agent.call(decide, out)), { code: "person-only" });
  await rejects(Promise.resolve(orbit.as({ person: "carol" }, "window").call(decide, out, { press: orbit.press() })), /assigned reviewer/);
  const press = orbit.press();
  const approval = orbit.me.call(decide, out, { press });
  await world.run(world.now + 100);
  await approval;
  await rejects(Promise.resolve(orbit.me.call(decide, out, { press })), { code: "person-only" });
  const change = orbit.me.call(updateSettings, { set: { [reminders.id]: false }, for: "person" });
  await world.run(world.now + 100);
  await change;
  const next = await world.finish(agent.call(ask, input));
  strictEqual([...orbit.me.all(letters)].length, 1);
  strictEqual([...orbit.me.all(inbox)].length, 2);
  strictEqual(orbit.me.get(reviews, out.id)?.status, "approved");
  strictEqual(orbit.me.get(reviews, next.out.id)?.status, "overdue");
  const accepted = (await approval).act!;
  await rejects(world.finish(agent.call(undo, { act: accepted })), { code: "person-only" });
  await world.finish(orbit.me.call(undo, { act: accepted }, { press: orbit.press() }));
  strictEqual(orbit.me.get(reviews, out.id)?.status, "pending");
  await mac.close();
});

test("a solo choice follows the files, not the random person on each device", { tags: ["store.account-state"] }, async () => {
  const world = new World(), mac = new Device(world, [later], "desktop"), phone = new Device(world, [later], "phone");
  const desktop = await mac.open();
  await world.finish(desktop.me.call(updateSettings, { for: "person", set: { [showRead.id]: true } }));
  await mac.close();
  phone.disk = mac.disk.after("killed", phone.fuse);
  const mobile = await phone.open();
  strictEqual(mobile.me.setting(showRead), true);
  strictEqual(mobile.me.get(settings, "later@me")?.$.last.by?.person, "desktop");
  await phone.close();

  const colleague = new Device(world, [later], "colleague");
  colleague.disk = mac.disk.after("killed", colleague.fuse);
  for (const device of [phone, colleague]) {
    const setup = device.setup();
    device.setup = () => ({ ...setup, workspace: { kind: "team", name: "team" } });
    await device.open();
  }
  strictEqual(phone.orbit.me.setting(showRead), true);
  strictEqual(colleague.orbit.me.setting(showRead), false);
  await world.finish(phone.orbit.me.call(updateSettings, { for: "person", set: { [showRead.id]: false } }));
  strictEqual(phone.orbit.me.setting(showRead), false);
  strictEqual(phone.orbit.me.get(settings, "later@phone")?.values[showRead.id], false);
  strictEqual(phone.orbit.me.get(settings, "later@me")?.values[showRead.id], true);
  await phone.close();
  await colleague.close();
});

test("a private personal setting is absent from team files and the next person's session on the same device", async () => {
  const option = setting({ id: "later.note", feature: "later.list", agent: "may", name, what: name, for: "person", level: "main", type: text(200), normal: "", private: true });
  const of = contract({ id: "later", settings: [showRead, option] });
  const world = new World(), device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({})) }) }], "ann", { privacy: { tell() {} } });
  const enter = async (person: string) => {
    device.setup = () => ({ person, workspace: { kind: "team", name: "team" } });
    return device.open();
  };
  const value = "Use only the private harbour register.";
  const change = (scope: "team" | "person" | "device", text: string | null) =>
    world.finish(device.orbit.me.call(updateSettings, { for: scope, set: { [option.id]: text } }));
  const ann = await enter("ann");
  await change("person", value);
  strictEqual(ann.me.setting(option), value);
  strictEqual(device.disk.names().some(path => device.disk.peek(path)?.includes(value)), false);
  strictEqual(ann.me.get(settings, "later@ann/private")?.$.private, true);
  strictEqual(ann.stay(ann.as({ person: "ben" }, "window"), ann.me.signal).setting(option), "");
  for (const scope of ["device", "team"] as const) await rejects(change(scope, value), { code: "not-allowed" });
  await device.close();
  const ben = await enter("ben");
  strictEqual(ben.me.setting(option), "");
  strictEqual(ben.me.get(settings, "later@ann/private") === undefined, true);
  await change("person", "Not Ann");
  await device.close();
  const owner = await enter("ann");
  strictEqual(owner.me.setting(option), value);
  await change("person", null);
  strictEqual(owner.me.setting(option), "");
  await device.close();
});

test("the linked solo person alone keeps personal settings after sign-in", { tags: ["store.account-state"] }, async () => {
  const world = new World(), mac = new Device(world, [later], "me");
  await mac.open();
  await world.finish(mac.orbit.me.call(updateSettings, { for: "person", set: { [showRead.id]: true } }));
  await mac.close();
  for (const person of ["ann", "ben", "ann"]) {
    mac.setup = () => ({ person, workspace: { kind: "team", name: "team" } });
    await mac.open();
    strictEqual(mac.orbit.me.setting(showRead), person === "ann");
    await mac.close();
  }
});

test("two solo devices setting the same preference before meeting keep both authors and converge", { tags: ["store.account-state"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const mac = new Device(world, [later], "desktop"), phone = new Device(world, [later], "phone");
  for (const device of [mac, phone]) {
    const orbit = await device.open();
    await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [showRead.id]: device === mac } }));
  }
  for (const device of [mac, phone, mac]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  strictEqual(mac.orbit.me.setting(showRead), phone.orbit.me.setting(showRead));
  for (const device of [mac, phone]) {
    const row = device.orbit.me.get(settings, "later@me")!;
    const authors = row.$.open.flatMap(q => q.is === "other-value" ? [q.wrote.by?.person] : []);
    deepStrictEqual([row.$.last.by?.person, ...authors].sort(), ["desktop", "phone"]);
    await device.close();
  }
});

test("the first picture uses the nearest setting and a device choice never leaves the device", async () => {
  const world = new World(), mac = new Device(world, [later]);
  const orbit = await mac.open(), shown: boolean[] = [];
  const stop = orbit.me.settings([showRead], () => { shown.push(orbit.me.setting(showRead)); });
  await world.run();
  const set = (layer: "team" | "person" | "device", value: boolean | null) => world.finish(orbit.me.call(updateSettings, { set: { [showRead.id]: value }, for: layer }));
  await set("team", true);
  await set("person", false);
  await rejects(world.finish(orbit.me.call(updateSettings, { for: "person", set: { [showRead.id]: true, "later.missing": true } })), { code: "invalid" });
  strictEqual(orbit.me.setting(showRead), false);
  await set("device", true);
  strictEqual(orbit.me.setting(showRead), true);
  stop();
  deepStrictEqual(shown, [false, true, false, true]);
  await mac.close();
  const other = new Device(world, [later]);
  other.disk = mac.disk.after("killed", other.fuse);
  strictEqual((await other.open()).me.setting(showRead), false);
  const again = await mac.open();
  strictEqual(again.me.setting(showRead), true);
  await world.finish(again.me.call(updateSettings, { for: "device", set: { [showRead.id]: null } }));
  strictEqual(again.me.setting(showRead), false);
  await world.finish(again.me.call(updateSettings, { for: "person", set: { [showRead.id]: null } }));
  strictEqual(again.me.setting(showRead), true);
});

test("a device offers only usable operations, and closed callers cannot act", async () => {
  const tool = service<string>("tool", name, ["other"]);
  const hidden = operation({ id: "check.team", feature: "check.team", name, what: name, does: "read", input: shape({}), agent: "may", when: { workspace: "team" } });
  const blocked = operation({ id: "check.tool", feature: "check.tool", name, what: name, does: "read", input: shape({}), agent: "may", uses: [tool] });
  const part = contract({ id: "check", name, what: name, operations: { hidden, blocked } });
  let starts = 0;
  const device = new Device(new World(), [{ of: part, load: async () => ({ default: implement(part, () => {
    starts++;
    return { operations: { hidden() {}, blocked() {} } };
  }) }) }]);
  const orbit = await device.open();
  strictEqual(orbit.me.may(hidden).yes, false);
  strictEqual(orbit.me.may(blocked).yes, false);
  strictEqual(orbit.offered({ person: "me" }, "agent").some(op => op.id.startsWith("check.")), false);
  await rejects(Promise.resolve(orbit.me.call(blocked, {})), { code: "off" });
  strictEqual(starts, 0);
  const stop = new AbortController(), caller = orbit.as({ person: "me" }, "window", stop.signal);
  stop.abort();
  await rejects(Promise.resolve(caller.call(hidden, {})), { code: "over" });
  await device.close();
});

test("choosing a disputed title requires seeing the same alternatives", async () => {
  const world = new World(), mac = new Device(world, [later]), orbit = await mac.open();
  const { out, act } = await world.finish(orbit.me.call(addEntry, whales));
  const key = out.entry, old = orbit.me.get(entries, key)!.$.revision;
  for (const title of ["first", "second"]) {
    await world.finish(orbit.store.commit({ op: "future.rename", via: "window", by: { person: title },
      do: [{ in: entries.id, id: key, set: { title }, seen: [act!], over: { title: [act!] } }] }));
  }
  const now = orbit.me.get(entries, key)!;
  const alternative = now.$.open.find(row => row.is === "other-value");
  if (!alternative) throw new Error("missing alternative");
  const input = { of: entries.id, key, field: "title", take: alternative.wrote.act };
  await rejects(world.finish(orbit.me.call(resolveConflict, input)));
  await rejects(world.finish(orbit.me.call(resolveConflict, input, { expect: old })));
  await world.finish(orbit.me.call(resolveConflict, input, { expect: now.$.revision }));
  strictEqual(orbit.me.get(entries, key)?.title, alternative.value);
  deepStrictEqual(orbit.me.get(entries, key)?.$.open, []);
});

test("a menu way may name several places", async () => {
  const act = operation({ id: "multi.act", feature: "multi.act", name, what: name, does: "read", agent: "may", input: shape({ paths: list(text(200), 100) }) });
  const menuWay = way("menu", act, { id: "multi.menu", at: ["file", "folder", "files-multi"], group: "change" });
  const part = contract({ id: "multi", name, what: name, operations: { act }, gives: [menuWay] });
  const world = new World(), orbit = await new Device(world, [{ of: part, load: async () => ({ default: implement(part, () => ({ operations: { act() {} } })) }) }]).open();
  let offered: readonly unknown[] = [];
  orbit.me.items(ways, items => { offered = items; });
  await world.finish(orbit.still());
  deepStrictEqual((offered[0] as { data: { at: readonly string[] } }).data.at, ["file", "folder", "files-multi"]);
});
