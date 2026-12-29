import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { after, before, test, type TestContext } from "node:test";
import { beginStart, type Lines, type PartData } from "../../../src/contracts/config.ts";
import { getIdentity, identityModule, identityReads, listDevices, renewDevice, update, type IdentityReads } from "../../../src/contracts/identity.ts";
import { createTask, listTasks, tasks as taskRecords } from "../../../src/contracts/task.ts";
import { lookPart } from "../../../src/contracts/ui.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { begun, firstStart } from "../../../src/modules/config/start.ts";
import type { Screens } from "../../../src/ui/index.ts";
import { createStandinStay } from "../../modules/config/standin.ts";
import { taskModules } from "../../modules/task/fixture.ts";
import { domHost } from "../../ui/dom-host.ts";
import { collection, contract, flag, implement, key, leaving, operation, shape, text, writes, type Module, type Orbit } from "../../../src/kernel/index.ts";
import { pageSays } from "../../../src/modules/identity/page.ts";
import { phone } from "../../../src/platform/host/disk.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { changePerson, currentOf, discoverVaultPersons, type PersonChange, type Roster } from "../../../src/platform/host/people.ts";
import { createFakeClock } from "../obsidian-sync/fake-app.ts";
import type { PendingIdentity, Running } from "../../../src/platform/host/start.ts";

const noteName = { en: "Note", zh: "笔记" };
const noteFeature = "note.write";
const notes = collection({
  id: "note.notes",
  key: { id: key("note") },
  fields: { title: text(200) },
  shownAs: "title",
  feature: noteFeature,
});
const writeNote = operation({
  id: "note.write",
  name: noteName,
  what: noteName,
  feature: noteFeature,
  does: "write",
  agent: "may",
  says: input => input.title,
  input: shape({ title: text(200), secret: flag() }),
  output: key("note"),
  writes: [writes(notes, { create: true })],
});
const listNotes = operation({
  id: "note.list",
  name: noteName,
  what: noteName,
  feature: noteFeature,
  does: "read",
  agent: "may",
  input: shape({}),
  output: text(4000),
});
const noteContract = contract({
  id: "note",
  name: noteName,
  collections: [notes],
  operations: { writeNote, listNotes },
});
const noteModule: Module = {
  of: noteContract,
  load: async () => ({
    default: implement(noteContract, () => ({
      operations: {
        writeNote: (tx, { title, secret }) => tx.create(notes, { title }, { private: secret }),
        listNotes: async (_, eye) =>
          [...eye.all(notes)]
            .map(row => row.title + (row.$.private ? " [private]" : ""))
            .sort()
            .join(" | "),
      },
    })),
  }),
};

const coreModules: readonly Module[] = [
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  noteModule,
];

function memoryProfile(t: TestContext, seed = new Map<string, unknown>(), onCommit?: (keys: readonly string[]) => void) {
  const rows = new Map<string, unknown>(seed);
  const request = (result: unknown) => {
    const one: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => one.onsuccess?.());
    return one;
  };
  let written: string[] = [];
  const store = {
    transaction: { commit() {} },
    getAll: (k: string) => request(rows.has(k) ? [structuredClone(rows.get(k))] : []),
    put: (value: unknown, k: string) => { rows.set(k, structuredClone(value)); written.push(k); },
    delete: (k: string) => { rows.delete(k); written.push("-" + k); },
    openKeyCursor(from: string) {
      const keys = [...rows.keys()].filter(k => k >= from).sort();
      const one: { result: unknown; onsuccess?: () => void } = { result: null };
      const step = () => {
        const k = keys.shift();
        one.result = k === undefined ? null : { key: k, continue: () => queueMicrotask(step) };
        one.onsuccess?.();
      };
      queueMicrotask(step);
      return one;
    },
  };
  const db = {
    close() {},
    transaction() {
      const tx: { oncomplete?: () => void; objectStore: () => typeof store } = { objectStore: () => store };
      setImmediate(() => {
        const batch = written;
        written = [];
        if (batch.length) onCommit?.(batch);
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  Object.assign(globalThis, { indexedDB: { open: () => request(db) }, IDBKeyRange: { lowerBound: (k: string) => k } });
  t.after(() => { Reflect.deleteProperty(globalThis, "indexedDB"); });
  return { rows, store };
}

function memoryVault(seedFiles = new Map<string, string>(), seedDirs = new Set<string>()) {
  const files = new Map<string, string>(seedFiles);
  const dirs = new Set<string>(seedDirs);
  let now = 1;
  const times = new Map<string, number>();
  for (const k of files.keys()) times.set(k, now++);
  const clean = (p: string) => p.replace(/^\/+|\/+$/g, "");
  const ensureParents = (p: string) => {
    const parts = clean(p).split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  };
  return {
    snapshot: (): readonly [Map<string, string>, Set<string>] => [new Map(files), new Set(dirs)],
    async stat(path: string) {
      const p = clean(path);
      if (files.has(p)) return { type: "file" as const, size: Buffer.byteLength(files.get(p)!), ctime: 1, mtime: times.get(p) ?? 1 };
      if (!p || dirs.has(p)) return { type: "folder" as const, size: 0, ctime: 1, mtime: 1 };
      return null;
    },
    async list(path: string) {
      const p = clean(path);
      const prefix = p ? p + "/" : "";
      const outFiles: string[] = [];
      const outFolders = new Set<string>();
      for (const f of files.keys()) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash < 0) outFiles.push(f);
        else outFolders.add(prefix + rest.slice(0, slash));
      }
      for (const d of dirs) {
        if (!d || !d.startsWith(prefix)) continue;
        const rest = d.slice(prefix.length);
        const slash = rest.indexOf("/");
        outFolders.add(prefix + (slash < 0 ? rest : rest.slice(0, slash)));
      }
      return { files: outFiles.sort(), folders: [...outFolders].sort() };
    },
    async read(path: string) {
      const p = clean(path);
      if (!files.has(p)) throw new Error("ENOENT: " + p);
      return files.get(p)!;
    },
    async write(path: string, data: string) {
      const p = clean(path);
      ensureParents(p);
      files.set(p, data);
      times.set(p, ++now);
    },
    async readBinary(path: string) {
      return Uint8Array.from(Buffer.from(await this.read(path), "latin1")).buffer;
    },
    async writeBinary(path: string, data: ArrayBuffer) {
      await this.write(path, Buffer.from(data).toString("latin1"));
    },
    async mkdir(path: string) {
      const p = clean(path);
      if (!p) return;
      ensureParents(p);
      dirs.add(p);
    },
    async rename(from: string, to: string) {
      const a = clean(from), b = clean(to);
      if (!files.has(a)) throw new Error("ENOENT: " + a);
      ensureParents(b);
      files.set(b, files.get(a)!);
      times.set(b, ++now);
      files.delete(a);
    },
    async remove(path: string) {
      const p = clean(path);
      files.delete(p);
      dirs.delete(p);
    },
  };
}

function stubEnv(_t?: TestContext) {}
let cleanupEnv: (() => Promise<void>) | undefined;
before(() => {
  const win = new EventTarget() as Window & typeof globalThis;
  const doc = new EventTarget() as Document & { visibilityState: string };
  doc.visibilityState = "visible";
  const storage = new Map<string, string>();
  const locks = new Map<string, Promise<void>>();
  const nav = {
    locks: {
      request(name: string, optionsOrRun: { signal?: AbortSignal; ifAvailable?: boolean } | ((lock: object | null) => Promise<unknown>), maybeRun?: (lock: object | null) => Promise<unknown>) {
        const opts = typeof optionsOrRun === "function" ? {} : optionsOrRun;
        const run = typeof optionsOrRun === "function" ? optionsOrRun : maybeRun!;
        if (opts.ifAvailable && locks.has(name)) return Promise.resolve(run(null));
        const prev = locks.get(name) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>(resolve => { release = resolve; });
        const tail = prev.then(() => next);
        locks.set(name, tail);
        return prev.then(() => {
          if (opts.signal?.aborted) throw opts.signal.reason;
          return run({});
        }).finally(() => {
          release();
          if (locks.get(name) === tail) locks.delete(name);
        });
      },
    },
  };
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    sessionStorage: globalThis.sessionStorage,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    navigator: globalThis.navigator,
  };
  Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, "requestAnimationFrame", { value: (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 0) as unknown as number, configurable: true, writable: true });
  Object.defineProperty(globalThis, "cancelAnimationFrame", { value: (id: number) => clearTimeout(id), configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", {
    value: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
      clear: () => { storage.clear(); },
    },
    configurable: true,
    writable: true,
  });
  const hooks = registerHooks({
    resolve: (name, context, next) => name === "obsidian" ? { url: "stub:obsidian-ps", shortCircuit: true } : next(name, context),
    load: (url, context, next) => url === "stub:obsidian-ps"
      ? {
          format: "module",
          shortCircuit: true,
          source: "export const Platform = { isMobile: true, isTablet: false, isIosApp: false, isMacOS: false, isWin: false }; export class Notice { hide() {} } export class ButtonComponent { setButtonText() { return this; } setCta() { return this; } onClick() { return this; } } export class Modal { setTitle() {} open() {} close() {} contentEl = { createEl() {}, createDiv() {} }; }",
        }
      : next(url, context),
  });
  cleanupEnv = async () => {
    await new Promise(r => setTimeout(r, 30));
    hooks.deregister();
    Object.defineProperty(globalThis, "window", { value: saved.window, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", { value: saved.document, configurable: true, writable: true });
    Object.defineProperty(globalThis, "requestAnimationFrame", { value: saved.requestAnimationFrame, configurable: true, writable: true });
    Object.defineProperty(globalThis, "cancelAnimationFrame", { value: saved.cancelAnimationFrame, configurable: true, writable: true });
    Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: saved.sessionStorage, configurable: true, writable: true });
  };
});
after(async () => { await cleanupEnv?.(); });

async function makeTeamed(adapter: ReturnType<typeof memoryVault>) {
  await adapter.mkdir("Collaboration");
  await adapter.write("Collaboration/store.json", "{}");
}

function makeFakeApp(adapter: ReturnType<typeof memoryVault>, extra: { appId?: string; config?: Record<string, unknown> } = {}) {
  const vaultEvents = new Map<string, Set<(...args: unknown[]) => void>>();
  const on = (name: string, fn: (...args: unknown[]) => void) => {
    let set = vaultEvents.get(name);
    if (!set) vaultEvents.set(name, set = new Set());
    set.add(fn);
    return { name, fn };
  };
  const offref = (ref: { name: string; fn: (...args: unknown[]) => void }) => {
    vaultEvents.get(ref.name)?.delete(ref.fn);
  };
  const emit = (name: string, ...args: unknown[]) => {
    for (const fn of [...(vaultEvents.get(name) ?? [])]) fn(...args);
  };
  const config = extra.config ?? {};
  const app = {
    appId: extra.appId ?? "vault-one",
    isMobile: true,
    vault: {
      configDir: ".obsidian",
      getName: () => "Vault",
      getConfig: (k: string) => config[k],
      adapter,
      on,
      offref,
    },
  };
  return { app: app as never, emit };
}

interface SeatHarness {
  running: Running;
  said: string[];
  pending: PendingIdentity | undefined;
  readonly orbit: Orbit;
  readonly identity: IdentityReads;
  restartDone: Promise<void>;
  writeNote(title: string, secret: boolean): Promise<void>;
  listNotes(): Promise<string>;
  setDraft(k: string, v: string): Promise<void>;
  getDraft(k: string): Promise<string | undefined>;
  change(target: PersonChange): Promise<void>;
  renew(input: { before: "me" | "other"; person?: string }): Promise<void>;
  close(): Promise<void>;
  emitVault(name: string, ...args: unknown[]): void;
}

async function openSeat(
  t: TestContext,
  adapter: ReturnType<typeof memoryVault>,
  opts: { appId?: string; tablet?: boolean; config?: Record<string, unknown>; onAskIdentity?: (p: PendingIdentity) => void; extraModules?: readonly Module[] } = {},
): Promise<SeatHarness> {
  const { start } = await import("../../../src/platform/host/start.ts");
  const { app, emit } = makeFakeApp(adapter, opts);
  const said: string[] = [];
  let currentWindow: ReturnType<typeof start> | undefined;
  let running!: Running;
  let pending: PendingIdentity | undefined;
  let reader!: IdentityReads;
  let restartDone = Promise.resolve();
  let serial = 0;
  let closed = false;

  const startOnce = () => {
    const previous = currentWindow;
    const myTurn = ++serial;
    restartDone = (async () => {
      if (previous) await previous.close();
      if (closed || serial !== myTurn) return;
      currentWindow = start(app, [...coreModules, ...opts.extraModules ?? []], {}, words => { said.push(words.en); }, {
        version: "0.1.0-dev.24",
        language: () => "en",
        device: hostDevice({ isIosApp: true, isTablet: !!opts.tablet }), clock: createFakeClock(),
        restart: () => { startOnce(); },
        leave: async () => {
          await running?.orbit.leaving();
        },
        askIdentity: p => {
          pending = p;
          opts.onAskIdentity?.(p);
        },
      });
      try {
        running = await currentWindow.ready;
        if (closed || serial !== myTurn) return;
        pending = running.pendingIdentity;
        await running.orbit.part("note").start();
        await running.orbit.part("identity").start();
        await running.orbit.caughtUp();
        await running.orbit.still();
        if (closed || serial !== myTurn || running.orbit.me.signal.aborted) return;
        await new Promise<void>(resolve => {
          if (running.orbit.me.signal.aborted) return resolve();
          const stop = () => resolve();
          running.orbit.me.signal.addEventListener("abort", stop, { once: true });
          running.orbit.me.items(identityReads, ([item]) => {
            if (item?.code) {
              reader = item.code;
              running.orbit.me.signal.removeEventListener("abort", stop);
              resolve();
            }
          });
        });
      } catch (error) {
        if (closed || serial !== myTurn || running?.orbit?.me?.signal.aborted) return;
        if ((error as { code?: string })?.code === "off") return;
        throw error;
      }
    })();
  };

  const settle = async () => {
    const deadline = Date.now() + 2000;
    for (;;) {
      const current = restartDone;
      await current;
      if (closed) break;
      if (running?.orbit?.me?.signal.aborted) {
        if (Date.now() > deadline) {
          throw new Error("stuck aborted: problems=" + JSON.stringify(running.orbit.problems.map(p => String(p.error))) + " said=" + JSON.stringify(said) + " person=" + running.orbit.person);
        }
        await new Promise(r => setTimeout(r, 10));
        continue;
      }
      await new Promise(r => setTimeout(r, 15));
      if (restartDone === current && !running?.orbit?.me?.signal.aborted) break;
    }
  };

  startOnce();
  await settle();

  const harness: SeatHarness = {
    get running() { return running; },
    get orbit() { return running.orbit; },
    get identity() { return reader; },
    said,
    get pending() { return pending; },
    get restartDone() { return restartDone; },
    async writeNote(title, secret) {
      await running.orbit.me.call(writeNote, { title, secret }, { press: running.orbit.press() });
      await running.orbit.still();
    },
    async listNotes() {
      await running.orbit.caughtUp();
      await running.orbit.still();
      return (await running.orbit.me.call(listNotes, {})).out;
    },
    async setDraft(k, v) {
      await running.orbit.host.local.write("draft/" + k, v);
    },
    async getDraft(k) {
      return running.orbit.host.local.read("draft/" + k);
    },
    async change(target) {
      const before = restartDone;
      await running.changePerson(target);
      if (restartDone !== before) await settle();
    },
    async renew(input) {
      const prev = running.orbit;
      const before = restartDone;
      const aborted = new Promise<void>(resolve => prev.me.signal.addEventListener("abort", () => resolve(), { once: true }));
      await prev.me.call(renewDevice, input, { press: prev.press() });
      await aborted;
      while (restartDone === before) await new Promise(r => setTimeout(r, 5));
      await settle();
    },
    async close() {
      closed = true;
      await currentWindow?.close();
    },
    emitVault: emit,
  };
  t.after(async () => { await harness.close(); });
  return harness;
}

test("proof 1 + rule 4: private stays private on the same device (solo and team) while own second device stays visible", { tags: ["identity.devices", "identity.trust"] }, async t => {
  stubEnv(t);
  memoryProfile(t);
  const adapter = memoryVault();

  const dev1 = await openSeat(t, adapter, { appId: "vault-dev1" });
  await dev1.writeNote("Ada shared", false);
  await dev1.writeNote("Ada secret", true);
  assert.equal(await dev1.listNotes(), "Ada secret [private] | Ada shared");
  const adaId = dev1.orbit.person;

  await dev1.renew({ before: "other" });
  const benId = dev1.orbit.person;
  assert.notEqual(benId, adaId);
  assert.equal(await dev1.listNotes(), "Ada shared", "Ben must not read Ada's solo private note");
  await dev1.writeNote("Ben secret", true);
  assert.equal(await dev1.listNotes(), "Ada shared | Ben secret [private]");

  const dev2Adapter = memoryVault();
  const dev2 = await openSeat(t, dev2Adapter, { appId: "vault-dev2" });
  await dev2.writeNote("Ada phone private", true);
  await dev2.close();
  for (const [path, content] of dev2Adapter.snapshot()[0]) {
    if (path.startsWith("Orbit-Ob/")) await adapter.write(path, content);
  }

  await dev1.renew({ before: "other", person: adaId });
  assert.equal(dev1.orbit.person, adaId);
  const adaSoloSeen = await dev1.listNotes();
  assert.ok(adaSoloSeen.includes("Ada secret [private]"), "Ada sees her own private note");
  assert.ok(adaSoloSeen.includes("Ada phone private [private]"), "Ada's own second device's solo private record stays visible");
  assert.ok(!adaSoloSeen.includes("Ben secret"), "Ada must not see Ben's private note");

  await dev1.renew({ before: "other", person: benId });
  await dev1.close();
  await makeTeamed(adapter);

  const benTeam = await openSeat(t, adapter, { appId: "vault-dev1" });
  assert.equal(benTeam.orbit.person, benId);
  const benTeamSeen = await benTeam.listNotes();
  assert.ok(benTeamSeen.includes("Ben secret [private]"), "Ben keeps his own private note after team arrives");
  assert.ok(!benTeamSeen.includes("Ada secret"), "Ben never sees Ada's private note after team arrives");

  await benTeam.renew({ before: "other", person: adaId });
  assert.equal(benTeam.orbit.person, adaId);
  const adaTeamSeen = await benTeam.listNotes();
  assert.ok(adaTeamSeen.includes("Ada secret [private]"), "Returning Ada sees her own private note in team");
  assert.ok(!adaTeamSeen.includes("Ben secret"), "Returning Ada never sees Ben's private note in team");
});

test("proof 2 + rule 2: first sign-in claims present area (never root owner) and existing name returns while keeping nameless visitor in list", { tags: ["identity.devices", "identity.trust"] }, async t => {
  stubEnv(t);
  memoryProfile(t);
  const adapter = memoryVault();
  await makeTeamed(adapter);

  const seat = await openSeat(t, adapter);
  const adaAnonId = seat.orbit.person;
  await seat.setDraft("comment/a", "Ada unsent");

  await seat.renew({ before: "other" });
  assert.equal(await seat.getDraft("comment/a"), undefined);
  await seat.setDraft("comment/b", "Ben unsent");

  await seat.change({ kind: "signIn", name: "ben" });
  assert.equal(seat.orbit.person, "ben");
  assert.equal(await seat.getDraft("comment/b"), "Ben unsent", "Ben's first sign-in must keep Ben's drafts");
  assert.equal(await seat.getDraft("comment/a"), undefined, "Ben must not claim Ada's root area");

  await seat.renew({ before: "other" });
  const guestId = seat.orbit.person;
  await seat.setDraft("comment/g", "Guest unsent");

  await seat.change({ kind: "signIn", name: "ben" });
  assert.equal(seat.orbit.person, "ben");
  assert.equal(await seat.getDraft("comment/b"), "Ben unsent");
  assert.equal(await seat.getDraft("comment/g"), undefined);
  const benOthers = (await seat.orbit.me.call(getIdentity, {})).out.others;
  assert.ok(benOthers.some(p => p.id === adaAnonId), "Ada stays in roster");
  assert.ok(benOthers.some(p => p.id === guestId), "Nameless guest stays in roster");

  await seat.renew({ before: "other", person: guestId });
  assert.equal(seat.orbit.person, guestId);
  assert.equal(await seat.getDraft("comment/g"), "Guest unsent");

  await seat.renew({ before: "other", person: adaAnonId });
  assert.equal(seat.orbit.person, adaAnonId);
  assert.equal(await seat.getDraft("comment/a"), "Ada unsent");
});

test("proof 3 + proof 4 + rules 3, 5, 7: nameless return via list, outgoing called name saved, former device is was-mine with zero rights, old keys retired, userName ignored", { tags: ["identity.devices", "identity.trust", "identity.writer"] }, async t => {
  stubEnv(t);
  const { rows } = memoryProfile(t);
  const adapter = memoryVault();
  await makeTeamed(adapter);

  const seat = await openSeat(t, adapter, { config: { userName: "StaleVaultUserName" } });
  const adaInitial = (await seat.orbit.me.call(getIdentity, {})).out;
  assert.equal(adaInitial.called, "", "Rule 7: vault userName config is ignored");
  await seat.orbit.me.call(update, { called: "Ada L" }, { press: seat.orbit.press() });
  await seat.orbit.still();
  await seat.setDraft("comment/a", "Ada unsent");
  await seat.writeNote("Ada written before", false);

  const adaOldKey = adaInitial.key!;
  const adaOldDevice = adaInitial.device;
  const adaId = seat.orbit.person;
  const adaSigned = await seat.running.host.device.sign("delivery", JSON.stringify({ by: { person: adaId }, device: adaOldDevice, text: "hi" }));

  await seat.renew({ before: "other" });
  const benInfo = (await seat.orbit.me.call(getIdentity, {})).out;
  assert.notEqual(benInfo.person, adaId);
  assert.equal(await seat.getDraft("comment/a"), undefined);
  const adaListed = benInfo.others.find(p => p.id === adaId);
  assert.ok(adaListed, "Ada appears in Ben's device list");
  assert.equal(adaListed.name, "Ada L", "Outgoing called name was saved to roster");
  assert.match(adaListed.lastDay, /^\d{4}-\d{2}-\d{2}$/);

  const retiredAda = [...rows.values()].find(
    (v): v is { id?: string; key?: string; privateKey?: unknown; retired?: boolean } =>
      typeof v === "object" && v !== null && (v as { key?: string }).key === adaOldKey,
  );
  assert.equal(retiredAda?.retired, true, "Rule 5: old key retired in place");
  assert.equal(retiredAda?.id, adaOldDevice);
  assert.equal(retiredAda?.privateKey, undefined, "Rule 5: privateKey removed so old key can never sign");

  await assert.rejects(
    async () => { await seat.orbit.me.call(renewDevice, { before: "other", person: "not-in-list" }, { press: seat.orbit.press() }); },
    { code: "unknown" },
  );

  await seat.renew({ before: "other", person: adaId });
  assert.equal(seat.orbit.person, adaId);
  assert.equal(await seat.getDraft("comment/a"), "Ada unsent");

  const [backInfo, backRows] = await Promise.all([
    seat.orbit.me.call(getIdentity, {}),
    seat.orbit.me.call(listDevices, {}),
  ]);
  assert.notEqual(backInfo.out.key, adaOldKey);
  const formerRow = backRows.out.find(r => r.source === adaOldKey);
  assert.ok(formerRow, "Former device row exists");
  assert.equal(formerRow.is, "was-mine", "Proof 4: shown as was-mine, not waiting/not-mine/other");
  assert.equal(formerRow.former, true, "Proof 4: former flag is set");
  const says = pageSays(backInfo.out, backRows.out, []);
  assert.equal(says.asks, null, "No bar asks a question she cannot answer");
  assert.deepEqual(says.bars, []);

  const wrote = { by: { person: adaId }, device: adaOldDevice };
  assert.equal(seat.identity.byline(wrote).you, true, "Words from former device link to Ada");
  assert.equal(seat.identity.byline(wrote).sure, "named");
  assert.equal(seat.identity.vouches(adaOldKey, adaOldDevice, adaId), false, "Former device has zero rights");
  assert.equal(seat.identity.author(wrote), null, "Former device grants no author right");
  assert.equal(seat.identity.who(adaId, { device: adaOldDevice }), null);
  assert.equal((await seat.identity.verify("delivery", adaSigned)).ok, false);
});

test("rule 6 (C5 + C6 + R): leaving writes with old key, team arrival during leaving still lands on next person, double press is safe", { tags: ["identity.trust", "identity.devices"] }, async t => {
  stubEnv(t);
  memoryProfile(t);

  const adapterC6 = memoryVault();
  const seatC6 = await openSeat(t, adapterC6, { appId: "vault-c6" });
  const oldKey = (await seatC6.orbit.me.call(getIdentity, {})).out.key!;
  let leaveWriteError: unknown = null;
  seatC6.orbit.me.on(leaving, async () => {
    try {
      await seatC6.orbit.me.call(writeNote, { title: "Saved during leaving", secret: false }, { press: seatC6.orbit.press() });
    } catch (err) {
      leaveWriteError = err;
    }
  });
  await seatC6.renew({ before: "me" });
  assert.equal(leaveWriteError, null, "C6: shared log write during leaving must succeed with old key");
  assert.equal(await seatC6.listNotes(), "Saved during leaving");
  assert.notEqual((await seatC6.orbit.me.call(getIdentity, {})).out.key, oldKey);
  await seatC6.close();

  const adapterC5 = memoryVault();
  const seatC5 = await openSeat(t, adapterC5, { appId: "vault-c5" });
  await seatC5.change({ kind: "signIn", name: "ada" });
  await seatC5.setDraft("comment/a", "Ada draft");
  seatC5.orbit.me.on(leaving, async () => {
    await makeTeamed(adapterC5);
    seatC5.emitVault("create", { path: "Collaboration/store.json" });
  });
  await seatC5.renew({ before: "other" });
  assert.notEqual(seatC5.orbit.person, "ada", "C5: team arrival during leaving must still switch to next person");
  assert.equal(seatC5.orbit.me.workspace.kind, "team");
  assert.equal(await seatC5.getDraft("comment/a"), undefined);
  await seatC5.close();

  for (const [first, second] of [["me", "other"], ["other", "me"]] as const) {
    const adapterR = memoryVault();
    const seatR = await openSeat(t, adapterR, { appId: "vault-r-" + first + "-" + second });
    const startPerson = seatR.orbit.person;
    const prevOrbit = seatR.orbit;
    const before = seatR.restartDone;
    const press = async (choice: "me" | "other") => {
      try {
        await prevOrbit.me.call(renewDevice, { before: choice }, { press: prevOrbit.press() });
        return "done";
      } catch (err) {
        return (err as { code?: string }).code ?? String(err);
      }
    };
    const [r1, r2] = await Promise.all([press(first), press(second)]);
    while (seatR.restartDone === before) await new Promise(r => setTimeout(r, 5));
    await seatR.restartDone;
    assert.equal(r1, "done");
    assert.ok(r2 === "over" || r2 === "off", "R: the second press must find a retired identity or a closed session");
    assert.equal(seatR.orbit.person === startPerson, first === "me");
    await seatR.close();
  }
});

for (const choice of ["ada", "new"]) {
  test(`team key loss: choosing ${choice} never leaves a switch back to the damaged profile`, { tags: ["identity.devices", "identity.trust"] }, async t => {
    const vault = memoryVault(), profile = memoryProfile(t);
    await makeTeamed(vault);
    const first = await openSeat(t, vault);
    await first.change({ kind: "signIn", name: "ada" });
    await first.writeNote("Shared", false);
    await first.writeNote("Hidden", true);
    await first.setDraft("note", "still local");
    const { id, key } = first.running.host.device;
    await first.close();
    const row = [...profile.rows.keys()].find(k => k.endsWith("/device"))!;
    profile.rows.set(row, { id, key });
    const recovered = await openSeat(t, vault);
    await recovered.pending!.choose(choice);
    await recovered.restartDone;
    const replacement = recovered.orbit.person;
    assert.notEqual(replacement, "ada");
    assert.equal(recovered.identity.vouches(key!, id, "ada"), false);
    assert.equal(recovered.identity.byline({ by: { person: "ada" }, device: id }).you, choice === "ada");
    assert.equal(recovered.identity.here().others.some(other => other.id === "ada"), false);
    await assert.rejects(recovered.renew({ before: "other", person: "ada" }), { code: "unknown" });
    assert.equal(recovered.orbit.person, replacement);
    assert.equal(await recovered.getDraft("note"), undefined);
    assert.equal(await recovered.listNotes(), "Shared");
    const roster = profile.rows.get(row.slice(0, -"device".length) + "persons") as Roster;
    assert.equal(currentOf(roster).former?.some(d => d.key === key) ?? false, choice === "ada");
    await recovered.close();
  });
}

test("team key loss with two local members: choosing bob quarantines bob and ada and links their history only", { tags: ["identity.devices", "identity.trust"] }, async t => {
  const vault = memoryVault(), profile = memoryProfile(t);
  await makeTeamed(vault);
  const first = await openSeat(t, vault);
  await first.change({ kind: "signIn", name: "bob" });
  await first.writeNote("Bob shared", false);
  await first.writeNote("Bob hidden", true);
  await first.setDraft("bob", "bob draft");
  await first.change({ kind: "signIn", name: "ada" });
  await first.writeNote("Ada shared", false);
  await first.writeNote("Ada hidden", true);
  await first.setDraft("ada", "ada draft");
  const { id, key } = first.running.host.device;
  await first.close();
  const personsKey = [...profile.rows.keys()].find(k => k.endsWith("/persons"))!;
  const rosterBefore = profile.rows.get(personsKey) as Roster;
  const bobDevice = rosterBefore.list.find(p => p.id === "bob")!.device!;
  const row = [...profile.rows.keys()].find(k => k.endsWith("device") && (profile.rows.get(k) as { key?: string } | undefined)?.key === key)!;
  profile.rows.set(row, { id, key });
  const recovered = await openSeat(t, vault);
  assert.deepEqual(recovered.pending?.candidates.map(c => c.id).sort(), ["ada", "bob"]);
  await recovered.pending!.choose("bob");
  await recovered.restartDone;
  const replacement = recovered.orbit.person;
  assert.notEqual(replacement, "bob");
  assert.notEqual(replacement, "ada");
  assert.deepEqual(recovered.identity.here().others, [], "no earlier local member stays one-click switchable");
  await assert.rejects(recovered.renew({ before: "other", person: "bob" }), { code: "unknown" });
  await assert.rejects(recovered.renew({ before: "other", person: "ada" }), { code: "unknown" });
  assert.equal(recovered.orbit.person, replacement);
  assert.equal(await recovered.getDraft("bob"), undefined);
  assert.equal(await recovered.getDraft("ada"), undefined);
  assert.equal(await recovered.listNotes(), "Ada shared | Bob shared");
  assert.equal(recovered.identity.byline({ by: { person: "bob" }, device: bobDevice.id }).you, true, "choosing bob links his history");
  assert.equal(recovered.identity.byline({ by: { person: "ada" }, device: id }).you, false, "unchosen ada is not linked");
  assert.equal(recovered.identity.vouches(bobDevice.key, bobDevice.id, "bob"), false);
  assert.equal(recovered.identity.vouches(key!, id, "ada"), false);
  const roster = profile.rows.get(personsKey) as Roster;
  assert.equal(roster.list.filter(p => p.id !== roster.present).every(p => p.quarantined === true), true);
  assert.equal(currentOf(roster).former?.some(d => d.key === bobDevice.key) ?? false, true);
  await recovered.close();
});

test("solo key loss: a synced author stays private before choosing and after somebody new starts", { tags: ["identity.devices"] }, async t => {
  const vault = memoryVault(), profile = memoryProfile(t);
  const first = await openSeat(t, vault);
  await first.writeNote("Shared", false);
  await first.writeNote("First private", true);
  await first.close();
  memoryProfile(t);
  const second = await openSeat(t, vault, { appId: "other" });
  await second.pending!.choose("new");
  await second.restartDone;
  await second.writeNote("Second private", true);
  const other = second.orbit.person;
  await second.close();
  const device = [...profile.rows.keys()].find(k => k.endsWith("/device"))!;
  profile.rows.delete(device);
  memoryProfile(t, profile.rows);
  const pending = await openSeat(t, vault);
  assert.equal(await pending.listNotes(), "Shared");
  assert.ok(pending.pending?.candidates.some(p => p.id === other));
  await pending.pending!.choose("new");
  await pending.restartDone;
  assert.equal(await pending.listNotes(), "Shared");
  assert.ok(pending.running.host.profile?.others?.persons.includes(other));
});

test("solo key loss: the first sign-in's original author and groups stay with that person", { tags: ["identity.devices"] }, async t => {
  const vault = memoryVault(), profile = memoryProfile(t);
  const first = await openSeat(t, vault);
  const original = first.orbit.person;
  await first.writeNote("Before sign-in", true);
  await first.change({ kind: "signIn", name: "ada" });
  await first.writeNote("Shared", false);
  await first.close();
  const ownerKey = [...profile.rows.keys()].find(k => k.endsWith("/owner.json"))!;
  const prefix = ownerKey.slice(0, -"owner.json".length);
  const group = "a".repeat(24);
  for (const head of [false, true]) {
    const legacy = new Map<string, unknown>([
      ["folders/locations", profile.rows.get("folders/locations")], [prefix + "person", "ada"],
      [ownerKey, JSON.stringify({ person: "ada", author: original })],
    ]);
    if (head) legacy.set(prefix + "kernel/head.json", JSON.stringify({ personal: { groups: [group] } }));
    memoryProfile(t, legacy);
    const pending = await openSeat(t, memoryVault(...vault.snapshot()));
    assert.equal(await pending.listNotes(), "Shared");
    assert.deepEqual(pending.pending?.candidates.map(p => p.id), ["ada"]);
    if (head) assert.ok(pending.pending!.candidates[0]!.groups.includes(group));
    await pending.pending!.choose("new");
    await pending.restartDone;
    assert.equal(await pending.listNotes(), "Shared");
    assert.ok(pending.running.host.profile?.others?.persons.includes(original));
    if (head) assert.ok(pending.running.host.profile?.others?.groups.includes(group));
    await pending.close();
  }
});

test("unclaimed storage blocks binary writes and hides private text, bytes, metadata and listings", { tags: ["identity.devices"] }, async t => {
  const vault = memoryVault(), profile = memoryProfile(t);
  const first = await openSeat(t, vault);
  await first.writeNote("Shared", false);
  await first.writeNote("Secret", true);
  const path = "private/files/" + await first.orbit.store.putPrivateFile(new Uint8Array([1, 2, 3])) + ".bin";
  await first.close();
  profile.rows.clear();
  const before = [...vault.snapshot()[0].keys()];
  const pending = await openSeat(t, vault);
  assert.ok(pending.pending);
  const disk = pending.running.host.disk;
  await assert.rejects(pending.orbit.store.putPrivateFile(new Uint8Array([4, 5, 6])), { code: "read-only" });
  assert.deepEqual([...vault.snapshot()[0].keys()], before);
  assert.equal(await disk.read(path), undefined);
  assert.equal(await disk.readBytes!(path), undefined);
  assert.equal(await disk.stat!(path), undefined);
  assert.equal((await disk.list("private")).length, 0);
  assert.equal((await disk.list("log", undefined, "private/log")).some(f => f.path.startsWith("private/")), false);
  assert.equal((await disk.list("")).some(f => f.path.startsWith("private/")), false);
});

test("author discovery refuses every listed log without a valid act, even beside a healthy log", { tags: ["identity.devices"] }, async t => {
  const vault = memoryVault();
  memoryProfile(t);
  const first = await openSeat(t, vault);
  await first.writeNote("Shared", false);
  await first.close();
  const valid = [...vault.snapshot()[0]].find(([path]) => path.endsWith(".jsonl"))![1];
  for (const bad of ["", "{truncated\n", "null\n", '{"act":"fake","by":{"person":"ada"}}\n']) {
    for (const files of [[bad], [valid, bad]]) {
      await assert.rejects(discoverVaultPersons({
        list: async () => files.map((text, i) => ({ path: "log/dev/" + i + ".jsonl", bytes: text.length, changed: 1 })),
        read: async path => files[Number(path.split("/")[2]!.split(".")[0])],
      }, true), { code: "incomplete" });
    }
  }
});

test("a surviving roster or public key alone cannot silently reopen a damaged profile", { tags: ["identity.devices", "identity.trust"] }, async t => {
  stubEnv(t);
  for (const loss of ["private key", "device"] as const) {
    const vault = memoryVault(), profile = memoryProfile(t);
    const first = await openSeat(t, vault);
    await first.writeNote("Hidden", true);
    await first.setDraft("note", "still local");
    const author = first.orbit.person, { id, key } = first.running.host.device;
    await first.close();
    const row = [...profile.rows.keys()].find(k => k.endsWith("/device"))!;
    if (loss === "device") assert.ok(profile.rows.delete(row));
    else profile.rows.set(row, { id, key });
    const reopened = await openSeat(t, vault);
    assert.ok(reopened.pending, loss);
    assert.equal(await reopened.listNotes(), "");
    assert.equal(await reopened.getDraft("note"), undefined);
    await reopened.pending.choose(author);
    await reopened.restartDone;
    assert.equal(reopened.orbit.person, author);
    assert.notEqual(reopened.running.host.device.id, id);
    assert.notEqual(reopened.running.host.device.key, key);
    assert.equal(reopened.running.host.device.previous, undefined);
    assert.equal(reopened.identity.vouches(key!, id, author), false);
    assert.equal(await reopened.getDraft("note"), "still local");
    await reopened.close();
  }
});

test("temporary failures discovering authors after eviction are not an empty vault", { tags: ["identity.devices"] }, async () => {
  const failed = async (): Promise<never> => { throw new Error("offline"); };
  await assert.rejects(discoverVaultPersons({ list: failed, read: failed }, true), /offline/);
  const list = async () => [{ path: "log/one/act.jsonl", bytes: 33, changed: 1 }];
  await assert.rejects(discoverVaultPersons({ list, read: failed }, false), /offline/);
  await assert.rejects(discoverVaultPersons({ list, read: async () => undefined }, false), /author history/);
  await assert.rejects(discoverVaultPersons({
    async list(_folder, _before, _also, scan) { scan?.retry?.("log/missing"); return []; },
    read: failed,
  }, true), /author history/);
});

test("a different person on a cleared device does not inherit the only author's private notes, drafts, or grants", { tags: ["identity.devices", "identity.trust"] }, async t => {
  stubEnv(t);
  const vault = memoryVault(), profile = memoryProfile(t);
  const first = await openSeat(t, vault);
  await first.writeNote("Shared", false);
  await first.writeNote("Private", true);
  await first.setDraft("note", "unfinished");
  const author = first.orbit.person, { id, key } = first.running.host.device;
  await first.close();
  profile.rows.clear();
  const second = await openSeat(t, vault);
  assert.ok(second.pending);
  await assert.rejects(second.change({ kind: "signIn", name: author }), /Choose who you are/);
  await second.pending.choose("new");
  await second.restartDone;
  assert.notEqual(second.orbit.person, author);
  assert.notEqual(second.running.host.device.id, id);
  assert.notEqual(second.running.host.device.key, key);
  assert.equal(await second.getDraft("note"), undefined);
  assert.equal(await second.listNotes(), "Shared");
  assert.equal(second.identity.byline({ by: { person: author }, device: id }).you, false);
  assert.equal(second.identity.vouches(key!, id, author), false);
});

test("rule 8: storage loss requires an explicit choice even with one solo author, hides private records and grants no team rights", { tags: ["identity.devices", "identity.trust", "identity.writer"] }, async t => {
  stubEnv(t);

  const solo1Adapter = memoryVault();
  const solo1Profile = memoryProfile(t);
  const ipad = { appId: "vault-r8-solo1", tablet: true };
  const ada1 = await openSeat(t, solo1Adapter, ipad);
  const ada1Id = ada1.orbit.person;
  const ada1Key = (await ada1.orbit.me.call(getIdentity, {})).out.key!;
  const ada1Device = (await ada1.orbit.me.call(getIdentity, {})).out.device;
  await ada1.writeNote("Solo task 1", false);
  await ada1.writeNote("Solo private 1", true);
  await ada1.close();

  solo1Profile.rows.clear();
  const recovered1 = await openSeat(t, solo1Adapter, ipad);
  assert.equal(recovered1.orbit.person, "unclaimed", "A sole author is not proof of who is here");
  assert.ok(recovered1.said.some(line => line.includes("Local drafts may be missing")));
  assert.equal(await recovered1.listNotes(), "Solo task 1");
  assert.deepEqual(recovered1.pending?.candidates.map(person => person.id), [ada1Id]);
  assert.equal([...solo1Profile.rows.keys()].some(k => !k.startsWith("folders/")), false);
  await recovered1.pending!.choose(ada1Id);
  await recovered1.restartDone;
  assert.equal(recovered1.orbit.person, ada1Id, "Recovered exact same person ID");
  const recInfo = (await recovered1.orbit.me.call(getIdentity, {})).out;
  assert.notEqual(recInfo.key, ada1Key, "Got a fresh key");
  assert.notEqual(recInfo.device, ada1Device, "Got a fresh device");
  assert.equal(await recovered1.listNotes(), "Solo private 1 [private] | Solo task 1", "Recovered shared and private records");
  assert.equal(recovered1.identity.byline({ by: { person: ada1Id }, device: ada1Device }).you, true);
  assert.equal(recovered1.identity.vouches(ada1Key, ada1Device, ada1Id), false);
  assert.equal(recovered1.running.host.device.previous, undefined);
  await recovered1.close();
  const restarted = await openSeat(t, solo1Adapter, ipad);
  assert.equal(restarted.pending, undefined);
  assert.equal(restarted.orbit.person, ada1Id);
  assert.equal(restarted.running.host.device.key, recInfo.key);
  assert.equal(restarted.running.host.device.id, recInfo.device);
  await restarted.close();

  const solo2Adapter = memoryVault();
  const solo2Profile = memoryProfile(t);
  const s2 = await openSeat(t, solo2Adapter, { appId: "vault-r8-solo2" });
  const s2AdaId = s2.orbit.person;
  await s2.writeNote("Shared by Ada", false);
  await s2.writeNote("Ada private", true);
  await s2.renew({ before: "other" });
  await s2.writeNote("Shared by Ben", false);
  await s2.writeNote("Ben private", true);
  await s2.close();

  solo2Profile.rows.clear();
  await solo2Adapter.write("Orbit/README.md", "# Unrelated notebook");
  const filesBeforeChoice = new Set([...solo2Adapter.snapshot()[0].keys()]);
  let askedSolo: PendingIdentity | undefined;
  const unclaimedSolo = await openSeat(t, solo2Adapter, { appId: "vault-r8-solo2", onAskIdentity: p => { askedSolo = p; } });
  assert.ok(askedSolo && askedSolo.kind === "solo" && askedSolo.candidates.length === 2);
  assert.equal(unclaimedSolo.orbit.person, "unclaimed");
  const visibleBefore = await unclaimedSolo.listNotes();
  assert.equal(visibleBefore, "Shared by Ada | Shared by Ben", "Shows shared records immediately and hides private records until chosen");
  await assert.rejects(
    async () => { await unclaimedSolo.orbit.me.call(writeNote, { title: "Should not write", secret: false }, { press: unclaimedSolo.orbit.press() }); },
    /read-only|Choose who you are/,
  );
  assert.deepEqual(new Set([...solo2Adapter.snapshot()[0].keys()]), filesBeforeChoice, "Nothing written under a new ID before answering");
  assert.equal([...solo2Profile.rows.keys()].filter(k => !k.startsWith("folders/")).length, 0, "Nothing written to vault IDB before answering");

  const beforeChoose = unclaimedSolo.restartDone;
  await askedSolo.choose(s2AdaId);
  while (unclaimedSolo.restartDone === beforeChoose) await new Promise(r => setTimeout(r, 5));
  await unclaimedSolo.restartDone;
  assert.equal(unclaimedSolo.orbit.person, s2AdaId);
  assert.equal(await unclaimedSolo.listNotes(), "Ada private [private] | Shared by Ada | Shared by Ben", "Chosen Ada recovers her private note while Ben's stays blocked");
  await unclaimedSolo.close();

  const teamAdapter = memoryVault();
  await makeTeamed(teamAdapter);
  const teamProfile = memoryProfile(t);
  const tAda = await openSeat(t, teamAdapter, { appId: "vault-r8-team" });
  await tAda.change({ kind: "signIn", name: "ada" });
  await tAda.orbit.me.call(update, { called: "Ada Team" }, { press: tAda.orbit.press() });
  await tAda.orbit.still();
  await tAda.writeNote("Team task by Ada", false);
  const teamAdaKey = (await tAda.orbit.me.call(getIdentity, {})).out.key!;
  const teamAdaDev = (await tAda.orbit.me.call(getIdentity, {})).out.device;
  const teamAdaSigned = await tAda.running.host.device.sign("delivery", JSON.stringify({ by: { person: "ada" }, device: teamAdaDev }));
  await tAda.close();

  teamProfile.rows.clear();
  const teamFilesBefore = new Set([...teamAdapter.snapshot()[0].keys()]);
  let askedTeam: PendingIdentity | undefined;
  const unclaimedTeam = await openSeat(t, teamAdapter, { appId: "vault-r8-team", onAskIdentity: p => { askedTeam = p; } });
  assert.ok(askedTeam && askedTeam.kind === "team" && askedTeam.candidates.length >= 1);
  await assert.rejects(unclaimedTeam.change({ kind: "signIn", name: "ada" }), /Choose who you are/);
  assert.equal(askedTeam.candidates[0]!.id, "ada", "Named most-recent team author stands first as default choice");
  assert.equal(askedTeam.candidates[0]!.name, "Ada Team");
  assert.ok(unclaimedTeam.said.some(line => line.includes("Local drafts may be missing")));
  assert.equal(await unclaimedTeam.listNotes(), "Team task by Ada");
  await assert.rejects(
    async () => { await unclaimedTeam.orbit.me.call(writeNote, { title: "Blocked before answer", secret: false }, { press: unclaimedTeam.orbit.press() }); },
    /read-only|Choose who you are/,
  );
  assert.deepEqual(new Set([...teamAdapter.snapshot()[0].keys()]), teamFilesBefore);

  const beforeTeamChoose = unclaimedTeam.restartDone;
  await askedTeam.choose("ada");
  while (unclaimedTeam.restartDone === beforeTeamChoose) await new Promise(r => setTimeout(r, 5));
  await unclaimedTeam.restartDone;
  assert.notEqual(unclaimedTeam.running.host.device.key, teamAdaKey);
  assert.notEqual(unclaimedTeam.running.host.device.id, teamAdaDev);
  assert.equal(unclaimedTeam.running.host.device.previous, undefined);
  assert.notEqual(unclaimedTeam.orbit.person, "ada", "Rule 8 team claim creates a NEW person ID, never hijacking ada's rights");
  const teamWrote = { by: { person: "ada" }, device: teamAdaDev };
  assert.equal(unclaimedTeam.identity.byline(teamWrote).you, true, "Team claim links words only");
  assert.equal(unclaimedTeam.identity.byline(teamWrote).sure, "named");
  assert.equal(unclaimedTeam.identity.vouches(teamAdaKey, teamAdaDev, "ada"), false, "Team claim grants ZERO rights");
  assert.equal(unclaimedTeam.identity.author(teamWrote), null);
  assert.equal(unclaimedTeam.identity.who("ada", { device: teamAdaDev }), null);
  assert.equal((await unclaimedTeam.identity.verify("delivery", teamAdaSigned)).ok, false);

  const discovered = await discoverVaultPersons(phone(teamAdapter), false);
  assert.ok(discovered.some(d => d.id === "ada" && d.name === "Ada Team"));
});

for (const mode of ["solo", "team"] as const) {
  for (const named of [false, true] as const) {
    test(`kill in the middle of every person change (${mode}, ${named ? "named" : "unnamed"} Ada -> Ben -> Ada) preserves drafts, isolation and single-person-per-device invariant`, { tags: ["identity.devices", "identity.trust"] }, async t => {
      stubEnv(t);
      type Shot = { step: string; rows: Map<string, unknown>; files: Map<string, string>; dirs: Set<string> };
      const shots: Shot[] = [];
      let recording = false;
      const adapter = memoryVault();
      if (mode === "team") await makeTeamed(adapter);
      let baseRows!: Map<string, unknown>;
      const capture = (step: string) => {
        if (!recording) return;
        const [files, dirs] = adapter.snapshot();
        shots.push({ step, rows: structuredClone(baseRows), files, dirs });
      };
      const baseProfile = memoryProfile(t, new Map(), batch => {
        const relevant = batch.some(k => /(?:persons|person|device|owner\.json|known|draft)/.test(k));
        if (relevant) capture("idb:" + batch.map(k => k.split("/").pop()).join(","));
      });
      baseRows = baseProfile.rows;
      const origWrite = adapter.write.bind(adapter);
      adapter.write = async (p: string, d: string) => {
        await origWrite(p, d);
        if (p.startsWith("Orbit-Ob/log/")) capture("disk:" + p.slice(0, 24));
      };
      recording = true;

      const seat = await openSeat(t, adapter, { appId: `vault-kill-${mode}-${named}` });
      if (named) await seat.change({ kind: "signIn", name: "ada" });
      const adaId = seat.orbit.person;
      await seat.writeNote("Ada shared", false);
      await seat.setDraft("comment/a", "Ada draft");
      capture("before-ben");

      await seat.renew({ before: "other" });
      if (named) await seat.change({ kind: "signIn", name: "ben" });
      const benId = seat.orbit.person;
      await seat.writeNote("Ben shared", false);
      await seat.setDraft("comment/b", "Ben draft");
      capture("before-return");

      await seat.renew({ before: "other", person: adaId });
      await seat.writeNote("Ada back", false);
      capture("after-return");
      await seat.close();
      recording = false;

      assert.ok(shots.length >= 10, `expected at least 10 durable snapshots, got ${shots.length}`);
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i]!;
        memoryProfile(t, structuredClone(shot.rows));
        const restoredVault = memoryVault(new Map(shot.files), new Set(shot.dirs));
        const reopened = await openSeat(t, restoredVault, { appId: `vault-kill-${mode}-${named}` });
        try {
          const nowPerson = reopened.orbit.person;
          const draftA = await reopened.getDraft("comment/a");
          const draftB = await reopened.getDraft("comment/b");
          if (nowPerson === adaId) {
            assert.equal(draftB, undefined, `${mode}/${named} shot ${i} (${shot.step}): Ada must not see Ben draft`);
          } else if (nowPerson === benId) {
            assert.equal(draftA, undefined, `${mode}/${named} shot ${i} (${shot.step}): Ben must not see Ada draft`);
          } else {
            assert.equal(draftA, undefined);
            assert.equal(draftB, undefined);
          }
          if (!reopened.pending) {
            const info = (await reopened.orbit.me.call(getIdentity, {})).out;
            assert.ok(info.key, `${mode}/${named} shot ${i}: must have active signing key`);
            await reopened.writeNote("Post-kill write", false);
          }
        } finally {
          await reopened.close();
        }

        const peopleByDevice = new Map<string, Set<string>>();
        const sealsByDevice = new Map<string, Set<string>>();
        for (const [path, content] of restoredVault.snapshot()[0]) {
          const match = /^Orbit-Ob\/(?:private\/)?log\/([^/]+)\//.exec(path);
          if (!match) continue;
          const dev = match[1]!;
          for (const line of content.split("\n").filter(Boolean)) {
            const parsed = JSON.parse(line) as { seal?: string; by?: { person: string } };
            if (parsed.seal) {
              if (!sealsByDevice.has(dev)) sealsByDevice.set(dev, new Set());
              sealsByDevice.get(dev)!.add(parsed.seal);
            } else if (parsed.by?.person) {
              if (!peopleByDevice.has(dev)) peopleByDevice.set(dev, new Set());
              peopleByDevice.get(dev)!.add(parsed.by.person);
            }
          }
        }
        for (const [dev, people] of peopleByDevice) {
          assert.equal(people.size, 1, `${mode}/${named} shot ${i}: device ${dev} has multiple people`);
        }
        for (const [dev, seals] of sealsByDevice) {
          assert.equal(seals.size, 1, `${mode}/${named} shot ${i}: device ${dev} has multiple seal keys`);
        }
        const allSeals = [...sealsByDevice.values()].flatMap(s => [...s]);
        assert.equal(new Set(allSeals).size, allSeals.length, `${mode}/${named} shot ${i}: seal key reused across devices`);
      }
    });
  }
}

test("changePerson roster unit invariants: first sign-in retires old key and keeps prefix, return preserves retired former keys", { tags: ["identity.devices", "identity.trust"] }, async () => {
  const data = new Map<string, unknown>();
  const root = {
    async read(ks: readonly string[]) { return new Map(ks.filter(k => data.has(k)).map(k => [k, data.get(k)])); },
    async keys(prefix: string) { return [...data.keys()].filter(k => k.startsWith(prefix)); },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const k of remove) data.delete(k);
      for (const [k, v] of put) data.set(k, v);
    },
  };
  const first = await changePerson(root, { kind: "fresh" }, { now: Date.UTC(2026, 11, 28) });
  const firstId = first.roster.present;
  const firstKey = first.device.key!;
  const second = await changePerson(root, { kind: "new" }, { now: Date.UTC(2026, 11, 29) });
  const benAnon = second.roster.present;
  const benPrefix = second.roster.list.find(p => p.id === benAnon)!.prefix;
  assert.ok(benPrefix.startsWith("people/p-"));
  const claimed = await changePerson(root, { kind: "signIn", name: "ben" }, { now: Date.UTC(2026, 11, 29) });
  assert.equal(claimed.roster.present, "ben");
  assert.equal(claimed.roster.list.find(p => p.id === "ben")!.prefix, benPrefix);
  assert.equal(claimed.roster.list.find(p => p.id === "ben")!.author, benAnon);
  const back = await changePerson(root, { kind: "existing", id: firstId }, { now: Date.UTC(2026, 11, 29) });
  assert.equal(back.roster.present, firstId);
  assert.ok(back.device.former?.some(f => f.key === firstKey && f.retired === true));
  const benRetired = data.get(benPrefix + "device") as { retired?: boolean; privateKey?: unknown };
  assert.equal(benRetired.retired, true);
  assert.equal(benRetired.privateKey, undefined);
});

test("#8304/#8496 askMove auto-accept: moved vault continues with previous device and drafts in one quiet line without a path", { tags: ["identity.devices"] }, async t => {
  stubEnv(t);
  memoryProfile(t);
  const adapter = memoryVault();
  const first = await openSeat(t, adapter, { appId: "/Users/secret/path/VaultA" });
  const firstPerson = first.orbit.person;
  const firstDevice = (await first.orbit.me.call(getIdentity, {})).out.device;
  await first.writeNote("Ada moved note", false);
  await first.setDraft("comment/m", "Ada moved draft");
  await first.close();

  const moved = await openSeat(t, adapter, { appId: "/Users/secret/path/VaultB" });
  assert.equal(moved.orbit.person, firstPerson, "Moved vault kept original person automatically");
  assert.equal((await moved.orbit.me.call(getIdentity, {})).out.device, firstDevice, "Moved vault kept original device");
  assert.equal(await moved.getDraft("comment/m"), "Ada moved draft", "Moved vault kept original drafts");
  assert.ok(moved.said.some(line => /Continued with your previous device and drafts/.test(line)));
  assert.ok(moved.said.every(line => !line.includes("/Users/secret")), "Notice never contains a raw filesystem path");
});

test("core-85: clearing solo local storage recovers person ID and Today tasks without reopening first-start during unclaimed recovery", { tags: ["identity.devices", "board.today", "config.first-start"] }, async t => {
  stubEnv(t);
  const vault = memoryVault();
  const profile = memoryProfile(t);
  const opts = { appId: "vault-core-85", extraModules: [...taskModules] };

  const first = await openSeat(t, vault, opts);
  const adaId = first.orbit.person;
  const firstDevice = (await first.orbit.me.call(getIdentity, {})).out.device;
  await first.orbit.part("task").start();
  await first.orbit.me.call(createTask, { title: "Core 6009 saved 0ms before SIGKILL" }, { press: first.orbit.press() });
  await first.orbit.me.call(createTask, { title: "Android background kill check" }, { press: first.orbit.press() });
  await first.orbit.still();
  const beforeToday = new Tasks([...first.orbit.me.all(taskRecords)], {
    look: first.orbit.me,
    me: first.orbit.person,
    device: first.orbit.store.device,
    workspace: "solo",
    today: "2026-12-29",
  });
  assert.deepEqual(beforeToday.items.map(item => [item.title, item.today]).sort((a, b) => a[0]!.localeCompare(b[0]!)), [
    ["Android background kill check", "ready"],
    ["Core 6009 saved 0ms before SIGKILL", "ready"],
  ]);
  await first.close();

  profile.rows.clear();
  const recovered = await openSeat(t, vault, opts);
  assert.equal(recovered.orbit.person, "unclaimed");
  assert.deepEqual(recovered.pending?.candidates.map(person => person.id), [adaId]);

  const env = domHost();
  t.after(() => env.dispose());
  const code: Lines = (_, show) => show([{ kind: "row", id: lookPart.id, name: lookPart.name, what: { zh: "外观", en: "Look" } }]);
  const markedPart: PartData = { ...(lookPart.data as PartData), first: 20 };
  const unclaimedStay = createStandinStay({
    parts: [{ module: "ui", id: lookPart.id, data: markedPart, code, load: async () => code }],
  });
  const unclaimedCalls: string[] = [];
  const unclaimedMe = Object.create(recovered.orbit.me, {
    call: {
      value: async (op: { id: string }) => {
        unclaimedCalls.push(op.id);
        return { out: { show: true, again: false, settings: [lookPart.id] } };
      },
    },
  });
  const ui = { host: env.host, lines: () => [] } as unknown as Screens;
  await firstStart(ui, unclaimedMe, unclaimedStay.stay, unclaimedStay.stay.form);
  assert.deepEqual(unclaimedCalls, []);
  assert.equal(env.dom.document.querySelectorAll("[role=dialog]").length, 0);

  await recovered.pending!.choose(adaId);
  await recovered.restartDone;
  assert.equal(recovered.orbit.person, adaId);
  assert.notEqual(recovered.running.host.device.id, firstDevice);
  await recovered.orbit.part("task").start();
  await recovered.orbit.caughtUp();
  await recovered.orbit.still();

  const listed = (await recovered.orbit.me.call(listTasks, { in: "all" })).out.tasks.map(row => row.title).sort();
  assert.deepEqual(listed, ["Android background kill check", "Core 6009 saved 0ms before SIGKILL"]);
  const afterToday = new Tasks([...recovered.orbit.me.all(taskRecords)], {
    look: recovered.orbit.me,
    me: recovered.orbit.person,
    device: recovered.orbit.store.device,
    workspace: "solo",
    today: "2026-12-29",
  });
  assert.deepEqual(afterToday.items.map(item => [item.title, item.today]).sort((a, b) => a[0]!.localeCompare(b[0]!)), [
    ["Android background kill check", "ready"],
    ["Core 6009 saved 0ms before SIGKILL", "ready"],
  ]);
  assert.ok(afterToday.items.every(item => item.concerns.includes(adaId)));

  const postAdoptStay = createStandinStay({ parts: [] });
  const postAdoptResults: boolean[] = [];
  const postAdoptMe = Object.create(recovered.orbit.me, {
    call: {
      value: async (op: { id: string }, input: { settings: readonly string[] }) => {
        assert.equal(op.id, beginStart.id);
        const out = begun({ get: () => undefined, change() {}, create() {} } as never, input);
        postAdoptResults.push(out.show);
        return { out };
      },
    },
  });
  await firstStart(ui, postAdoptMe, postAdoptStay.stay, postAdoptStay.stay.form);
  assert.deepEqual(postAdoptResults, [false]);
  assert.equal(env.dom.document.querySelectorAll("[role=dialog]").length, 0);
  await recovered.close();
});
