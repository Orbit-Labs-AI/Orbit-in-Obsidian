import { appCheckArgs } from "../../kit/app-parts.ts";
// What an agent gets to read of notes, and that only their owner can add a private one, in the real Obsidian: node test/modules/context/context.app.check.ts [en|zh] [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { asks, type Handle } from "../../../src/contracts/ask.ts";
import type { Packer } from "../../../src/contracts/context.ts";
import type { FileKey } from "../../../src/contracts/document.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const shared = "Harbour.md", diary = "Private/Notebook.md", extra = "Soundings.md";
const first = say("渡船停靠西码头。", "The ferry docks at the west pier.");
const next = say("渡船停靠东码头。", "The ferry docks at the east pier.");
const secret = say("私人会面安排在周五。", "The private appointment is on Friday.");
const readings = "Depth: " + "18.5 ".repeat(500);
const session = await openOrbitApp({
  name: "context", deadlineMs: 90_000,
  seedFiles: { [shared]: first + "\n", [diary]: secret + "\n", [extra]: readings + "\n" },
});
const hand = new Hand((name, input) => session.host.cdp!.send(name, input), shots && join(shots, language + "-"));
const ready = () => hand.until("context is available", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
const note = (file: FileKey, why: Handle["why"] = "chosen"): Handle => ({ on: { to: "file", file }, why, seen: null, words: null });

await walk(session, hand, "context", ready, [
  ["only the owner may include a private note; a limited packet keeps whole notes and accounts for omissions", async () => {
    if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
    const { person, main, hidden, long, marks } = await hand.run(async (shared, diary, extra) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const register = async (path: string): Promise<FileKey> => (await orbit.me.call(orbit.named("document.ensure-key"), { path })).out.file;
      const main = await register(shared), hidden = await register(diary), long = await register(extra);
      const marks = (await orbit.me.call(orbit.named("context.record-privacy"), { keys: [main, hidden, long] })).out;
      return { person: orbit.me.me as string, main, hidden, long, marks };
    }, shared, diary, extra);
    assert.deepEqual(marks, [false, true, false]);
    const ask = (asker: string) => asks({
      key: "ferry-" + asker, asker, words: say("渡船停在哪？", "Where does the ferry dock?"), names: [],
      to: [{ agent: { person, agent: "alphaino" }, wish: null }], answer: "reply",
      about: [note(main, "here"), note(hidden), note(long)],
    })[0]!;
    const result = await hand.run(async (mine, sharedAsk, path, next) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      const point = orbit.part("context").of.points.find((p: any) => p.id === "context.packer");
      const { promise, resolve, reject } = Promise.withResolvers<Packer>();
      const stop = orbit.me.items(point, (items: any[]) => {
        const entry = items.find(item => item.id === "context.pack");
        if (!entry) reject(new Error("No context.pack contribution"));
        else entry.load().then(resolve, reject);
      });
      const packer = await promise.finally(stop);
      const own = await packer.pack(orbit.me, mine, 8_000);
      const full = await packer.pack(orbit.me, sharedAsk, 8_000);
      const tight = await packer.pack(orbit.me, sharedAsk, 1_000);
      const sources = full.sources.map(({ address, revision }) => ({ address, revision }));
      const check = async () => (await orbit.me.call(orbit.named("context.check-sources"), { sources })).out.sources;
      const before = await check(), fresh = packer.isCurrent(full);
      await app.vault.modify(app.vault.getFileByPath(path), next + "\n");
      const after = await check(), stale = !packer.isCurrent(full);
      const updated = await packer.pack(orbit.me, sharedAsk, 8_000);
      return { own, full, tight, before, after, fresh, stale, updated };
    }, ask(person), ask("visitor"), shared, next);
    const { own, full, tight, before, after, fresh, stale, updated } = result;
    assert.ok(own.hasPrivate && own.sources.some(row => row.address === hidden && row.private && row.text.includes(secret)));
    assert.deepEqual(full.sources.map(row => row.address), [main, long]);
    assert.ok(full.sources[0]!.text.includes(first));
    assert.ok(full.sources[1]!.text.includes(readings.trim()));
    assert.deepEqual(tight.sources, full.sources.slice(0, 1));
    assert.deepEqual(tight.omitted.map(row => [row.address, row.why]), [[hidden, "not-allowed"], [long, "too-long"]]);
    assert.equal(tight.limit, 1_000);
    assert.deepEqual(full.omitted.map(row => row.address), [hidden]);
    for (const packet of [full, tight, updated]) {
      assert.equal(packet.hasPrivate, false);
      assert.equal(packet.omitted[0]?.title, null);
      assert.equal(packet.omitted[0]?.why, "not-allowed");
      assert.ok(!JSON.stringify(packet).includes(secret));
      assert.doesNotMatch(JSON.stringify(packet), /Notebook/);
      assert.equal(packet.used, JSON.stringify(packet).length);
      assert.ok(packet.used <= packet.limit);
      for (const source of packet.sources) assert.equal(source.chars, source.text.length);
    }
    assert.ok(fresh && stale);
    assert.deepEqual(before.map((item: any) => item.state), ["same", "same"]);
    assert.deepEqual(after.map((item: any) => item.state), ["changed", "same"]);
    assert.notEqual(updated.sources[0]!.revision, full.sources[0]!.revision);
    assert.ok(updated.sources[0]!.text.includes(next) && !updated.sources[0]!.text.includes(first));
  }],
]);
