import assert from "node:assert/strict";
import { test } from "node:test";
import { identityModule, identityReads, page, trustDevice, unlinkRecords, type IdentityReads } from "../../src/contracts/identity.ts";
import { createComment, replyTo, listThreads } from "../../src/contracts/comment.ts";
import { ensureFile, getFile } from "../../src/contracts/document.ts";
import { privateFolder } from "../../src/contracts/guard.ts";
import { guardGit, type GuardGit } from "../../src/contracts/guard-team.ts";
import { files, offer, updateSettings, type Key, type Operation, type Options } from "../../src/kernel/index.ts";
import { modules as registry } from "../../src/modules/index.ts";
import { device as platformDevice, logKeys, person as personOf, type ThisDevice } from "../../src/platform/host/device.ts";
import { projection } from "../../src/platform/host/storage.ts";
import { deviceServices } from "../../src/platform/host/kernel.ts";
import { carrier } from "../kit/world/carriers.ts";
import { Device as KitDevice, World } from "../kit/world/world.ts";
import { domHost } from "../ui/dom-host.ts";
import { Pages } from "../ui/shell/pages.ts";
import { VaultFiles } from "../modules/document/harness.ts";

class TestWorld extends World {
  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    let done = false; const end = () => { done = true; };
    void work.then(end, end);
    for (let turn = 0; turn < 2000; turn++) { await this.run(this.now + 10); if (done) return work; }
    throw new Error("a change did not settle");
  }
}

const maintainers: string[] = [];
function makeGit(me: string): GuardGit {
  return {
    replayMaintainers: async () => ({ verified: true, genesis: "g0", maintainers: [...maintainers], diverged: false, terms: [] }),
    signerStatus: async () => ({ state: "off", required: false, pinned: null, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    verifyTeamFile: async path => ({ path, trusted: true, unverifiable: false, reason: "ok", author: me, headBlob: "b0" }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
  };
}

interface Ledger { readonly secrets: ReturnType<typeof projection>; authority: ThisDevice }
interface Seat {
  called: string; person: string; ledger: Ledger; device: KitDevice; orbit: KitDevice["orbit"]; identity: IdentityReads | undefined;
  key(): string;
}

class TeamDevice extends KitDevice {
  readonly ledger: Ledger;
  readonly called: string;
  readonly vault: VaultFiles;
  constructor(world: World, mods: any, person: string, more: any, ledger: Ledger, called: string, vault: VaultFiles) {
    super(world, mods, person, more);
    this.ledger = ledger;
    this.called = called;
    this.vault = vault;
  }
  override setup() {
    const base = super.setup();
    return {
      ...base, workspace: { kind: "team" as const, name: "Team" },
      services: [...base.services ?? [], ...deviceServices(this.ledger.authority, { name: this.called, form: "computer", called: this.called }), offer(guardGit, makeGit(this.called)), offer(files, this.vault.service)],
    };
  }
}

const keep = ["access", "identity", "guard", "document", "editor", "comment", "task", "project", "detail", "anchor"];
const mods = registry.filter(m => keep.includes(m.of.id));
const parts = ["access", "document", "editor", "comment", "task", "project", "detail", "anchor", "guard", "identity"].filter(id => mods.some(m => m.of.id === id));

async function rest(world: World, orbit: KitDevice["orbit"]) {
  for (let i = 0; i < 8; i++) { await world.finish(orbit.still()); await world.run(world.now + 50); }
}
async function openSeat(world: World, called: string, ledger: Ledger, disk?: any, local?: any): Promise<Seat> {
  const person = (await personOf(ledger.secrets, called, "en")).id;
  if (!maintainers.includes(person)) maintainers.push(person);
  const keys = logKeys(ledger.authority, person);
  const vault = new VaultFiles(() => world.now, () => {});
  for (const path of ["Notes/Standup.md", "Private/journal.md"]) vault.seed(path, "Synthetic note");
  vault.seedFolder("Notes");
  vault.seedFolder("Private");
  const device = new TeamDevice(world, mods, person, {
    device: { id: ledger.authority.id }, keys, carrier: carrier(() => true), privacy: { tell() {} },
  }, ledger, called, vault);
  if (disk) device.disk = disk;
  if (local) device.local = local;
  const orbit = await device.open();
  for (const id of parts) await world.finish(orbit.part(id).start());
  let identity: IdentityReads | undefined;
  orbit.me.items(identityReads, items => { const one = items[0] as { code?: IdentityReads } | undefined; if (one?.code) identity = one.code; });
  await rest(world, orbit);
  return { called, person, ledger, device, orbit, identity, key: () => ledger.authority.key ?? "" };
}
async function call<I, O>(world: World, s: Seat, op: Operation<I, O>, input: NoInfer<I>, options: Options = {}): Promise<O> {
  const res = await world.finish(s.orbit.me.call(op, input, op.agent === "never" ? { press: s.orbit.press(), ...options } : options));
  await rest(world, s.orbit);
  return res.out;
}
async function syncAll(world: World, ...seats: Seat[]) {
  for (let round = 0; round < 4; round++) {
    const all = new Map<string, string>();
    for (const s of seats) for (const p of s.device.disk.names("")) { const t = s.device.disk.peek(p); if (t !== undefined) all.set(p, t); }
    let changed = false;
    for (const s of seats) for (const [p, t] of all) if (s.device.disk.peek(p) !== t) { s.device.disk.put(p, t); changed = true; }
    if (changed) for (const s of seats) await world.finish(s.orbit.still());
  }
  for (const s of seats) await rest(world, s.orbit);
}
async function pair(world: World, a: Seat, b: Seat) {
  for (const [x, y] of [[a, b], [b, a]] as const) {
    await call(world, x, trustDevice, { key: y.key(), ...(x.person !== y.person && { person: y.person }) }, { press: x.orbit.press() });
  }
  await syncAll(world, a, b);
}

/** The words of the note as the person finds them: the register has to know the note, and each writer his name. */
async function discussion(world: World, who: Seat, note: Key<"file">) {
  const file = await call(world, who, getFile, { path: "Notes/Standup.md" });
  const { threads } = await call(world, who, listThreads, { on: [note], state: "all", most: 100 });
  return { note: file.is, writers: threads.flatMap(one => [one.first?.by?.name, one.last?.by?.name]) };
}

async function pressOnPage(world: World, who: Seat, label: string, source?: string) {
  const { orbit } = who.device, ui = domHost(), pages = new Pages(orbit, ui.host), place = ui.win.document.createElement("div");
  ui.win.document.body.appendChild(place);
  const buttons = () => [...place.querySelectorAll("button")].filter(one => one.textContent?.trim() === label);
  try {
    pages.open(place, identityModule, page, source ? { input: { source } } : {});
    for (let turn = 0; turn < 20 && !buttons().length; turn++) { await rest(world, orbit); ui.flushFrames(); }
    assert.equal(buttons().length, 1, label + " stands once on the page: " + place.textContent);
    buttons()[0]!.click();
    for (let turn = 0; turn < 3; turn++) { await rest(world, orbit); ui.flushFrames(); }
    assert.deepEqual(ui.errors, []);
  } finally { pages.end(); ui.dispose(); }
}

test("core-206: whose device was started anew brings his notes and comments back with one press on the page", { tags: ["identity.trust", "identity.writer", "document.move-tracking", "guard.private-folder"] }, async t => {
  const world = new TestWorld(4131);
  const linLedger: Ledger = { secrets: projection(), authority: undefined as unknown as ThisDevice };
  const chenLedger: Ledger = { secrets: projection(), authority: undefined as unknown as ThisDevice };
  linLedger.authority = await platformDevice(linLedger.secrets, async () => {});
  chenLedger.authority = await platformDevice(chenLedger.secrets, async () => {});
  const lin = await openSeat(world, "Lin Lan", linLedger);
  const chen = await openSeat(world, "Chen Mo", chenLedger);
  t.after(async () => { await chen.device.close(); });
  await syncAll(world, lin, chen);
  await pair(world, lin, chen);
  lin.orbit.setRole("maintainer");
  await call(world, lin, updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }, { press: lin.orbit.press() });
  lin.orbit.setRole(null);

  const noteKey = (await call(world, lin, ensureFile, { path: "Notes/Standup.md" })).file as Key<"file">;
  const { thread } = await call(world, lin, createComment, { on: { item: noteKey }, text: "Check the fee table." });
  await syncAll(world, lin, chen);
  await call(world, chen, replyTo, { thread, text: "Answered." });
  await syncAll(world, lin, chen);
  assert.deepEqual(await discussion(world, lin, noteKey), { note: "here", writers: ["Lin Lan", "Chen Mo"] });

  const former = lin.key();
  await lin.ledger.authority.renew("copied");
  await lin.device.close();
  const again = await openSeat(world, "Lin Lan", linLedger, lin.device.disk, lin.device.local);
  assert.equal((await discussion(world, again, noteKey)).note, "unknown");

  await pressOnPage(world, again, "Yes, confirm", former);
  assert.deepEqual(await discussion(world, again, noteKey), { note: "here", writers: ["Lin Lan", "尚未识别的人"] });
  await call(world, again, trustDevice, { key: chen.key(), person: chen.person });
  assert.deepEqual(await discussion(world, again, noteKey), { note: "here", writers: ["Lin Lan", "Chen Mo"] });

  await call(world, again, unlinkRecords, { source: former }, { press: again.orbit.press() });
  assert.deepEqual(await discussion(world, again, noteKey), { note: "unknown", writers: ["尚未识别的人", "Chen Mo"] }, "the note and name update together before a restart");
  await again.device.close();
  const { lives, hears, watching } = again.orbit.count();
  assert.deepEqual({ lives, hears, watching }, { lives: 0, hears: 0, watching: 0 }, "unloading releases the subscriptions");
  const later = await openSeat(world, "Lin Lan", linLedger, lin.device.disk, lin.device.local);
  t.after(async () => { await later.device.close(); });
  assert.equal((await discussion(world, later, noteKey)).note, "unknown", "and the rules of the former device hold no more");
});
