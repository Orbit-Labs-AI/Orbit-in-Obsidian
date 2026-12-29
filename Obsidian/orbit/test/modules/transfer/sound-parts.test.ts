import assert from "node:assert/strict";
import { test } from "node:test";
import { offer, Orbit, updateSettings, files } from "../../../src/kernel/index.ts";
import { listRemarks, oldVersion, start, transferStatus } from "../../../src/contracts/transfer.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport } from "../../../src/contracts/sync.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { decisions } from "../../../src/contracts/decision.ts";
import { modules } from "../../../src/modules/index.ts";
import { registeredReaders, loadTransferSupport } from "../../../src/modules/transfer/ready.ts";
import { oldPlaces, placesOf } from "../../../src/modules/transfer/places.ts";
import { OLD_SETTINGS } from "../../../src/shared/old-settings.ts";
import { World, Device as TestDevice } from "../../kit/world/world.ts";

const fakeTransport = {
  state: { phase: "settled" as const, waiting: 0, since: "2026-09-15T12:00:00.000Z", says: null, cause: null },
  watch: () => () => {}, held: () => new Map(), choices: () => null, choose: async () => false,
  keepBranch: async () => false, followAgain: async () => false, place: () => null,
  use() {}, nudge() {}, suspend() {}, async drained() {}, async now() {},
};

test("takeover leaves faulty decision and signer-pin readers off and names left places honestly", { tags: ["transfer.import-records"] }, () => {
  const readers = registeredReaders(modules);
  assert.ok(!readers.has("decision.old"));
  assert.ok(!readers.has("guard.old-signer-pin"));
  assert.ok(oldPlaces.every(place => !place.by || readers.has(place.by)));
  assert.ok(!placesOf("vault", "Collaboration/log/flags/x.json").some(place => "by" in place && place.by === "decision.old"));
  const syncNotes = placesOf("git", "held-conflicts/x.json").find(place => place.id === "sync-notes")!;
  assert.ok("stays" in syncNotes && !syncNotes.stays.en.includes("done with it") && syncNotes.stays.en.includes("stay in .git/orbit-sync"));
  assert.ok(placesOf("git", "signers-pin.json").some(place => !("by" in place)));
  assert.ok(!OLD_SETTINGS.some(row => row.to === "sync.method"));
});

test("a vault with only left decision, ballot and set-aside sync places still ends whole and done with one Git sync line", { tags: ["transfer.import-records"] }, async t => {
  const source = new Map<string, string>([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    ["Collaboration/team/scope.json", JSON.stringify({ version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: [] })],
    ["Collaboration/team/team.json", JSON.stringify({ schema: 1, tieBreaker: "", decisionFormat: 2 })],
    ["Collaboration/log/events/2026-09/d1.json", JSON.stringify({ schema: 1, id: "d1", entity: "decision", entityId: "old-d1", actor: "ada", at: "2026-09-01T10:00:00.000Z", parents: [], patch: { title: "Old question", status: "open" } })],
    ["Collaboration/log/events/2026-09/b1.json", JSON.stringify({ schema: 1, id: "b1", entity: "ballot", entityId: "old-b1", actor: "ada", at: "2026-09-01T10:05:00.000Z", parents: [], patch: { choice: "a" } })],
    ["Notes/plan.md", "# Plan\n"],
  ]);
  const vault = {
    *all() { for (const [path, text] of source) yield { path, bytes: text.length, changed: 1, folder: false }; },
    get(path: string) { const t = source.get(path); return t !== undefined ? { path, bytes: t.length, changed: 1, folder: false } : undefined; },
    read: async (p: string) => source.get(p), bytes: async (p: string) => new TextEncoder().encode(source.get(p) ?? ""),
    write: async () => true, move: async () => false, trash: async () => {},
  };
  const world = new World(17), dev = new TestDevice(world, modules, "gh-ada");
  const base = dev.setup();
  const orbit = await world.finish(Orbit.open(dev.host(), modules, {
    ...base, workspace: { kind: "team", name: "Test" }, person: "gh-ada", language: "en",
    environment: { device: "computer", role: "maintainer" },
    services: [...(base.services ?? []), offer(files, { for: () => vault as never }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, fakeTransport as never),
      offer(oldVersion, {
        records: async () => ({ store: "team" as const, host: { paths: () => source.keys(), roster: [{ login: "ada", label: "Ada" }], read: async (p: string) => source.get(p) } }),
        read: async (p: string) => source.get(p) ?? null, devices: async () => [],
      })],
  }));
  t.after(() => world.finish(orbit.close()));
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  const r = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  const s = (await world.finish(orbit.me.call(transferStatus, {}))).out;
  const rem = (await world.finish(orbit.me.call(listRemarks, {}))).out.remarks;
  assert.equal(r.whole, true, JSON.stringify(rem.map(x => [x.is, x.kind, x.words])));
  assert.equal(s.is, "done");
  assert.equal(rem.filter(x => x.is === "unknown").length, 0);
  assert.equal(orbit.me.all(decisions).length, 0);
  const notes = rem.filter(x => x.kind === "git-sync");
  assert.equal(notes.length, 1);
  assert.ok(notes[0]!.says.en.includes("Settings → Sync") && notes[0]!.says.en.includes("sync.git"));
  void loadTransferSupport;
});
