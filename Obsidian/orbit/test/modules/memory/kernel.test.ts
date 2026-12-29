import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmEntries, createEntry, entries, updateEntry } from "../../../src/contracts/memory.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import type { Day } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { around, desk, memory, refused } from "./fixture.ts";

/** Two devices of one person who works alone; Obsidian Sync carries his private records between them. */
async function pair(seed: number) {
  const world = new World(seed), hub = new Hub(world), modules = [...around, memory];
  const mac = await desk({ world, device: new Device(world, modules, "ada") }), phone = await desk({ world, device: new Device(world, modules, "ada") });
  const meet = async () => { for (const { device } of [mac, phone, mac, phone]) await world.finish(hub.meet(device, "sync")); };
  const shown = (one: typeof mac) => [...one.me.all(entries)].map(({ $, ...row }) => [row, $.open.length]).sort(([a], [b]) => (a as { key: string }).key < (b as { key: string }).key ? -1 : 1);
  return { world, hub, mac, phone, meet, shown, close: async () => { await mac.close(); await phone.close(); } };
}

test("on two devices of one person each step arrives and each can be taken back on the other one", { tags: ["memory.write", "memory.correct", "memory.now", "memory.merge"] }, async () => {
  const { mac, phone, meet, shown, close } = await pair(5);
  const lin = await mac.write({ text: "Lin leads Atlas.", about: ["people/Lin"], details: "Since the spring.", sources: [{ at: "comment:c1", title: "Comment", words: "I lead it" }] }), quick = await mac.write("Lin is quick.");
  await meet();
  assert.deepEqual([phone.row(lin)!.text, phone.row(lin)!.$.private, (await phone.read(lin)).details], ["Lin leads Atlas.", true, "Since the spring."]);
  const steps: readonly [string, (one: typeof mac) => Promise<string>, () => unknown, unknown][] = [
    ["create", async one => (await one.call(createEntry, { text: "Ann signs." })).act!, () => phone.words({ search: "signs" }), ["Ann signs."]],
    ["correct", async one => (await one.correct(lin, { text: "Lin leads Atlas and Harbour.", about: { add: ["Work"] }, until: "2027-06-30" })).act!, () => phone.row(lin)!.about, ["people/Lin", "Work"]],
    ["replace", async one => (await one.replace(lin, { text: "Ann leads Atlas.", since: "2027-01-01" })).act, () => phone.row(lin)!.until, "2026-12-31"],
    ["merge", async one => (await one.merge([quick, lin], { text: "Lin is quick and leads Atlas." })).act, () => [phone.row(quick)!.sources.length, phone.me.fate(entries, lin)], [1, "deleted"]],
  ];
  for (const [step, take, look, expected] of steps) {
    const before = shown(mac), act = await take(mac);
    await meet();
    assert.deepEqual(await look(), expected, step);
    await phone.undo(act); await meet();
    assert.deepEqual([shown(mac), shown(phone)], [before, before], step + " taken back");
  }
  assert.equal((await mac.read(lin)).details, "Since the spring.");
  await close();
});

test("confirmation cannot overwrite two unchosen versions of the same source", { tags: ["memory.sources"] }, async () => {
  const { mac, phone, meet, close } = await pair(54);
  try {
    const at = await mac.write("Tuesday"), quote = { at, title: "Agenda", words: "Monday" };
    const entry = await mac.write({ text: "Meeting day", sources: [quote] });
    await meet();
    await mac.correct(entry, { sources: { add: [{ ...quote, title: "Plan" }] } });
    await phone.correct(entry, { sources: { add: [{ ...quote, title: "Schedule" }] } });
    await meet();
    for (const one of [mac, phone]) {
      await assert.rejects(one.call(confirmEntries, { entries: [entry] }, { expect: one.revision(entry) }), refused("two-versions"));
      assert.equal(one.row(entry)!.sources[0]!.words, "Monday");
    }
  } finally { await close(); }
});

test("words that were changed on both devices stay both until one is chosen, and nothing is written over them", { tags: ["memory.correct", "memory.merge"] }, async () => {
  const { mac, phone, meet, close } = await pair(6), entry = await mac.write({ text: "Lin is away.", details: "Until May." }), other = await mac.write("Lin is on leave.");
  await meet();
  const read = await mac.read(entry);
  await mac.correct(entry, { text: "Lin is away in May.", details: "Until June." }, { detailsDigest: read.detailsDigest });
  await phone.correct(entry, { text: "Lin is away in July.", details: "Until August." }, { detailsDigest: read.detailsDigest });
  await meet();
  for (const one of [mac, phone]) {
    await assert.rejects(one.correct(entry, { text: "Lin is here." }), refused("two-versions"));
    await assert.rejects(one.correct(entry, { details: "None." }, { detailsDigest: one.row(entry)!.details.digest }), refused("two-versions"));
    await assert.rejects(one.merge([other, entry], { text: "Lin is away." }), refused("two-versions"));
    await assert.rejects(one.replace(entry, { text: "Lin is here." }), refused("two-versions"));
  }
  await mac.correct(entry, { until: "2027-05-31" });
  assert.deepEqual([mac.row(entry)!.until, mac.row(entry)!.$.open.map(one => "field" in one && one.field).sort()], ["2027-05-31", ["details", "text"]]);
  await close();
});

test("a list that was read before somebody wrote elsewhere can't be used to write over it", { tags: ["memory.correct", "memory.merge"] }, async () => {
  const { mac, phone, meet, close } = await pair(7), a = await mac.write("Lin is away."), b = await mac.write("Lin is on leave.");
  await meet();
  const [seen, both] = [phone.revision(a), phone.revision(a, b)];
  await mac.correct(a, { text: "Lin is away until May.", details: "Told by phone." });
  await meet();
  await assert.rejects(phone.call(updateEntry, { entry: a, set: { text: "Lin is here." } }, { expect: seen }), refused("changed"));
  await assert.rejects(phone.call(updateEntry, { entry: a, set: { details: "Else." } }, { expect: seen }), refused("unread"));
  await assert.rejects(phone.merge([a, b], { text: "Lin is away." }).then(() => undefined, async () => { throw new Error("the fresh revisions are fine"); }).then(() => phone.call(updateEntry, { entry: a, set: { text: "Older." } }, { expect: both })), refused("changed"));
  assert.equal((await phone.read(a)).details, "Told by phone.");
  await close();
});

for (const seed of [11, 12, 13, 14]) test(`after 500 acts at random on two devices both show the same, and no word of an entry stands in the common log (${seed})`, { tags: ["memory.write"], timeout: 60_000 }, async t => {
  const { world, hub, mac, phone, meet, shown, close } = await pair(seed), marks = ["zebra", "quartz", "Xylophone", "whisper", "meadow"], undoable: string[] = [], unexpected: string[] = [];
  const counts: Record<string, number> = {}, dates = Array.from({ length: 40 }, (_, n) => addDays(localDay(world.now), n - 20) as Day);
  const pick = <T>(from: readonly T[]) => world.pick(from), some = (n: number) => world.below(n) === 0, happened = (what: string) => { counts[what] = (counts[what] ?? 0) + 1; };
  const about = () => [pick(["people/Xylophone Lin", "Xylophone", "Xylophone/House", "2026-12", "people/me"])], source = (n: number) => ({ at: "comment:c" + n, title: "meadow " + n, words: "whisper " + n });
  for (let n = 0; n < 500; n++) {
    const one = pick([mac, phone]), keys = [...one.me.all(entries)].map(row => row.key), key = keys.length ? pick(keys) : null, text = `zebra ${n}`;
    const steps = {
      write: () => one.call(createEntry, { text, about: about(), sources: [source(n)], ...(some(2) && { details: "quartz " + n }), ...(some(4) && { since: pick(dates) }) }),
      correct: () => one.correct(key!, pick([{ text }, { until: pick(dates) }, { about: { add: about() } }, { always: some(2) }])),
      replace: () => one.replace(key!, { text, sources: [source(n)] }),
      merge: () => one.merge([key!, pick(keys), pick(keys)], { text }),
      rename: async () => { await one.rename("Xylophone/House", "Xylophone/house " + (n % 3)); },
      undo: async () => { if (undoable.length) await one.undo(undoable.splice(world.below(undoable.length), 1)[0]!); },
    } satisfies Record<string, () => Promise<{ readonly act?: string | undefined } | void>>;
    const act: keyof typeof steps = !key || keys.length < 30 || some(3) ? "write" : pick(["correct", "correct", "replace", "merge", "rename", "undo", "undo"] as const);
    try {
      const done: { readonly act?: string | undefined } | void = await steps[act]();
      if (done?.act) undoable.push(done.act);
      happened(act);
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      if (!["missing", "not-before", "backwards", "two-versions", "too-much", "not-several", "changed", "conflict"].includes(code ?? "")) unexpected.push(`${act} refused ${code}: ${message}`);
      happened("refused " + code);
    }
    if (some(40)) { world.now += 3_600_000 * world.below(9); await meet(); }
  }
  await meet(); await meet();
  t.diagnostic(JSON.stringify(counts));
  assert.deepEqual(unexpected, []);
  assert.deepEqual(shown(mac), shown(phone));
  assert.ok([...mac.me.all(entries)].length > 30);
  for (const mark of marks) {
    for (const one of [mac, phone]) { assert.ok(!one.common().includes(mark), mark); assert.ok(one.common("private/log/").includes(mark), mark); }
    for (const [path, text] of hub.files) if (!path.startsWith("private/")) assert.ok(!text.includes(mark), `${mark} in ${path}`);
  }
  await close();
});
