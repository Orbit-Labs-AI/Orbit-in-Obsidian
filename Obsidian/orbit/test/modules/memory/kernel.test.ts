import assert from "node:assert/strict";
import { test } from "node:test";
import { createEntry, entries, updateEntry, type MemoryKey } from "../../../src/contracts/memory.ts";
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
  const { mac, phone, meet, close } = await pair(5);
  const lin = await mac.write({ text: "Lin leads Atlas.", about: ["people/Lin"], details: "Since the spring." }), made = (await mac.call(createEntry, { text: "Lin is quick." }));
  await meet();
  assert.deepEqual([phone.row(lin)!.text, phone.row(lin)!.$.private, (await phone.read(lin)).details], ["Lin leads Atlas.", true, "Since the spring."]);
  const changed = await phone.correct(lin, { text: "Lin leads Atlas and Harbour." });
  await meet();
  assert.equal(mac.row(lin)!.text, "Lin leads Atlas and Harbour.");
  const now = await mac.replace(lin, { text: "Ann leads both.", since: "2027-01-01" });
  await meet();
  const merged = await phone.merge([now.entry, made.out.entry], { text: "Ann leads both, Lin is quick." });
  await meet();
  assert.deepEqual([mac.row(now.entry)!.text, mac.me.fate(entries, made.out.entry), mac.row(lin)!.until], ["Ann leads both, Lin is quick.", "deleted", "2026-12-31"]);
  await mac.undo(merged.act); await meet();
  assert.deepEqual([phone.row(now.entry)!.text, phone.row(made.out.entry)!.text], ["Ann leads both.", "Lin is quick."]);
  await phone.undo(now.act); await meet();
  assert.deepEqual([mac.row(now.entry), mac.row(lin)!.until], [undefined, null]);
  await mac.undo(changed.act!); await meet();
  await phone.undo(made.act!); await meet();
  assert.deepEqual([phone.row(lin)!.text, mac.row(made.out.entry)], ["Lin leads Atlas.", undefined]);
  await close();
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

test("after 2,000 acts at random on two devices both show the same, and no word of an entry stands in the common log", { tags: ["memory.write"], timeout: 60_000 }, async t => {
  const { world, hub, mac, phone, meet, shown, close } = await pair(11), marks = ["zebra", "quartz", "Xylophone", "whisper", "meadow"], undoable: string[] = [];
  const counts: Record<string, number> = {}, dates = Array.from({ length: 40 }, (_, n) => addDays(localDay(world.now), n - 20) as Day);
  const pick = <T>(from: readonly T[]) => world.pick(from), some = (n: number) => world.below(n) === 0;
  const about = () => [pick(["people/Xylophone Lin", "Xylophone", "Xylophone/House", "2026-12", "people/me"])], source = (n: number) => ({ at: "comment:c" + n, title: "meadow " + n, words: "whisper " + n });
  for (let n = 0; n < 2_000; n++) {
    const one = pick([mac, phone]), keys = [...one.me.all(entries)].map(row => row.key), key = keys.length ? pick(keys) : null;
    const act = !key || keys.length < 30 || some(3) ? "write" : pick(["correct", "correct", "replace", "merge", "rename", "undo", "undo"]);
    try {
      const text = `zebra ${n}`;
      if (act === "write") undoable.push((await one.call(createEntry, { text, about: about(), sources: [source(n)], ...(some(2) && { details: "quartz " + n }), ...(some(4) && { since: pick(dates) }) })).act!);
      else if (act === "correct") undoable.push((await one.correct(key!, pick([{ text }, { until: pick(dates) }, { about: { add: about() } }, { always: some(2) }]))).act!);
      else if (act === "replace") undoable.push((await one.replace(key!, { text, sources: [source(n)] })).act);
      else if (act === "merge") undoable.push((await one.merge([key!, pick(keys) as MemoryKey, pick(keys) as MemoryKey], { text })).act);
      else if (act === "rename") await one.rename("Xylophone/House", "Xylophone/house " + (n % 3));
      else if (undoable.length) await one.undo(undoable.splice(world.below(undoable.length), 1)[0]!);
      counts[act] = (counts[act] ?? 0) + 1;
    } catch (error) {
      const code = (error as { code?: string }).code;
      assert.ok(code && !["failed", "TypeError"].includes(code), String(error));
      counts["refused " + code] = (counts["refused " + code] ?? 0) + 1;
    }
    if (some(40)) { world.now += 3_600_000 * world.below(9); await meet(); }
  }
  await meet(); await meet();
  t.diagnostic(JSON.stringify(counts));
  assert.deepEqual(shown(mac), shown(phone));
  assert.ok([...mac.me.all(entries)].length > 100);
  for (const mark of marks) {
    for (const one of [mac, phone]) { assert.ok(!one.common().includes(mark), mark); assert.ok(one.common("private/log/").includes(mark), mark); }
    for (const [path, text] of hub.files) if (!path.startsWith("private/")) assert.ok(!text.includes(mark), `${mark} in ${path}`);
  }
  await close();
});
