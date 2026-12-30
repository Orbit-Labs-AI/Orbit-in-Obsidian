import { strict as assert } from "node:assert";
import { keyRanges, listKeys } from "./profile.ts";
import fs, { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import { createFakeObsidianSyncApp } from "../obsidian-sync/fake-app.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { phone } from "../../../src/platform/host/disk.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import * as location from "../../../src/platform/host/location.ts";
import { owner } from "../../../src/platform/host/owner.ts";
import { guarded, offline, projection, recover } from "../../../src/platform/host/storage.ts";
import { conflictFiles, type ConflictFiles } from "../../../src/contracts/conflict.ts";
import { getIdentity, renewDevice } from "../../../src/contracts/identity.ts";
import { leaving, Orbit, switchModule, type Name, type Stamp } from "../../../src/kernel/index.ts";
import { postComment } from "../../kit/world/contracts/comments.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Disk as Memory, Time } from "../../kernel/store/disk.ts";

async function folder(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "orbit-review-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  return root;
}

function profile(t: TestContext) {
  const rows = new Map<string, unknown>();
  const request = (result: unknown) => {
    const one: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => one.onsuccess?.());
    return one;
  };
  const store = {
    getAll: (key: string) => request(rows.has(key) ? [structuredClone(rows.get(key))] : []),
    put: (value: unknown, key: string) => { rows.set(key, structuredClone(value)); },
    delete: (key: string) => { rows.delete(key); },
    transaction: { commit() {} },
    getAllKeys: listKeys(rows),
  };
  const db = {
    onclose: undefined as (() => void) | undefined,
    close() {},
    transaction() {
      const tx: { oncomplete?: () => void; objectStore: () => typeof store } = { objectStore: () => store };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    },
  };
  Object.assign(globalThis, { indexedDB: { open: () => request(db) }, IDBKeyRange: keyRanges });
  t.after(() => { Reflect.deleteProperty(globalThis, "indexedDB"); });
  return { rows, store, disconnect: () => db.onclose?.() };
}

function place(root: string) {
  return { folder: root, files: computer(root) };
}

function failSync(t: TestContext, failure: (directory: boolean) => string | undefined) {
  const open = fs.open;
  fs.open = async (path, flags, mode) => {
    const handle = await open(path, flags, mode), sync = handle.sync.bind(handle);
    handle.sync = async () => {
      const code = failure((await handle.stat()).isDirectory());
      if (code) throw Object.assign(new Error("sync failed"), { code });
      await sync();
    };
    return handle;
  };
  syncBuiltinESMExports();
  t.after(() => { fs.open = open; syncBuiltinESMExports(); });
}

test("desktop whole writes retry real directory errors once and report a persistent failure", { skip: process.platform === "win32", tags: ["host.atomic-write"] }, async t => {
  const root = await folder(t), told: Name[] = [];
  await mkdir(join(root, "Orbit-Ob"));
  let code = "EIO", attempts = 0;
  failSync(t, directory => directory && ++attempts !== 2 ? code : undefined);
  const checked = guarded(computer(root), () => true, message => told.push(message));
  await checked.write("first", "one");
  assert.deepEqual([attempts, told.length], [2, 0]);
  for (code of ["EIO", "ENOSPC", "UNKNOWN"]) await assert.rejects(checked.write(code, "two"));
  assert.deepEqual([attempts, told.length, checked.keeps], [8, 3, "power"]);
});

test("unsupported directory sync downgrades only that disk and enables local log recovery", { tags: ["host.atomic-write"] }, async t => {
  let code = "";
  failSync(t, directory => directory ? code : undefined);
  for (code of ["EPERM", "EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EISDIR", "EACCES"]) {
    const root = await folder(t), local = projection(), raw = computer(root), path = "log/me/one.jsonl";
    const fail = () => assert.fail("an unsupported directory sync is not a failed write");
    const files = await recover(guarded(raw, () => true, fail), local, fail);
    const host = kernel({ random, hash, local, ...offline(Object.assign(files, { watch() {} })), device: await device(local), clock: new Time(), lacks: null, form: "computer" });
    await host.disk.writeWhole!(path, code);
    assert.equal(await raw.read(path), code);
    assert.equal(host.disk.keeps, "app", code);
    assert.equal(computer(root).keeps, process.platform === "win32" ? "app" : "power");
    await raw.remove(path);
    await recover(computer(root), local, fail);
    assert.equal(await raw.read(path), code);
  }
});

test("a file sync refusal is never mistaken for unsupported directory sync", { tags: ["host.atomic-write"] }, async t => {
  const root = await folder(t), disk = computer(root);
  failSync(t, directory => directory ? undefined : "EINVAL");
  await assert.rejects(disk.write("first", "one"), { code: "EINVAL" });
  assert.equal(await disk.read("first"), undefined);
});

test("a vault renamed only in upper and lower case keeps its device", async t => {
  profile(t);
  const root = await folder(t), old = join(root, "team"), now = join(root, "Team"), life = new AbortController();
  await mkdir(old);
  const before = await owner(place(old), life.signal, () => {});
  await before.local.write(new Map([["draft", "unsent"]]));
  await before.close();
  await rename(old, now);
  const after = await owner(place(now), life.signal, () => {});
  const draft = (await after.local.read(["draft"])).get("draft");
  await after.close();
  assert.equal(draft, "unsent");
});

test("a different vault in the old folder cannot open its predecessor's drafts", async t => {
  profile(t);
  const root = await folder(t), path = join(root, "vault"), parked = join(root, "backup"), life = new AbortController();
  await mkdir(path);
  const first = await owner(place(path), life.signal, () => {});
  await first.local.write(new Map([["draft", "private"]]));
  await first.close();
  await rename(path, parked);
  await mkdir(path);
  const replacement = await owner(place(path), life.signal, () => {});
  const leaked = (await replacement.local.read(["draft"])).has("draft");
  assert.equal(replacement.registration?.offer, undefined, "a new empty vault must not be asked to restore a previous one");
  await replacement.close();
  const original = await owner(place(parked), life.signal, () => {});
  assert.equal((await original.local.read(["draft"])).get("draft"), "private");
  await original.close();
  assert.equal(leaked, false);
});

test("an old folder that cannot be looked at does not make this one read-only", async t => {
  profile(t);
  const root = await folder(t), old = join(root, "archive/team"), copy = join(root, "copy"), life = new AbortController();
  await mkdir(old, { recursive: true });
  await (await owner(place(old), life.signal, () => {})).close();
  await fs.cp(old, copy, { recursive: true });
  await rm(join(root, "archive"), { recursive: true });
  await writeFile(join(root, "archive"), "");
  const here = await owner(place(copy), life.signal, () => {}), writable = here.writable();
  await here.close();
  assert.ok(writable);
});

test("a marker that a carrier brings does not cost this folder its device and drafts", async t => {
  profile(t);
  const root = await folder(t), life = new AbortController();
  const first = await owner(place(root), life.signal, () => {});
  await first.local.write(new Map([["draft", "unsent"]]));
  await first.close();
  assert.equal(await computer(root).read(".vault"), undefined);
  await computer(root).write(".vault", "a".repeat(32));
  const second = await owner(place(root), life.signal, () => {});
  const draft = (await second.local.read(["draft"])).get("draft");
  await second.close();
  assert.equal(draft, "unsent");
});

test("an original that returns after its copy was opened is told what it lost", async t => {
  profile(t);
  const root = await folder(t), drive = join(root, "drive"), away = join(root, "away"), copy = join(root, "copy"), life = new AbortController();
  await mkdir(drive);
  const original = await owner(place(drive), life.signal, () => {});
  await original.local.write(new Map([["draft", "unsent"]]));
  await original.close();
  await fs.cp(drive, copy, { recursive: true });
  await rename(drive, away);
  await (await owner(place(copy), life.signal, () => {})).close();
  await rename(away, drive);
  const said: Name[] = [];
  const back = await owner(place(drive), life.signal, words => said.push(words));
  const draft = (await back.local.read(["draft"])).get("draft");
  await back.close();
  assert.ok(draft === "unsent" || said.length > 0, "the drafts are gone and nobody said so");
});

function obsidian(files = new Map<string, string>(), dirs = new Set<string>()) {
  const within = (dir: string) => (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) === dir;
  return {
    snapshot: () => [new Map(files), new Set(dirs)] as const,
    async stat(path: string) {
      if (!files.has(path) && !dirs.has(path)) return null;
      return { type: files.has(path) ? "file" as const : "folder" as const, size: files.get(path)?.length ?? 0, mtime: 1, ctime: 1 };
    },
    async list(dir: string) { return { files: [...files.keys()].filter(within(dir)), folders: [...dirs].filter(within(dir)) }; },
    async mkdir(dir: string) { dirs.add(dir); },
    async read(path: string) { return files.get(path)!; },
    async write(path: string, text: string) { files.set(path, text); },
    async remove(path: string) { files.delete(path); },
    async rename(from: string, to: string) {
      if (files.has(to) || dirs.has(to)) throw new Error("Destination file already exists!");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
  };
}

test("an empty vault, Personal 0.0.12 and an old plugin folder alone are solo", { tags: ["runtime.solo-workspace-mode", "store.locate-folder"] }, async () => {
  const vault = obsidian();
  const open = () => location.workspace(vault, ".obsidian", "My notes");
  assert.deepEqual(await open(), { kind: "solo", name: "My notes" });
  await vault.mkdir("Orbit/data");
  await vault.write("Orbit/data/scope.json", "{}");
  await vault.mkdir(".obsidian/plugins/orbit-board");
  await vault.write(".obsidian/plugins/orbit-board/data.json", "{}");
  await vault.mkdir(".obsidian/plugins/orbit-sync");
  assert.equal((await open()).kind, "solo");
});

test("team records or team-only settings count even when only a directory entry arrived", { tags: ["runtime.solo-workspace-mode", "store.locate-folder"] }, async () => {
  for (const path of ["Collaboration/store.json", "collaboration/team/team.json", "Collaboration/log/events",
    "Tools/obsidian/access.json", "tools/obsidian/sync.json", "COLLABORATION/store.json", "Agent/collaboration/tasks", ".mobile/plugins/orbit-identity/data.json"]) {
    const vault = obsidian();
    for (let pos = path.indexOf("/"); pos !== -1; pos = path.indexOf("/", pos + 1)) await vault.mkdir(path.slice(0, pos));
    await vault.write(path, "");
    const stat = vault.stat;
    vault.stat = async key => key === path ? null : stat(key);
    assert.equal((await location.workspace(vault, ".mobile", "Team")).kind, "team", path);
  }
});

test("only grouped store paths distinguish a team from an empty or personal Collaboration folder", { tags: ["store.locate-folder"] }, async () => {
  const vault = obsidian(), open = () => location.workspace(vault, ".obsidian", "Notes");
  let restarts = 0;
  const state = location.monitor(vault, ".obsidian", "Notes", new Time(), () => { restarts++; });
  assert.equal((await state.open()).kind, "solo");
  await vault.mkdir("Collaboration");
  await state.arrived("Collaboration");
  assert.equal((await open()).kind, "solo");
  await vault.write("Collaboration/Meeting.md", "# Note");
  assert.equal((await open()).kind, "solo");
  assert.equal(restarts, 0);
  assert.equal(state.paused(), false);
  for (const name of ["Documents", "Tasks", "Events", "Accounts", "history", "Log", "Team"]) {
    await vault.mkdir("Collaboration/" + name);
    assert.equal((await open()).kind, "solo", name);
  }
  await vault.mkdir("Collaboration/records");
  state.arrived("Collaboration/records");
  await new Promise(r => setTimeout(r, 20));
  assert.equal((await open()).kind, "team");
  assert.equal(restarts, 1);
});

test("an empty store folder stays solo while an unreadable location is treated as team", { tags: ["runtime.solo-workspace-mode", "store.locate-folder"] }, async () => {
  const vault = obsidian(), open = () => location.workspace(vault, ".obsidian", "Work");
  await vault.mkdir("Tools/obsidian");
  assert.equal((await open()).kind, "solo");
  vault.list = async () => { throw new Error("EACCES"); };
  assert.equal((await open()).kind, "team");
});

test("an old Sync installation counts only with team evidence or an unreadable state", async () => {
  const folder = ".mobile/plugins/orbit-sync";
  for (const name of ["config-state.json", "local.json", "device.json"]) {
    const vault = obsidian(), open = () => location.workspace(vault, ".mobile", "Notes");
    await vault.mkdir(folder);
    await vault.write(folder + "/main.js", "");
    for (const [value, kind] of [['{"maintainers":null}', "solo"], ['{"enabled":false}', "solo"], ['{"maintainers":[]}', "team"], ['{"maintainers":["ada"]}', "team"], ['{', "team"]] as const) {
      await vault.write(folder + "/" + name, value);
      assert.equal((await open()).kind, kind, name + ": " + value);
    }
    if (name === "config-state.json") {
      await vault.write(folder + "/" + name, JSON.stringify({ appliedHead: "7".repeat(40) }));
      assert.equal((await open()).kind, "team", "a Team device overlay is arriving before the records");
    }
    vault.read = async () => { throw new Error("not downloaded"); };
    assert.equal((await open()).kind, "team");
  }
});

test("on wake a team that arrived without an event pauses writes before checking its files", async () => {
  const vault = obsidian(), joined = Promise.withResolvers<void>();
  const state = location.monitor(vault, ".obsidian", "Work", new Time(), joined.resolve);
  assert.equal((await state.open()).kind, "solo");
  await vault.mkdir("Collaboration");
  await vault.write("Collaboration/store.json", "{}");
  state.arrived();
  assert.ok(state.paused());
  await joined.promise;
});

test("a sign arriving during the initial scan changes the answer before recovery", async () => {
  const vault = obsidian(), stat = vault.stat;
  const state = location.monitor(vault, ".obsidian", "Work", new Time(), () => assert.fail("not open yet"));
  let arrived = false;
  vault.stat = async path => {
    if (!arrived && path.endsWith("orbit-sync")) {
      arrived = true;
      await vault.mkdir("Collaboration");
      await vault.mkdir("Collaboration/records");
      state.arrived("Collaboration/records");
    }
    return stat(path);
  };
  assert.equal((await state.open()).kind, "team");
  assert.equal(arrived, true);
});

test("a team sign and a Sync update while open stop writes without waiting for a second event", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  for (const path of ["Collaboration/store.json", "tools/obsidian/sync.json", ".obsidian/plugins/orbit-sync/config-state.json"]) {
    const vault = obsidian(), joined = Promise.withResolvers<void>();
    const state = location.monitor(vault, ".obsidian", "Work", new Time(), joined.resolve);
    assert.equal((await state.open()).kind, "solo");
    state.arrived("Collaboration/Documents/Notes.md");
    assert.equal(state.paused(), false);
    if (!path.includes("/")) await vault.mkdir(path);
    else {
      await vault.mkdir(path.slice(0, path.lastIndexOf("/")));
      await vault.write(path, "{");
    }
    state.arrived(path);
    const storage = guarded(phone(vault), () => true, () => assert.fail("not a device failure"), state.paused);
    await assert.rejects(storage.write("log/me/1.jsonl", "simultaneous"), { code: "read-only" });
    await joined.promise;
    assert.equal(await storage.read("log/me/1.jsonl"), undefined);
    await vault.remove(path);
    state.arrived(path);
    assert.equal(state.paused(), true);
  }
});

test("a first save waits for the check caused by creating the Orbit folder and publishes once", async () => {
  const vault = obsidian(), clock = new Time(), state = location.monitor(vault, ".obsidian", "Notes", clock, () => assert.fail("still personal"));
  await state.open();
  const mkdir = vault.mkdir, rename = vault.rename;
  let published = 0;
  vault.mkdir = async path => { await mkdir(path); state.arrived(path); };
  vault.rename = async (from, to) => { published++; await rename(from, to); };
  const storage = guarded(phone(vault), () => true, () => assert.fail("not a device failure"), state.paused);
  const disk = await recover(storage, projection(), () => assert.fail("no earlier changes"), "solo");
  state.arrived();
  await disk.write("log/me/first.jsonl", "first");
  assert.equal(await disk.read("log/me/first.jsonl"), "first");
  assert.equal(published, 1);
  assert.equal(clock.due.size, 0);
});

test("a desktop write staged before the first sign cannot publish after it", async t => {
  const root = await folder(t), vault = obsidian(), open = fs.open;
  const state = location.monitor(vault, ".obsidian", "Work", new Time(), () => {});
  await state.open();
  fs.open = async (path, flags, mode) => {
    const handle = await open(path, flags, mode);
    if (flags === "wx") {
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        await vault.mkdir("Collaboration");
        await vault.mkdir("Collaboration/records");
        state.arrived("Collaboration/records");
      };
    }
    return handle;
  };
  syncBuiltinESMExports();
  t.after(() => { fs.open = open; syncBuiltinESMExports(); });
  const disk = guarded(computer(root), () => true, () => assert.fail("not a device failure"), state.paused);
  await assert.rejects(disk.write("log/me/comment.jsonl", "unsent"), { code: "read-only" });
  assert.deepEqual(await readdir(join(root, "Orbit-Ob/log/me")), []);
});

test("a team sign immediately blocks both logs and a staged comment, never device drafts", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  const vault = obsidian(), local = projection(), restarted = Promise.withResolvers<void>();
  let starts = 0;
  const state = location.monitor(vault, ".obsidian", "Work", new Time(), () => { starts++; restarted.resolve(); });
  const workspace = await state.open();
  assert.equal(workspace.kind, "solo");
  const storage = guarded(phone(vault), () => true, () => assert.fail("not a device failure"), state.paused);
  const disk = { ...storage, watch() {} };
  const host: Host = { random, hash, local, ...offline(disk), device: await device(local), clock: new Time(), lacks: null, form: "phone" };
  const orbit = await Orbit.open(kernel(host), modules, { ...new Device(new World(), modules).setup(), workspace });
  const post = (text: string) => orbit.me.call(postComment, { on: "note", text });
  await post("before");
  const write = vault.write;
  vault.write = async (path, text) => {
    await write(path, text);
    await vault.mkdir("Collaboration");
    state.arrived("Collaboration");
    assert.ok(state.paused());
    await vault.mkdir("Collaboration/team");
    state.arrived("Collaboration/team");
  };
  await assert.rejects(Promise.resolve(post("during")), { code: "read-only" });
  await restarted.promise;
  await assert.rejects(Promise.resolve(post("after")), { code: "read-only" });
  await assert.rejects(storage.write("private/log/me/one.jsonl", "private"), { code: "read-only" });
  await local.write(new Map([["draft", "unsent"]]));
  assert.equal((await local.read(["draft"])).get("draft"), "unsent");
  const files = (await vault.list("Orbit-Ob/log/" + host.device.id)).files;
  assert.equal(files.length, 1);
  assert.match(await vault.read(files[0]!), /before/);
  state.arrived("Collaboration/store.json");
  assert.equal(starts, 1);
  await orbit.close();
});

test("a phone can replace a file, although Obsidian refuses to rename onto one", async () => {
  const adapter = obsidian(), disk = phone(adapter);
  await disk.write("log/me/one.jsonl", "old");
  await disk.write("log/me/one.jsonl", "new");
  assert.equal(await disk.read("log/me/one.jsonl"), "new");
  assert.deepEqual((await adapter.list("Orbit-Ob/log/me")).files, ["Orbit-Ob/log/me/one.jsonl"]);
});

test("a phone restores a displaced file after a crash, even outside the log", async () => {
  const adapter = obsidian(), disk = phone(adapter);
  await disk.write("Tasks.md", "old");
  const move = adapter.rename;
  let displaced = false;
  adapter.rename = async (from, to) => {
    if (displaced) throw new Error("interrupted");
    await move(from, to);
    displaced = from === "Orbit-Ob/Tasks.md";
  };
  await assert.rejects(disk.write("Tasks.md", "new"));
  assert.equal(displaced, true);
  adapter.rename = move;
  await phone(adapter).list("log", 2);
  assert.equal(await disk.read("Tasks.md"), "old");
  assert.deepEqual((await adapter.list("Orbit-Ob")).files, ["Orbit-Ob/Tasks.md"]);
});

test("one file with an odd name does not stop a phone from listing the others", async () => {
  const ignored: string[] = [], adapter = obsidian(), disk = phone(adapter, path => ignored.push(path));
  await disk.write("log/me/one.jsonl", "act");
  await adapter.write("Orbit-Ob/log/me/one (12:30).jsonl", "foreign");
  await adapter.mkdir("Orbit-Ob/log/conflict ");
  await adapter.write("Orbit-Ob/log/conflict /x.jsonl", "ignored");
  assert.ok((await disk.list("log")).some(file => file.path === "log/me/one.jsonl"));
  assert.deepEqual(ignored.sort(), ["log/conflict ", "log/me/one (12:30).jsonl"]);
});

test("one folder with an odd name does not stop a computer from listing the others", { skip: process.platform === "win32" }, async t => {
  const root = await folder(t), disk = computer(root);
  await disk.write("log/me/one.jsonl", "act");
  await mkdir(join(root, "Orbit-Ob/log/old 12:30"));
  await mkdir(join(root, "Orbit-Ob/log/conflict "));
  await writeFile(join(root, "Orbit-Ob/log/conflict /x.jsonl"), "ignored");
  assert.ok((await disk.list("log")).some(file => file.path === "log/me/one.jsonl"));
});

test("a phone mends its own file that a flat battery cut", async () => {
  const files = new Memory(), local = projection(), text = "line one\nline two\n";
  const storage = {
    keeps: "app" as const, read: (path: string) => files.read(path), write: (path: string, text: string) => files.write(path, text),
    remove: (path: string) => files.remove(path), list: async () => [],
  };
  const path = "log/me/abcdefghijkl-1-1." + (await hash(text)).slice(0, 20) + ".jsonl";
  await (await recover(storage, local, () => {})).write(path, text);
  await files.write(path, text.slice(0, 9));
  await recover(storage, local, () => {});
  assert.equal(await files.read(path), text);
});

test("small files stay while another device shares the folder and nothing proves delivery", async t => {
  const root = await folder(t), files = computer(root), local = projection();
  await files.write("log/another/abcdefghijkl-1-1." + "0".repeat(20) + ".jsonl", "");
  const identity = await device(local);
  const host: Host = { random, hash, local, ...offline({ ...files, watch() {} }), device: identity, clock: new Time(), lacks: null, form: "computer" };
  const orbit = await Orbit.open(kernel(host), [], { workspace: { kind: "solo", name: "" } });
  await orbit.settled;
  for (let i = 0; i < 20; i++) await orbit.me.call(switchModule, { module: "m" + i, on: false, for: "person" }, { press: orbit.press() });
  await orbit.close();
  const names = await readdir(join(root, "Orbit-Ob/log", identity.id));
  assert.equal(names.filter(name => !name.startsWith("joined.")).length, 20);
});

async function plugin(t: TestContext, adapter?: ReturnType<typeof obsidian>, sync: unknown = { enabled: false }, manifests: Record<string, { name: string; version: string }> = {}, isMobile = false) {
  const listed: { message: unknown; duration?: number }[] = [];
  const dom = createDom({ language: "en" }), document = dom.document;
  Object.assign(dom.window, { requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate });
  Object.assign(globalThis, { window: dom.window, document, activeWindow: dom.window, activeDocument: document, requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate });
  t.after(() => {
    dom.dispose?.();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "activeWindow");
    Reflect.deleteProperty(globalThis, "activeDocument");
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
  });
  const hooks = registerHooks({
    resolve: (name, context, next) => name === "obsidian" ? { url: "stub:obsidian", shortCircuit: true } : next(name, context),
    load: (url, context, next) => url === "stub:obsidian" ? { format: "module", shortCircuit: true, source: "export class Component { registerEvent() {} } export class ItemView {} export class FileView {} export class MarkdownRenderChild {} export class Scope { register() { return () => {}; } } export class PopoverSuggest {} export class EditorSuggest {} export class FuzzySuggestModal {} export class Modal {} export class PluginSettingTab {} export class TFile {} export class TFolder {} export class Keymap {} export class MarkdownPreviewRenderer {} export class MarkdownRenderer {} export const debounce = run => run; export const setIcon = () => {}; export const setTooltip = () => {}; export const getFrontMatterInfo = () => ({ exists: false }); export const htmlToMarkdown = text => text; export const loadPdfJs = async () => null; export const parseFrontMatterAliases = frontmatter => frontmatter?.aliases ?? null; export const parseLinktext = path => ({ path, subpath: '' }); export const parseYaml = () => ({}); export const prepareFuzzySearch = () => () => null; export const requireApiVersion = () => true; export const getIcon = () => null; export const addIcon = () => {}; export const removeIcon = () => {}; export class Plugin { manifest = { id: 'orbit', version: '0.1.0-dev.24', dir: '.obsidian/plugins/orbit' }; constructor(app) { this.app = app; } register() {} registerView() { this.app.registrations.push('view'); } registerDomEvent() {} addSettingTab() { this.app.registrations.push('settings'); } addCommand(command) { this.app.registrations.push('command'); return command; } removeCommand() {} addStatusBarItem() { this.app.registrations.push('status'); return globalThis.document.createElement('span'); } addRibbonIcon() { this.app.registrations.push('ribbon'); return globalThis.document.createElement('span'); } registerMarkdownCodeBlockProcessor() { this.app.registrations.push('fence'); } async loadData() { return null; } async saveData() {} registerEvent() {} addChild(child) { this.app.registrations.push('child'); child.onload?.(); return child; } removeChild(child) { child.onunload?.(); return child; } registerEditorExtension() { this.app.registrations.push('editor'); } registerMarkdownPostProcessor() {} registerObsidianProtocolHandler() {} } export class MarkdownView {} export const editorLivePreviewField = {}; export const editorInfoField = {}; export class ButtonComponent { static choices = new Map(); setButtonText(text) { this.text = text; return this; } onClick(click) { ButtonComponent.choices.set(this.text, click); return this; } } export class Notice { static active = 0; static total = 0; constructor(message, duration) { globalThis.__orbitTestNotices?.push({ message, duration }); Notice.active++; Notice.total++; } hide() { Notice.active--; ButtonComponent.choices.clear(); } } export const getLanguage = () => 'en'; export const apiVersion = '1.16.2'; export const Platform = { isMobile: true };" } : next(url, context),
  });
  t.after(() => hooks.deregister());
  const { default: OrbitPlugin } = await import("../../../src/main.ts");
  const choices = (await import("obsidian")).ButtonComponent as unknown as { choices: Map<string, (e: { isTrusted: boolean }) => Promise<void>> };
  const notices = (await import("obsidian")).Notice as unknown as { active: number; total: number };
  const never = new Promise<never>(() => {}), asked = Promise.withResolvers<void>();
  const quitting: ((tasks: { add(task: () => Promise<void>): void }) => void)[] = [];
  const opened = new Set<() => void>();
  const workspace = {
    on(name: string, hear: typeof quitting[number] | (() => void)) {
      if (name === "quit") quitting.push(hear);
      if (name === "active-leaf-change") opened.add(hear as () => void);
      return hear;
    },
    offref(ref: () => void) { opened.delete(ref); },
    onLayoutReady(ready: () => void) { ready(); },
    leftRibbon: { removeRibbonAction() {} },
    getActiveFile() { return null; },
    getActiveViewOfType() { return null; },
    getMostRecentLeaf() { return null; },
    getLeavesOfType() { return []; },
    iterateAllLeaves() {},
    containerEl: { ownerDocument: { defaultView: window, querySelector: () => null } },
  };
  const registrations: string[] = [];
  Object.assign(globalThis, { __orbitTestNotices: listed });
  t.after(() => { Reflect.deleteProperty(globalThis, "__orbitTestNotices"); });
  const seenCards = new WeakSet<Element>();
  const messages = new Proxy(listed, {
    get(target, key) {
      for (const card of document.querySelectorAll(".orbit-toast-card")) {
        if (seenCards.has(card)) continue;
        const text = card.querySelector(".orbit-toast-text")?.textContent;
        if (!text) continue;
        seenCards.add(card);
        listed.push({ message: text });
      }
      return Reflect.get(target, key);
    },
  });
  const rawListeners: ((path: string) => void)[] = [];
  const creates = new Set<(file: { path: string }) => void>();
  const plugins = { manifests, plugins: {}, enabledPlugins: new Set(["orbit"]), async loadPlugin() {} };
  const metadataCache = { resolvedLinks: {}, unresolvedLinks: {}, getFirstLinkpathDest() { return null; }, on() {}, offref() {} };
  const storage = new Map<string, unknown>();
  const app = { isMobile, registrations, plugins, appId: "vault", keymap: { pushScope() { return this; }, popScope() { return this; } }, loadLocalStorage: (key: string) => storage.get(key) ?? null, saveLocalStorage: (key: string, value: unknown) => { if (value === null) storage.delete(key); else storage.set(key, value); }, internalPlugins: { plugins: { sync } }, viewRegistry: { viewByType: {} }, commands: { commands: {} }, hotkeyManager: { customKeys: {}, defaultKeys: {} }, workspace, metadataCache, vault: { configDir: ".obsidian", getName() { return "Vault"; }, on(event: string, fn: (path: string) => void) { if (event === "raw") rawListeners.push(fn); if (event === "create") creates.add(fn as unknown as (file: { path: string }) => void); return fn; }, offref(ref: unknown) { creates.delete(ref as (file: { path: string }) => void); const at = rawListeners.indexOf(ref as (path: string) => void); if (at >= 0) rawListeners.splice(at, 1); }, getFiles() { return []; }, getAllLoadedFiles() { return []; }, adapter: adapter ?? { stat() { asked.resolve(); return never; } } } };
  const orbit = new (OrbitPlugin as unknown as new (app: unknown) => { onload(): Promise<void>; close(): Promise<void>; ready?: Promise<void>; changePerson(target: import("../../../src/platform/host/people.ts").PersonChange): Promise<void>; setup: Record<string, unknown>; shell?: { host: import("../../../src/ui/host.ts").Host; say(words: readonly string[]): void }; running?: import("../../../src/platform/host/start.ts").Running; pages?: import("../../../src/platform/pages/obsidian.ts").PagesRuntime })(app);
  const quit = async () => {
    const tasks: Promise<void>[] = [];
    for (const hear of quitting) hear({ add: task => { tasks.push(task()); } });
    await Promise.all(tasks);
  };
  return { app: app as unknown as import("obsidian").App, orbit, registrations, asked: asked.promise, quit, notices, messages, created: (path: string) => { for (const fn of creates) fn({ path }); }, raw: (path: string) => { for (const fn of [...rawListeners]) fn(path); }, choices: choices.choices, openPage: () => { for (const hear of opened) hear(); } };
}

const within = (ms: number, work: Promise<unknown>) => {
  const { promise, resolve } = Promise.withResolvers<string>();
  const timer = setTimeout(resolve, ms, "still waiting");
  void work.then(() => { clearTimeout(timer); resolve("done"); });
  return promise;
};

async function previousLog() {
  const act = JSON.stringify({ v: 1, act: "abcdefghijkl.1", n: 1, at: "2026-12-01", by: { person: "ada" }, device: "me", via: "window", op: "test", do: [] }) + "\n";
  const log = act + JSON.stringify({ seal: "", of: 1, sum: (await hash(act)).slice(0, 20) }) + "\n";
  const path = "log/me/abcdefghijkl-1-1." + (await hash(log)).slice(0, 20) + ".jsonl";
  return { path, log };
}

test("a phone verifies its previous log before migration without dropping the device's drafts", { tags: ["store.locate-folder"] }, async t => {
  profile(t);
  const { path, log: data } = await previousLog();
  const adapter = obsidian(new Map([["Orbit/" + path, data]]), new Set(["Orbit", "Orbit/log", "Orbit/log/me"]));
  const place = { folder: "phone", files: phone(adapter) }, signal = new AbortController().signal;
  const prior = await owner(place, signal, () => {});
  await prior.registration!.remember("me");
  await prior.registration!.written(path, data);
  await prior.local.write(new Map([["draft", "keep"]]));
  await prior.close();
  const next = await owner(place, signal, () => {});
  try {
    assert.equal((await next.local.read(["draft"])).get("draft"), "keep");
    await place.files.migrateRoot(next.local, () => {}, () => {}, () => true);
  } finally { await next.close(); }
  assert.equal(await adapter.read("Orbit-Ob/" + path), data);
  await adapter.remove("Orbit-Ob/" + path);
  const replacement = await owner(place, signal, () => {});
  try { assert.equal((await replacement.local.read(["draft"])).has("draft"), false); }
  finally { await replacement.close(); }
});

test("a destination created while staging wins and a private copy waits for permission", { tags: ["store.locate-folder"] }, async () => {
  const { renderStoreReadme } = await import("../../../src/contracts/store-pages.ts");
  const guide = renderStoreReadme("team"), path = "private/conflicts/held.json";
  const conflict = JSON.stringify({ schema: 1, id: "held", path: "N.md", kind: "text", at: 1, from: 0, to: 1, base: "a", ours: "b", theirs: "c" });
  const files = new Map([["Orbit/README.md", guide], ["Orbit/" + path, conflict]]);
  const adapter = obsidian(files, new Set(["Orbit", "Orbit/private", "Orbit/private/conflicts"]));
  const local = projection(), notices: string[] = [], write = adapter.write;
  adapter.write = async (name, data) => {
    await write(name, data);
    files.set("Orbit-Ob/README.md", "someone else");
  };
  const migrate = (allow: boolean) => phone(adapter).migrateRoot(local, words => notices.push(words.en), () => {}, () => allow);
  await migrate(false);
  assert.equal(files.get("Orbit-Ob/README.md"), "someone else");
  assert.equal(files.has("Orbit-Ob/" + path), false);
  assert.ok(notices.some(line => line.includes("private/")));
  await migrate(true);
  assert.equal(files.get("Orbit-Ob/" + path), conflict);
  assert.equal(files.get("Orbit/" + path), conflict);
  assert.ok(![...files.keys()].some(name => name.endsWith(".part")));
});

async function rootFixture(t: TestContext, initial: Record<string, string>) {
  const { disconnect } = profile(t);
  const files = new Map(Object.entries(initial)), dirs = new Set<string>();
  for (const path of files.keys()) {
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) dirs.add(path.slice(0, at));
  }
  const adapter = obsidian(files, dirs), { app, created } = await plugin(t, adapter);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock }), notices: string[] = [];
  t.after(() => sync.dispose());
  async function open(restart: () => void = () => assert.fail("unexpected restart")) {
    const session = start(app, [], {}, words => notices.push(words.en), {
      version: "0.1.0-dev.24", language: () => "en", sync, clock, device: { platform: "phone", form: "phone", system: "ios", macKeys: true },
      restart,
    });
    try { await session.ready; } finally { await session.close(); }
  }
  return { adapter, files, notices, open, created, disconnect, clock };
}

for (const outcome of ["solo", "team", "lost"] as const) {
  test("creating the new root during a private migration rechecks the workspace: " + outcome, { tags: ["store.locate-folder"] }, async t => {
    const { path, log } = await previousLog(), source = "Orbit/private/" + path;
    const { adapter, files, notices, open, created, disconnect } = await rootFixture(t, { [source]: log });
    const { mkdir, write } = adapter;
    let events = 0, restarts = 0, staged = false;
    adapter.write = async (file, text) => {
      if (text === log && file.startsWith("Orbit-Ob/")) staged = true;
      await write(file, text);
    };
    adapter.mkdir = async dir => {
      await mkdir(dir);
      if (dir !== "Orbit-Ob") return;
      events++;
      created(dir);
      if (outcome === "team") {
        await mkdir("Collaboration");
        await adapter.write("Collaboration/store.json", "{}");
        created("Collaboration/store.json");
      }
      if (outcome === "lost") disconnect();
    };
    const ready = open(() => { restarts++; });
    if (outcome === "solo") await ready;
    else await assert.rejects(ready, { code: "read-only", message: outcome === "lost" ? /lost access to device storage/ : /team data/i });
    assert.equal(staged, outcome === "solo");
    assert.equal(events, 1);
    assert.equal(restarts, outcome === "team" ? 1 : 0);
    assert.equal(files.get(source), log);
    assert.equal(files.get("Orbit-Ob/private/" + path), outcome === "solo" ? log : undefined);
    assert.equal(notices.some(line => line.includes("lost access to device storage")), outcome === "lost");
  });
}

test("sleep during the first folder scan never prevents a personal workspace from opening", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  const vault = obsidian(), clock = new Time(), resume = Promise.withResolvers<void>();
  const state = location.monitor(vault, ".obsidian", "Notes", clock, () => assert.fail("unexpected restart"));
  const list = vault.list;
  vault.list = async path => { await resume.promise; return list(path); };
  const opening = state.open();
  clock.advance(60_000);
  resume.resolve();
  assert.equal((await opening).kind, "solo");
});

test("after sleep a late folder check resumes personal saves without a reload", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  const vault = obsidian(), clock = new Time(), resume = Promise.withResolvers<void>();
  const state = location.monitor(vault, ".obsidian", "Notes", clock, () => assert.fail("unexpected restart"));
  await state.open();
  const storage = guarded(phone(vault), () => true, () => assert.fail("not a device failure"), state.paused);
  const list = vault.list, checking = Promise.withResolvers<void>(), path = "private/log/me/one.jsonl";
  vault.list = async folder => { checking.resolve(); await resume.promise; return list(folder); };
  const scan = state.arrived("Orbit-Ob");
  const refused = assert.rejects(storage.write(path, "first edit"), /timed out.*team data/i);
  await checking.promise;
  clock.advance(60_000);
  await refused;
  assert.equal(await storage.read(path), undefined);
  resume.resolve();
  await scan;
  assert.equal(await storage.read(path), undefined, "finishing the check must not publish the timed-out edit");
  await storage.write(path, "next edit");
  assert.equal(await storage.read(path), "next edit");
});

test("a stalled folder check stops migration with its own explanation", { tags: ["store.locate-folder"] }, async t => {
  const { path, log } = await previousLog(), source = "Orbit/private/" + path;
  const { adapter, files, open, created, clock } = await rootFixture(t, { [source]: log });
  const { mkdir, list } = adapter, checking = Promise.withResolvers<void>();
  adapter.mkdir = async dir => {
    await mkdir(dir);
    if (dir !== "Orbit-Ob") return;
    adapter.list = folder => {
      if (folder !== "") return list(folder);
      checking.resolve();
      return new Promise(() => {});
    };
    created(dir);
  };
  const refused = assert.rejects(open(), { code: "read-only", message: /timed out.*team data/i });
  await checking.promise;
  await clock.advance(10_000);
  await refused;
  assert.deepEqual([...files], [[source, log]]);
});

test("a save during a folder check continues when the workspace is still personal", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  const vault = obsidian(), state = location.monitor(vault, ".obsidian", "Notes", new Time(), () => assert.fail("unexpected restart"));
  await state.open();
  const storage = guarded(phone(vault), () => true, () => assert.fail("not a device failure"), state.paused);
  const path = "private/log/me/one.jsonl";
  state.arrived("Orbit-Ob");
  assert.ok(state.paused());
  await storage.write(path, "my edit");
  assert.equal(await storage.read(path), "my edit");
});

test("a team with Sync off never migrates private files without proof from Git", { tags: ["store.locate-folder"] }, async t => {
  const { path, log } = await previousLog(), source = "Orbit/private/" + path;
  const { files, notices, open } = await rootFixture(t, {
    "Collaboration/store.json": "{}", ".gitignore": "/Orbit/private/\n", [source]: log,
  });
  await open();
  assert.equal(files.has("Orbit-Ob/private/" + path), false);
  assert.equal(files.get(source), log);
  assert.ok(notices.some(line => line.includes("Orbit/private/") && line.includes("Git")));
});

test("a truncated Orbit log keeps sealed acts and a warning; an unsealed file is retried after repair", { tags: ["store.locate-folder"] }, async t => {
  const { path, log } = await previousLog(), partial = log + '{"v":1', other = path.replace("/me/", "/other/");
  const { files, notices, open } = await rootFixture(t, {
    ["Orbit/" + path]: partial, ["Orbit/" + other]: log.split("\n")[0]!,
  });
  await open();
  assert.equal(files.get("Orbit-Ob/" + path), partial);
  assert.equal(files.get("Orbit/" + path), partial);
  assert.ok(notices.some(line => line.includes(path)));
  assert.equal(files.has("Orbit-Ob/" + other), false);
  assert.ok(notices.some(line => line.includes(other)));
  files.set("Orbit/" + other, log);
  await open();
  assert.equal(files.get("Orbit-Ob/" + other), log);
});

test("a deferred private migration never replays verified guides or task pages after regeneration", { tags: ["store.locate-folder"] }, async () => {
  const { renderStoreReadme } = await import("../../../src/contracts/store-pages.ts");
  const { digest } = await import("../../../src/kernel/index.ts");
  const task = (text: string) => "<!-- orbit-readable:begin -->\n<!-- " + digest(text) + " -->\n" + text + "\n<!-- orbit-readable:end -->";
  const { path, log } = await previousLog(), local = projection(), notices: string[] = [];
  const files = new Map([["Orbit/README.md", renderStoreReadme("solo")], ["Orbit/Tasks.md", task("old")], ["Orbit/private/" + path, log]]);
  const adapter = obsidian(files, new Set(["Orbit", "Orbit/private", "Orbit/private/log", "Orbit/private/log/me"]));
  const run = (allowed: boolean) => phone(adapter).migrateRoot(local, words => notices.push(words.en), () => {}, () => allowed);
  await run(false);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("solo"));
  assert.equal(files.get("Orbit-Ob/Tasks.md"), task("old"));
  files.set("Orbit-Ob/README.md", renderStoreReadme("team"));
  files.set("Orbit-Ob/Tasks.md", task("current"));
  notices.length = 0;
  await run(true);
  assert.equal(files.get("Orbit-Ob/private/" + path), log);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.equal(files.get("Orbit-Ob/Tasks.md"), task("current"));
  assert.deepEqual(notices, []);
});

test("an unrelated Orbit tree, including lookalikes and old Personal sources, stays untouched", { tags: ["store.locate-folder"] }, async t => {
  const notes = {
    "Orbit/README.md": "# Orbit\nMy book", "Orbit/Tasks.md": "<!-- orbit-readable:begin -->my words<!-- orbit-readable:end -->",
    "Orbit/log/me/records.jsonl": '{"act":"not a record"}', "Orbit/private/diary.md": "mine",
    "Orbit/private/conflicts/random.json": '{"schema":1}', "Orbit/data/tasks/notes.md": "old Personal",
    "Orbit/Orbit.md": "other",
  };
  const { files, open } = await rootFixture(t, notes);
  await open();
  assert.deepEqual(Object.fromEntries(files), notes);
});

test("verified logs, private records, the guide and the marked task page copy once and stay backed up in place", { tags: ["store.locate-folder"] }, async t => {
  const { renderStoreReadme } = await import("../../../src/contracts/store-pages.ts");
  const { digest } = await import("../../../src/kernel/index.ts");
  const { path, log } = await previousLog();
  const sources = {
    ["Orbit/" + path]: log, ["Orbit/private/" + path]: log,
    "Orbit/README.md": renderStoreReadme("solo"),
    "Orbit/Tasks.md": "<!-- orbit-readable:begin -->\n<!-- " + digest("tasks") + " -->\ntasks\n<!-- orbit-readable:end -->",
    "Orbit/private/conflicts/c1.json": JSON.stringify({ schema: 1, id: "c1", path: "N.md", kind: "text", at: 1, from: 0, to: 1, base: "a", ours: "b", theirs: "c" }),
  };
  const { files, open } = await rootFixture(t, { ...sources, "Orbit/Note.md": "mine" });
  await open();
  for (const [name, bytes] of Object.entries(sources)) {
    assert.equal(files.get(name), bytes);
    assert.equal(files.get(name.replace("Orbit/", "Orbit-Ob/")), bytes, name);
  }
  assert.equal(files.has("Orbit-Ob/Note.md"), false);
  files.delete("Orbit-Ob/README.md");
  await open();
  assert.equal(files.has("Orbit-Ob/README.md"), false);
});

test("a different target is never replaced and the conflict names both folders", { tags: ["store.locate-folder"] }, async t => {
  const { renderStoreReadme } = await import("../../../src/contracts/store-pages.ts");
  const notes = { "Orbit/README.md": renderStoreReadme("team"), "Orbit-Ob/README.md": "already here" };
  const { files, open, notices } = await rootFixture(t, notes);
  await open();
  assert.deepEqual(Object.fromEntries(files), notes);
  assert.ok(notices.some(line => line.includes("Orbit/") && line.includes("Orbit-Ob/") && line.includes("README.md")));
});

test("interrupted migration retries only an unpublished copy and never discards either original", { tags: ["store.locate-folder"] }, async t => {
  const { renderStoreReadme } = await import("../../../src/contracts/store-pages.ts");
  const guide = renderStoreReadme("team").replace("所有共享与设备记录。", "所有协作与本机记录。")
    .replace("根据事件记录生成的只读任务视图，修改请通过 Orbit 进行。", "根据事件日志生成的只读任务视图，改动请通过 Orbit 进行。");
  const { adapter, files, open } = await rootFixture(t, { "Orbit/README.md": guide });
  const rename = adapter.rename;
  adapter.rename = async () => { throw new Error("interrupted"); };
  await assert.rejects(open(), /interrupted/);
  assert.deepEqual([...files], [["Orbit/README.md", guide]]);
  adapter.rename = rename;
  await open();
  assert.equal(files.get("Orbit-Ob/README.md"), guide);
});

test("G1: production roster, live appointment, handoff, sync and a cold new device", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, async t => {
  profile(t);
  const vault = obsidian(new Map(), new Set(["Tools", "Tools/obsidian"]));
  await vault.write("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["alice"] }));
  const { app } = await plugin(t, vault);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const { modules } = await import("../../../src/modules/index.ts");
  const { attachRole } = await import("../../../src/platform/host/role.ts");
  const { contract, give, implement } = await import("../../../src/kernel/index.ts");
  const { identityReads } = await import("../../../src/contracts/identity.ts");
  const { approvedBuilds, handOverMaintainers, maintainers, importMaintainers } = await import("../../../src/contracts/guard-team.ts");
  const { Hub } = await import("../../kit/world/carriers.ts");
  const { SigningWorld } = await import("../../kit/world/signing-world.ts");
  const { verifiedGit } = await import("../../modules/guard/team-fixtures.ts");
  const world = await SigningWorld.withPeople(243, ["alice", "bob"]), hub = new Hub(world), owners = new Map<string, string>();
  const idContract = contract({
    id: "identity", fixed: true, name: { en: "Identity", zh: "身份" }, what: { en: "Verified test devices", zh: "已验证测试设备" },
    points: [identityReads], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  const verifiedIdentity = {
    of: idContract,
    load: async () => ({
      default: implement(idContract, context => ({
        gives: {
          "identity.reads": {
            here: () => ({ called: context.me }) as never,
            author: (wrote: Stamp) => (owners.get(wrote.device!) === wrote.by?.person ? wrote.by!.person : null),
            devicesOf: (person: string) => [...owners].flatMap(([device, owner]) => owner === person ? [device] : []),
            vouches: (key: string, _: string, person: string) => world.vouches(key, person),
            isHere: () => false,
            mine: () => [context.me],
          } as never,
        },
      })),
    }),
  };
  const guard = [...modules.filter(m => m.of.id === "guard"), verifiedIdentity];
  const open = async (person: string) => {
    const dev = new Device(world, guard, person, { keys: world.keys(person) });
    dev.setup = () => ({ person, workspace: { kind: "team", name: "Studio" }, services: [verifiedGit("alice")], ...(person === "alice" && { environment: { role: "maintainer" } }) });
    await dev.open();
    t.after(() => dev.close());
    await world.finish(dev.orbit.part("identity").start());
    await world.finish(dev.orbit.part("guard").start());
    await world.finish(dev.orbit.still());
    return dev;
  };
  const life = new AbortController();
  t.after(() => life.abort());
  const alice = await open("alice"), bob = await open("bob");
  const initial = {
    key: "roster:team",
    record: { from: "orbit-sync", edition: "team" as const, place: "Tools/obsidian/sync.json",
      values: { members: ["alice"], written: ["alice"], logins: { alice: "alice" }, genesis: "a".repeat(40), source: "old" } },
  };
  for (const outcome of ["taken", "nothing-new"]) {
    const result = await world.finish(alice.orbit.me.call(importMaintainers.team, initial, { press: alice.orbit.press() }));
    assert.equal(result.out, outcome);
  }
  attachRole(alice.orbit, life.signal);
  attachRole(bob.orbit, life.signal);
  await world.finish(bob.orbit.still());
  const share = async () => {
    for (const dev of [alice, bob]) {
      await world.finish(hub.meet(dev, "sync"));
      await world.finish(dev.orbit.still());
    }
  };
  const stamp = async ({ orbit, person }: Device): Promise<Stamp> => {
    owners.set(orbit.store.device, person);
    const build = orbit.store.table(approvedBuilds).change("plugin:" + (owners.size + world.now), { pluginId: "demo" }, true);
    const { act, n, at, by, device } = await world.finish(orbit.store.commit({ by: { person }, op: "test.wrote", via: "window", do: [build] }));
    return { act, n, at, by, device };
  };
  const first = await stamp(alice);
  world.now += 60000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["bob"] }, { press: alice.orbit.press() }));
  await share();
  assert.equal(bob.orbit.unmet({ role: "maintainer" }), undefined);
  world.now += 60000;
  const middle = await stamp(bob);
  world.now += 60000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["alice"] }, { press: alice.orbit.press() }));
  await share();
  assert.equal(alice.orbit.unmet({ role: "maintainer" }), "role");
  world.now += 60000;
  const after = await stamp(bob);
  await share();
  const disk = phone(vault);
  for (const [path, text] of hub.files) await disk.write(path, text);
  const time = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock: time });
  t.after(() => sync.dispose());
  let restarts = 0;
  const openHost = () => start(app, guard, { services: [verifiedGit("alice")] }, () => {}, { version: "0.1.0-dev.24", language: () => "en", sync, clock: time, device: { platform: "phone", form: "phone", system: "ios", macKeys: true }, restart: () => { restarts++; } });
  const initialHost = openHost();
  try {
    const { pendingIdentity } = await initialHost.ready;
    assert.ok(pendingIdentity);
    await pendingIdentity.choose("new");
    assert.equal(restarts, 1);
  } finally { await initialHost.close(); }
  const signInHost = openHost();
  try {
    await (await signInHost.ready).changePerson({ kind: "signIn", name: "bob" });
    assert.equal(restarts, 2);
  } finally { await signInHost.close(); }
  const session = openHost();
  try {
    const { orbit: cold } = await session.ready;
    assert.equal(cold.me.workspace.kind, "team");
    await cold.still();
    for (const orbit of [alice.orbit, bob.orbit, cold]) {
      let api: import("../../../src/contracts/guard-team.ts").Maintainers | undefined;
      orbit.me.items(maintainers, items => { api = items[0]?.code; });
      if (orbit === cold) await orbit.still();
      else await world.finish(orbit.still());
      assert.ok(api);
      assert.deepEqual([first, middle, after].map(s => api!.maintained(s)), [true, true, true]);
      assert.equal(api.maintained({ ...after, device: "device-stranger" }), null);
      assert.deepEqual(api.people(), ["bob"]);
    }
    assert.equal(cold.unmet({ role: "maintainer" }), undefined, "normal host open should follow the current roster");
  } finally {
    await session.close();
  }
});

test("restoring a second profile neither lists nor opens the first person's kept file", { tags: ["guard.kept-versions"] }, async t => {
  profile(t);
  const { app } = await plugin(t, obsidian());
  const { start } = await import("../../../src/platform/host/start.ts");
  const { keepVersion, listVersions, readVersion } = await import("../../../src/platform/host/versions.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const time = createFakeClock();
  const sync = createObsidianSyncAdapter({ app, clock: time });
  t.after(() => sync.dispose());
  const now = new World(3).now;
  let first = "";
  let requested = false;
  const open = () => start(app, [], {}, () => {}, { language: () => "en", version: "0.1.0-dev.24", sync, clock: time, device: { platform: "phone", form: "phone", system: "ios", macKeys: true }, restart: () => { requested = true; } });
  let session = open();
  try {
    for (const person of ["ada", "ben", "ada"]) {
      requested = false;
      await (await session.ready).changePerson({ kind: "signIn", name: person });
      assert.ok(requested);
      await session.close();
      session = open();
      const { host } = await session.ready;
      assert.equal(host.person.id, person);
      const { versions } = host;
      assert.ok(versions);
      if (person === "ben") {
        assert.equal((await listVersions(versions, now)).count, 0);
        await assert.rejects(readVersion(versions, first, now), { code: "missing" });
      }
      if (!first || person === "ben") await keepVersion(versions, person + ".md", new TextEncoder().encode(person), "takeover", now);
      const { versions: saved } = await listVersions(versions, now);
      assert.deepEqual(saved.map(row => row.path), [person + ".md"]);
      first ||= saved[0]!.id;
      if (person === "ada") assert.equal(new TextDecoder().decode((await readVersion(versions, first, now)).bytes), "ada");
    }
  } finally { await session.close(); }
});

test("the plugin opens no store on a new device until Sync drains the first download", { tags: ["obsidian-sync.first-start-wait"] }, async t => {
  profile(t);
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], initial: true, ready: false });
  const listening = Promise.withResolvers<void>(), on = f.instance.on;
  f.instance.on = (event: string, fn: () => void) => {
    const ref = on(event, fn);
    if (event === "new-log") listening.resolve();
    return ref;
  };
  const adapter = obsidian(), { orbit } = await plugin(t, adapter, f.syncPluginWrapper);
  try {
    await orbit.onload();
    await listening.promise;
    f.instance.initial = false;
    f.instance.ready = true;
    f.instance.newServerFiles.push({ path: "Note.md" });
    f.emit("status-change");
    assert.equal((await adapter.list("Orbit-Ob/log")).folders.length, 0);
    assert.ok(!orbit.running && f.listenerCount() > 0);
    f.instance.newServerFiles.length = 0;
    f.emit("status-change");
    await orbit.ready;
    assert.ok(orbit.running);
    assert.equal(f.listenerCount(), 3);
  } finally { await orbit.close(); }
  assert.equal(f.listenerCount(), 0);
});

test("before the first download settles, a private write stays off the vault even before a team sign arrives", { tags: ["obsidian-sync.first-start-wait"] }, async t => {
  profile(t);
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], pause: true, initial: true, ready: false });
  const adapter = obsidian(), { orbit } = await plugin(t, adapter, f.syncPluginWrapper);
  try {
    await orbit.onload();
    await orbit.ready;
    const running = orbit.running!.orbit;
    let said = "";
    orbit.shell!.say = words => { said = words.join(" "); };
    await running.store.privateFiles.write("files/early.md", "Only on this device");
    await adapter.mkdir("Collaboration");
    await adapter.mkdir("Collaboration/log");
    assert.match(said, /this device only/);
    assert.equal(await adapter.stat("Orbit-Ob/private/files/early.md"), null);
    assert.equal(running.me.workspace.kind, "team");
  } finally { await orbit.close(); }
});

test("a device can choose to check for team signs instead of assuming a team while Sync cannot deliver", { tags: ["obsidian-sync.first-start-wait"] }, async t => {
  profile(t);
  const f = createFakeObsidianSyncApp(), adapter = obsidian();
  const { orbit, choices } = await plugin(t, adapter, f.syncPluginWrapper);
  try {
    await orbit.onload();
    await orbit.ready;
    assert.equal(orbit.running!.orbit.me.workspace.kind, "team");
    const choose = choices.get("Only I use it");
    assert.ok(choose);
    await choose({ isTrusted: false });
    assert.equal(orbit.running!.orbit.me.workspace.kind, "team");
    await choose({ isTrusted: true });
    await orbit.ready;
    assert.equal(orbit.running!.orbit.me.workspace.kind, "solo");
    assert.equal(choices.size, 0);
    const saved = orbit.ready, moving = Promise.withResolvers<void>();
    const getStatus = f.instance.getStatus.bind(f.instance);
    f.instance.getStatus = () => {
      if (f.instance.syncing) moving.resolve();
      return getStatus();
    };
    f.instance.setSyncType("unsupported", true);
    const reopened = orbit.ready;
    assert.ok(reopened !== saved);
    f.instance.syncing = true;
    await moving.promise;
    f.instance.syncing = false;
    f.emit("status-change");
    await reopened;
    assert.ok(orbit.ready === reopened, "only one restart after Sync settles");
  } finally { await orbit.close(); }
});

test("the running plugin warns without opening settings, once per start, only on the device missing the switch", { tags: ["obsidian-sync.settings-status"] }, async t => {
  profile(t);
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"] });
  const { orbit, notices, openPage } = await plugin(t, obsidian(), f.syncPluginWrapper);
  try {
    await orbit.onload();
    await orbit.ready;
    const warning = orbit.shell!.host.pageWarning!;
    const before = notices.total;
    assert.equal(warning.peek(), null);
    f.instance.setSyncType("unsupported", false);
    f.emit("new-log");
    assert.match(warning.peek()!.text[1], /tasks and comments/);
    assert.match(warning.peek()!.action!.label[0], /开启/);
    assert.equal(notices.total, before + 1);
    f.instance.setSyncType("unsupported", true);
    assert.equal(warning.peek(), null);
    assert.equal(notices.active, 0);
    f.instance.setSyncType("unsupported", false);
    assert.ok(warning.peek() && notices.total === before + 1);
    f.syncPluginWrapper.enabled = false;
    openPage();
    assert.equal(warning.peek(), null);
  } finally { await orbit.close(); }
  assert.equal(f.listenerCount(), 0);
});

test("with the old board listed but not loaded, Orbit registers just the status line", { tags: ["transfer.plugin-takeover"] }, async t => {
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", '["orbit","orbit-board"]');
  const { orbit, registrations } = await plugin(t, adapter, undefined, { "orbit-board": { name: "Orbit Board", version: "0.1.0" } });
  await orbit.onload();
  await orbit.ready;
  assert.deepEqual(registrations, ["status"]);
  assert.equal(orbit.running, undefined);
  assert.equal(await adapter.read(".obsidian/community-plugins.json"), '["orbit","orbit-board"]');
  assert.deepEqual(await adapter.list("Orbit-Ob"), { files: [], folders: [] });
});

test("conflict files can read the active device before Orbit opens", async t => {
  profile(t);
  const { orbit } = await plugin(t, obsidian());
  const open = Orbit.open;
  let result: PromiseSettledResult<readonly string[]> | undefined;
  t.mock.method(Orbit, "open", async (...args: Parameters<typeof open>) => {
    const files = args[2].services?.find(([key]) => key === conflictFiles)?.[1] as ConflictFiles | undefined;
    if (files) [result] = await Promise.allSettled([files.local(t.signal)]);
    return open(...args);
  });
  try {
    await orbit.onload();
    await orbit.ready;
    assert.deepEqual(result, { status: "fulfilled", value: [] });
    assert.ok(orbit.running);
  } finally { await orbit.close(); }
});

test("a late host close cannot detach the next profile's page storage", async t => {
  profile(t);
  const { orbit } = await plugin(t, obsidian());
  try {
    await orbit.onload();
    await orbit.ready;
    const { running, pages } = orbit;
    assert.ok(running && pages);
    const closing = running.close();
    const release = pages.bindStorage(projection());
    await closing;
    assert.deepEqual(await pages.conflicts.local(t.signal), []);
    release();
    await assert.rejects(pages.conflicts.local(t.signal), /storage of this device is not open/);
  } finally { await orbit.close(); }
});

test("with an uninstalled old board listed, Orbit wakes normally", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", '["orbit","orbit-board"]');
  const { orbit } = await plugin(t, adapter);
  await orbit.onload();
  await orbit.ready;
  assert.ok(orbit.running);
  await orbit.close();
});

test("beside installed old plugins, Orbit asleep at start says so with a notice on a computer as well as on a phone", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", '["orbit","orbit-board"]');
  const manifests = { "orbit-board": { name: "Orbit Board", version: "0.1.0" } };
  for (const isMobile of [false, true]) {
    const { orbit, messages, app } = await plugin(t, adapter, undefined, manifests, isMobile);
    (app as unknown as { plugins: { enabledPlugins: Set<string> } }).plugins.enabledPlugins.add("orbit-board");
    await orbit.onload();
    await orbit.ready;
    assert.equal(orbit.running, undefined, "the old plugins are switched on, so Orbit sleeps");
    assert.ok(messages.length >= 1, (isMobile ? "phone" : "computer") + " says Orbit is asleep");
    assert.match(String(messages[0]!.message), /Orbit is asleep\. Check the switch/);
    const actions = document.querySelector(".orbit-toast-actions")?.textContent ?? "";
    assert.match(actions, /Check/);
    assert.doesNotMatch(actions, /Start Orbit|Start again/);
  }
});

test("switching an old plugin on while Orbit runs says Check the switch on a phone and a computer", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", '["orbit"]');
  const manifests = { "orbit-board": { name: "Orbit Board", version: "0.1.0" } };
  for (const isMobile of [false, true]) {
    const { orbit, messages, app } = await plugin(t, adapter, undefined, manifests, isMobile);
    (orbit as unknown as { transferSupport: { carrierRunning?: () => boolean } }).transferSupport.carrierRunning = () => true;
    await orbit.onload();
    await orbit.ready;
    assert.ok(orbit.running);
    const plugins = (app as unknown as { plugins: { enabledPlugins: Set<string>; loadPlugin(id: string): Promise<void> } }).plugins;
    await plugins.loadPlugin("orbit-board");
    assert.equal(orbit.running, undefined, "the old plugin is switched on, so Orbit sleeps");
    assert.equal(plugins.enabledPlugins.has("orbit-board"), false, "enabledPlugins is not updated yet");
    assert.ok(messages.some(n => /Orbit is asleep\. Check the switch/.test(String(n.message))), (isMobile ? "phone" : "computer") + ": " + JSON.stringify(messages.map(n => String(n.message))));
    const actions = [...document.querySelectorAll(".orbit-toast-actions")].map(one => one.textContent);
    assert.ok(actions.some(one => /Check/.test(one ?? "")), "actions: " + JSON.stringify({ actions, messages: messages.map(n => String(n.message)), html: document.body?.innerHTML?.slice(-900) }));
    assert.ok(!actions.some(one => /Reload Obsidian|Start Orbit/.test(one ?? "")));
    await new Promise(resolve => setTimeout(resolve, 20));
  }
});

test("with old plugins installed and a list that cannot be read, Orbit sleeps with a lasting Reload Obsidian notice", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", "{");
  const manifests = { "orbit-board": { name: "Orbit Board", version: "0.1.0" } };
  const { orbit, messages } = await plugin(t, adapter, undefined, manifests, true);
  const logged = t.mock.method(console, "error", () => {});
  await orbit.onload();
  await orbit.ready;
  assert.equal(orbit.running, undefined);
  assert.equal(logged.mock.calls.length, 1, "the read failure is reported once");
  assert.match(String(messages[0]!.message), /Orbit is asleep\. Reload Obsidian/);
  const actions = document.querySelector(".orbit-toast-actions")?.textContent ?? "";
  assert.match(actions, /Reload Obsidian/);
  assert.doesNotMatch(actions, /Start Orbit/);
});

test("a start that ends before a restart is set offers Start again that reloads Obsidian", async t => {
  profile(t);
  const adapter = obsidian(), { orbit, messages, app } = await plugin(t, adapter);
  const plugins = (app as unknown as { plugins: object }).plugins;
  Object.defineProperty(plugins, "loadPlugin", { configurable: true, set() { throw new Error("plugin manager unavailable"); } });
  let reloads = 0;
  Object.defineProperty(window.location, "reload", { configurable: true, value: () => { reloads++; } });
  const logged = t.mock.method(console, "error", () => {});
  await orbit.onload();
  await orbit.ready;
  await Promise.resolve();
  assert.equal(orbit.running, undefined);
  assert.ok(logged.mock.calls.some(c => c.arguments.some(arg => /Orbit did not start/.test(String(arg)))), "the reason goes to the console");
  const actions = () => document.querySelector(".orbit-toast-actions")?.textContent ?? "";
  assert.match(actions(), /Start again/, "the notice offers Start again: " + actions());
  const button = document.querySelector(".orbit-toast-actions button");
  assert.ok(button, "the notice offers Start again: " + (document.querySelector(".orbit-toast-actions")?.textContent ?? ""));
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(reloads, 1);
});

test("with no old plugin installed, a missing, empty or half-written plugin list leaves Orbit running", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  for (const raw of [undefined, "", "{", "[]"] as const) {
    const adapter = obsidian();
    if (raw !== undefined) await adapter.write(".obsidian/community-plugins.json", raw);
    const { orbit } = await plugin(t, adapter);
    await orbit.onload();
    await orbit.ready;
    assert.ok(orbit.running, "runs with community-plugins.json = " + JSON.stringify(raw));
    await orbit.close();
  }
});

test("a start that ends without Orbit running says so and offers to start again", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian(), { orbit, messages } = await plugin(t, adapter);
  const logged = t.mock.method(console, "error", () => {});
  await orbit.onload();
  await orbit.ready;
  assert.ok(orbit.running);
  await assert.rejects(orbit.changePerson({ kind: "existing", id: "missing" }), /Unknown person on this device/);
  await orbit.ready;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(orbit.running, undefined);
  assert.ok(messages.some(n => /Orbit did not start/.test(String(n.message))), "the notice says Orbit did not start");
  assert.ok(logged.mock.calls.some(call => call.arguments.some(arg => /Orbit did not start/.test(String(arg)))), "the reason goes to the console");
  assert.match(document.querySelector(".orbit-toast-actions")?.textContent ?? "", /Start again/);
});

test("an arriving old list stops Orbit and tells the user neither version runs until reload, while a transient corrupt list does nothing", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian();
  await adapter.write(".obsidian/community-plugins.json", '["orbit"]');
  const manifests = { "orbit-board": { name: "Orbit Board", version: "0.1.0" } };
  const { orbit, messages, raw } = await plugin(t, adapter, undefined, manifests, false);
  (orbit as unknown as { transferSupport: { carrierRunning?: () => boolean } }).transferSupport.carrierRunning = () => true;
  await orbit.onload();
  await orbit.ready;
  assert.ok(orbit.running);
  await adapter.write(".obsidian/community-plugins.json", "{");
  raw(".obsidian/community-plugins.json");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(orbit.running);
  await adapter.write(".obsidian/community-plugins.json", '["orbit","orbit-board"]');
  raw(".obsidian/community-plugins.json");
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(orbit.running, undefined);
  assert.ok(messages.some(n => /Neither version is running until Obsidian reloads/.test(String(n.message))));
});

test("when Obsidian quits, words that are not saved yet are kept before Orbit closes", { tags: ["runtime.quit-flush"] }, async t => {
  profile(t);
  const adapter = obsidian(), { orbit, quit } = await plugin(t, adapter);
  await orbit.onload();
  await orbit.ready;
  assert.ok(orbit.running, "Orbit runs");
  const running = orbit.running.orbit, { me } = running;
  let open = false;
  me.on(leaving, async () => {
    await Promise.resolve();
    open = !me.signal.aborted;
    await me.call(switchModule, { module: "unsaved-words", on: false, for: "person" }, { press: running.press() });
  });
  await quit();
  const names = await Promise.all((await adapter.list("Orbit-Ob/log")).folders.map(folder => adapter.list(folder)));
  const kept = await Promise.all(names.flatMap(({ files }) => files).map(file => adapter.read(file)));
  assert.deepEqual({ open, kept: kept.some(text => text.includes("unsaved-words")), closed: me.signal.aborted }, { open: true, kept: true, closed: true });
});

test("the phone host signs on first open and restarts after each renewal with its drafts intact", { tags: ["identity.trust"] }, async t => {
  profile(t);
  const adapter = obsidian(), { orbit: instance } = await plugin(t, adapter);
  try {
    await instance.onload();
    await instance.ready;
    await instance.changePerson({ kind: "signIn", name: "alice" });
    const notices: string[] = [];
    t.mock.method(instance.shell!, "say", (words: readonly [string, string]) => { notices.push(words[1]); });
    const here = async () => {
      const running = instance.running!;
      const { out } = await running.orbit.me.call(getIdentity, {});
      assert.ok(out.key && out.code);
      assert.equal(out.device, running.orbit.store.device);
      assert.equal(out.person, running.orbit.person);
      return out;
    };
    let current = await here();
    assert.equal(current.person, "alice");
    for (let round = 0; round < 2; round++) {
      const { orbit } = instance.running!;
      const previous = current;
      await orbit.host.local.write("draft/note", current.person);
      const closing = new Promise<void>(resolve => orbit.me.signal.addEventListener("abort", () => resolve(), { once: true }));
      await orbit.me.call(renewDevice, { before: "me" }, { press: orbit.press() });
      await closing;
      await instance.ready;
      current = await here();
      assert.notEqual(current.code, previous.code);
      assert.notEqual(current.device, previous.device);
      assert.notEqual(current.key, previous.key);
      assert.equal(current.person, previous.person);
      assert.equal(await instance.running!.orbit.host.local.read("draft/note"), previous.person);
      assert.equal(notices.length, 1);
      assert.match(notices.shift()!, /new comparison code/);
    }
  } finally { await instance.close(); }
});

test("a phone lets a first sign-in claim the present area, isolates a second person with a fresh key, and returns to the first with her drafts", { tags: ["identity.trust", "identity.devices"] }, async t => {
  const { rows } = profile(t);
  const adapter = obsidian(), { orbit: instance } = await plugin(t, adapter);
  try {
    await instance.onload();
    await instance.ready;
    const firstKey = (await instance.running!.orbit.me.call(getIdentity, {})).out.key;
    assert.ok(firstKey);
    await instance.running!.orbit.host.local.write("draft/note", "Alice’s draft");

    await instance.changePerson({ kind: "signIn", name: "alice" });
    const aliceIdentity = (await instance.running!.orbit.me.call(getIdentity, {})).out;
    assert.equal(aliceIdentity.person, "alice");
    assert.notEqual(aliceIdentity.key, firstKey);
    assert.equal(await instance.running!.orbit.host.local.read("draft/note"), "Alice’s draft");

    await instance.changePerson({ kind: "signIn", name: "bob" });
    const bobIdentity = (await instance.running!.orbit.me.call(getIdentity, {})).out;
    assert.equal(bobIdentity.person, "bob");
    assert.notEqual(bobIdentity.key, aliceIdentity.key);
    assert.equal(await instance.running!.orbit.host.local.read("draft/note"), undefined);
    await instance.running!.orbit.host.local.write("draft/note", "Bob’s draft");
    const retiredAlice = [...rows.values()].find((v): v is { key?: string; privateKey?: unknown; retired?: boolean } => typeof v === "object" && v !== null && (v as { key?: string }).key === aliceIdentity.key);
    assert.equal(retiredAlice?.retired, true);
    assert.equal(retiredAlice?.privateKey, undefined);

    await instance.changePerson({ kind: "signIn", name: "alice" });
    const backIdentity = (await instance.running!.orbit.me.call(getIdentity, {})).out;
    assert.equal(backIdentity.person, "alice");
    assert.notEqual(backIdentity.key, aliceIdentity.key);
    assert.equal(await instance.running!.orbit.host.local.read("draft/note"), "Alice’s draft");
  } finally { await instance.close(); }
});

test("a disk that does not answer keeps neither Obsidian from opening nor from quitting", async t => {
  profile(t);
  const { orbit, asked } = await plugin(t), opening = orbit.onload();
  opening.catch(() => {});
  const opened = await within(1_000, opening);
  assert.equal(await within(2000, asked), "done", "startup reached the deliberately stalled adapter");
  const quit = await within(6_000, orbit.close());
  assert.deepEqual({ opened, quit }, { opened: "done", quit: "done" });
});
test("a team marker in the new root makes a vault a team, and a solo store never gets one", { tags: ["runtime.solo-workspace-mode", "store.locate-folder"] }, async () => {
  const vault = obsidian(), open = () => location.workspace(vault, ".obsidian", "Notes"), told: string[] = [];
  await vault.mkdir("Orbit-Ob");
  await vault.mkdir("Orbit-Ob/log");
  await vault.mkdir("Orbit-Ob/log/me");
  await vault.write("Orbit-Ob/log/me/2026-01-01.jsonl", "{}\n");
  await vault.write("Orbit-Ob/README.md", "# Orbit");
  assert.equal((await open()).kind, "solo");
  assert.equal(await location.markTeam(vault, words => told.push(words.en)), true);
  assert.equal(await vault.read("Orbit-Ob/team.json"), '{"schema":1}\n');
  assert.equal((await open()).kind, "team");
  await vault.write("Orbit-Ob/team.json", "kept by hand");
  assert.equal(await location.markTeam(vault, words => told.push(words.en)), false);
  assert.equal(await vault.read("Orbit-Ob/team.json"), "kept by hand");
  assert.deepEqual(told, []);
});

test("a team marker left in the earlier root counts, and an unwritable new root says so", { tags: ["store.locate-folder"] }, async () => {
  const earlier = obsidian();
  await earlier.mkdir("Orbit");
  await earlier.write("Orbit/team.json", '{"schema":1}\n');
  assert.equal((await location.workspace(earlier, ".obsidian", "Notes")).kind, "team");

  const vault = obsidian(), told: string[] = [];
  vault.write = async () => { throw new Error("EROFS"); };
  assert.equal(await location.markTeam(vault, words => told.push(words.en)), false);
  assert.equal(told.length, 1);
  assert.equal((await location.workspace(vault, ".obsidian", "Notes")).kind, "solo");
});

test("a team marker arriving in a solo vault pauses writes and restarts Orbit", { tags: ["store.locate-folder"] }, async () => {
  const vault = obsidian();
  let restarts = 0;
  const state = location.monitor(vault, ".obsidian", "Notes", new Time(), () => { restarts++; });
  assert.equal((await state.open()).kind, "solo");
  await vault.mkdir("Orbit-Ob");
  await vault.write("Orbit-Ob/team.json", '{"schema":1}\n');
  await state.arrived("Orbit-Ob/team.json");
  assert.equal(restarts, 1);
  assert.equal(state.paused(), true);
});
test("a team marker arriving under Orbit-Ob reaches the monitor through the vault watch", { tags: ["store.locate-folder"] }, async t => {
  await plugin(t);
  const { watch } = await import("../../../src/platform/host/start.ts");
  const handlers = new Map<string, (file: { path: string }) => void>(), arrived: (string | undefined)[] = [], reported: (string | undefined)[] = [];
  const app = { vault: { on(name: string, fn: (file: { path: string }) => void) { handlers.set(name, fn); return fn; }, offref() {} } };
  const life = new AbortController();
  const { observe } = watch(app as never, { woke() {} } as never, life.signal, path => arrived.push(path), () => {}, () => {});
  observe(path => reported.push(path), life.signal);
  for (const path of ["Orbit-Ob/team.json", "Orbit-Ob/log/me/2026-01-01.jsonl"]) handlers.get("create")!({ path });
  assert.deepEqual(arrived, ["Orbit-Ob/team.json", "Orbit-Ob/log/me/2026-01-01.jsonl"]);
  assert.deepEqual(reported, ["team.json", "log/me/2026-01-01.jsonl"]);
});

test("the team marker is written into a vault that has no Orbit-Ob folder yet", { tags: ["store.locate-folder"] }, async () => {
  const files = new Map<string, string>(), dirs = new Set<string>();
  const dirOf = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const strict = {
    async stat(path: string) {
      if (!files.has(path) && !dirs.has(path)) return null;
      return { type: files.has(path) ? "file" as const : "folder" as const, size: files.get(path)?.length ?? 0, mtime: 1, ctime: 1 };
    },
    async list(dir: string) { return { files: [...files.keys()].filter(path => dirOf(path) === dir), folders: [...dirs].filter(path => dirOf(path) === dir) }; },
    async read(path: string) { return files.get(path)!; },
    async mkdir(dir: string) { if (dirs.has(dir)) throw new Error("EEXIST"); dirs.add(dir); },
    async write(path: string, text: string) { if (!dirs.has(dirOf(path))) throw new Error("ENOENT"); files.set(path, text); },
  };
  const told: string[] = [];
  assert.equal(await location.markTeam(strict, words => told.push(words.en)), true);
  assert.equal(told.length, 0);
  assert.equal(files.get("Orbit-Ob/team.json"), '{"schema":1}\n');
  assert.equal((await location.workspace(strict, ".obsidian", "Notes")).kind, "team");
  assert.equal(await location.markTeam(strict, words => told.push(words.en)), false);
  assert.equal(told.length, 0);
});

test("recordHealth.watch supports multiple concurrent aside observers without clobbering", async t => {
  profile(t);
  const files = new Map<string, string>();
  const adapter = obsidian(files, new Set());
  const { app } = await plugin(t, adapter);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const { recordHealth } = await import("../../../src/contracts/system.ts");
  const { contract, implement } = await import("../../../src/kernel/index.ts");
  const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock });
  t.after(() => sync.dispose());
  let health: { readonly version: string; watch(show: (aside: number, newer?: boolean) => void): () => void } | undefined;
  const probeContract = contract({ id: "system", name: { en: "Probe", zh: "探针" }, uses: [recordHealth] });
  const probeMod = { of: probeContract, load: async () => ({ default: implement(probeContract, ctx => { health = ctx.use(recordHealth); return {}; }) }) };
  const session = start(app, [probeMod], {}, () => {}, {
    version: "0.1.0-dev.24", language: () => "en", sync, clock,
    device: { platform: "phone", form: "phone", system: "ios", macKeys: true },
    restart: () => {},
  });
  try {
    const running = await session.ready;
    await running.orbit.part("system").start();
    assert.ok(health);
    const seenA: [number, boolean][] = [], seenB: [number, boolean][] = [];
    const stopA = health.watch((count, newer) => seenA.push([count, Boolean(newer)]));
    const stopB = health.watch((count, newer) => seenB.push([count, Boolean(newer)]));
    const futureLine = JSON.stringify({ v: 99, act: "futuredev001.1", n: 1, at: "2026-12-30T00:00:00.000Z", by: { person: "me" }, device: "futuredev", via: "window", op: "test", do: [] }) + "\n";
    const futureSum = (await hash(futureLine)).slice(0, 20);
    const futureLog = futureLine + JSON.stringify({ seal: "", of: 1, sum: futureSum }) + "\n";
    const futurePath = "Orbit-Ob/log/futuredev/futuredev001-1-1." + (await hash(futureLog)).slice(0, 20) + ".jsonl";
    await adapter.mkdir("Orbit-Ob");
    await adapter.mkdir("Orbit-Ob/log");
    await adapter.mkdir("Orbit-Ob/log/futuredev");
    await adapter.write(futurePath, futureLog);
    await running.orbit.reread();
    await running.orbit.still();
    assert.ok(seenA.some(([c, n]) => c >= 1 && n));
    assert.ok(seenB.some(([c, n]) => c >= 1 && n));
    const countABefore = seenA.length, countBBefore = seenB.length;
    stopA();
    const futureLine2 = JSON.stringify({ v: 99, act: "futuredev001.2", n: 2, at: "2026-12-30T00:01:00.000Z", by: { person: "me" }, device: "futuredev", via: "window", op: "test", do: [] }) + "\n";
    const futureSum2 = (await hash(futureLine2)).slice(0, 20);
    const futureLog2 = futureLine2 + JSON.stringify({ seal: "", of: 1, sum: futureSum2 }) + "\n";
    const futurePath2 = "Orbit-Ob/log/futuredev/futuredev001-2-2." + (await hash(futureLog2)).slice(0, 20) + ".jsonl";
    await adapter.write(futurePath2, futureLog2);
    await running.orbit.reread();
    await running.orbit.still();
    assert.equal(seenA.length, countABefore);
    assert.ok(seenB.length > countBBefore);
  } finally {
    await session.close();
  }
});

test("start() serializes a restart behind an in-flight close even after the 5s close limit elapses", async t => {
  profile(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const adapter = obsidian(new Map(), new Set());
  const { app } = await plugin(t, adapter);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const { contract, implement } = await import("../../../src/kernel/index.ts");
  const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock });
  t.after(() => sync.dispose());
  let secondStarted = false;
  const secondContract = contract({ id: "secondrun", name: { en: "Second", zh: "第二" } });
  const secondMod = { of: secondContract, load: async () => ({ default: implement(secondContract, () => { secondStarted = true; return {}; }) }) };
  const opts = {
    version: "0.1.0-dev.24", language: () => "en" as const, sync, clock,
    device: { platform: "phone" as const, form: "phone" as const, system: "ios" as const, macKeys: true },
    restart: () => {},
  };
  const first = start(app, [], {}, () => {}, opts);
  const running1 = await first.ready;
  const closeEntered = Promise.withResolvers<void>();
  const releaseClose = Promise.withResolvers<void>();
  const realClose = running1.close;
  (running1 as { close: () => Promise<void> }).close = async () => {
    closeEntered.resolve();
    await releaseClose.promise;
    return realClose();
  };
  const closing1 = first.close();
  await closeEntered.promise;
  t.mock.timers.tick(5_500);
  await clock.advance(5_500);
  await closing1;

  let secondRunEntered = false;
  const origStat = adapter.stat.bind(adapter);
  adapter.stat = async path => {
    secondRunEntered = true;
    return origStat(path);
  };
  const second = start(app, [secondMod], {}, () => {}, opts);
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(secondRunEntered, false);
  assert.equal(secondStarted, false);
  releaseClose.resolve();
  const running2 = await second.ready;
  await running2.orbit.part("secondrun").start();
  assert.equal(secondRunEntered, true);
  assert.equal(secondStarted, true);
  await second.close();
});

test("OrbitPlugin restarts and person switches do not accumulate active.register language listeners", async t => {
  profile(t);
  const adapter = obsidian();
  const { orbit: instance } = await plugin(t, adapter);
  const pluginProto = Object.getPrototypeOf(Object.getPrototypeOf(instance)) as { register: (cb: () => void) => void };
  const origRegister = pluginProto.register;
  let registrationsAfterBoot = 0;
  let counting = false;
  pluginProto.register = function (cb: () => void) {
    if (counting) registrationsAfterBoot++;
    return origRegister.call(this, cb);
  };
  try {
    await instance.onload();
    await instance.ready;
    counting = true;
    await instance.changePerson({ kind: "signIn", name: "alice" });
    await instance.changePerson({ kind: "signIn", name: "bob" });
    assert.equal(registrationsAfterBoot, 0);
  } finally {
    pluginProto.register = origRegister;
    await instance.close();
  }
});

async function startWithLeave(t: TestContext, leave: () => Promise<void>) {
  profile(t);
  const adapter = obsidian();
  const { app } = await plugin(t, adapter);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock }), notices: string[] = [];
  t.after(() => sync.dispose());
  let restarts = 0, failed = 0, hung: boolean | undefined;
  const session = start(app, [], {}, words => notices.push(words.en), {
    version: "0.1.0-dev.24", language: () => "en", sync, clock,
    device: { platform: "phone", form: "phone", system: "ios", macKeys: true },
    restart: () => { restarts++; }, leave, leaveFailed: (wasHung?: boolean) => { failed++; hung = wasHung; },
  });
  const running = await session.ready;
  return { session, running, clock, notices, counts: () => ({ restarts, failed, hung }) };
}
test("a leaving that fails during a person change calls leaveFailed so Orbit can settle or start again", { tags: ["transfer.plugin-takeover"] }, async t => {
  const { session, running, counts } = await startWithLeave(t, async () => { throw new Error("leaving failed"); });
  try {
    await assert.rejects(running.changePerson({ kind: "signIn", name: "alice" }), /leaving failed/);
    assert.equal(counts().failed, 1, "leaveFailed was called: " + JSON.stringify(counts()));
    assert.equal(counts().hung, false);
  } finally {
    await session.close();
  }
});

test("a leaving that hangs after the window left settles the change and reports the limit", { tags: ["transfer.plugin-takeover"] }, async t => {
  const { session, running, clock, notices, counts } = await startWithLeave(t, async () => {});
  const realClose = Orbit.prototype.close;
  let hangs = true;
  Orbit.prototype.close = function (this: Orbit) {
    if (hangs) return new Promise(() => {});
    return realClose.call(this);
  };
  try {
    const changing = running.changePerson({ kind: "signIn", name: "alice" })
      .then(() => "settled", error => "rejected:" + String(error));
    await clock.advance(10_000);
    const outcome = await within(2_000, changing);
    assert.equal(outcome, "done", "person change settled after the leaving limit: " + JSON.stringify(counts()));
    assert.equal(counts().failed, 1, "leaveFailed was called: " + JSON.stringify(counts()));
    assert.equal(counts().hung, true);
    assert.equal(counts().restarts, 0);
    assert.deepEqual(notices, []);
  } finally {
    hangs = false;
    Orbit.prototype.close = realClose;
    const closing = session.close();
    await clock.advance(6_000);
    await closing;
  }
});

test("a hung close during a person change leaves one lasting notice whose Start again reloads Obsidian", { tags: ["transfer.plugin-takeover"] }, async t => {
  const realTimer = setTimeout;
  profile(t);
  const adapter = obsidian(), { orbit, messages } = await plugin(t, adapter);
  const realOpen = Orbit.open;
  let opens = 0;
  (Orbit as unknown as { open: typeof Orbit.open }).open = (...args) => { opens++; return realOpen(...args); };
  const realClose = Orbit.prototype.close;
  let hangs = true;
  Orbit.prototype.close = function (this: Orbit) {
    if (hangs) return new Promise(() => {});
    return realClose.call(this);
  };
  let reloads = 0;
  Object.defineProperty(window.location, "reload", { configurable: true, value: () => { reloads++; } });
  const logged = t.mock.method(console, "error", () => {});
  try {
    await orbit.onload();
    await orbit.ready;
    assert.ok(orbit.running);
    assert.equal(opens, 1);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const changing = orbit.changePerson({ kind: "signIn", name: "alice" }).then(() => "settled", error => "rejected:" + String(error));
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 99; i++) { t.mock.timers.tick(100); await new Promise(resolve => setImmediate(resolve)); }
    t.mock.timers.tick(200);
    t.mock.timers.reset();
    const outcome = await Promise.race([changing, new Promise<string>(resolve => realTimer(() => resolve("pending"), 2_000))]);
    assert.match(outcome, /rejected:.*leaving did not finish in time/, "the change settled after the limit");
    await new Promise(resolve => realTimer(resolve, 20));
    assert.equal(opens, 1, "no second Orbit was opened");
    assert.equal(orbit.running, undefined);
    const cards = [...document.querySelectorAll(".orbit-toast-card")];
    assert.equal(cards.length, 1, "exactly one notice: " + JSON.stringify({ msgs: messages.map(n => String(n.message)), logged: logged.mock.calls.map(c => c.arguments.map(String)) }));
    assert.ok(cards[0]!.hasAttribute("data-lasting"), "the notice is lasting");
    assert.match(cards[0]!.textContent ?? "", /Orbit did not start/);
    const button = [...cards[0]!.querySelectorAll(".orbit-toast-actions button")].find(one => /Start again/.test(one.textContent ?? ""));
    assert.ok(button, "Start again is offered: " + (cards[0]!.textContent ?? ""));
    button!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reloads, 1, "the button reloads Obsidian");
  } finally {
    hangs = false;
    Orbit.prototype.close = realClose;
    (Orbit as unknown as { open: typeof Orbit.open }).open = realOpen;
    await orbit.close();
  }
});

test("a restart while the earlier window still closes waits the same limit and fails with a plain reason, opening no second Orbit", { tags: ["transfer.plugin-takeover"] }, async t => {
  profile(t);
  const adapter = obsidian(), { app } = await plugin(t, adapter);
  const { start } = await import("../../../src/platform/host/start.ts");
  const { createObsidianSyncAdapter } = await import("../../../src/platform/obsidian-sync/adapter.ts");
  const { createFakeClock } = await import("../obsidian-sync/fake-app.ts");
  const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app, clock }), notices: string[] = [];
  t.after(() => sync.dispose());
  const options = {
    version: "0.1.0-dev.24", language: () => "en" as const, sync, clock,
    device: { platform: "phone" as const, form: "phone" as const, system: "ios" as const, macKeys: true },
    restart: () => {}, leave: async () => {}, leaveFailed: () => {},
  };
  const realOpen = Orbit.open;
  let opens = 0;
  (Orbit as unknown as { open: typeof Orbit.open }).open = (...args) => { opens++; return realOpen(...args); };
  const realClose = Orbit.prototype.close;
  let hangs = true;
  Orbit.prototype.close = function (this: Orbit) {
    if (hangs) return new Promise(() => {});
    return realClose.call(this);
  };
  try {
    const first = start(app, [], {}, words => notices.push(words.en), options);
    await first.ready;
    assert.equal(opens, 1);
    const closing = first.close();
    await clock.advance(5_000);
    await closing;
    const second = start(app, [], {}, words => notices.push(words.en), options);
    const outcome = second.ready.then(() => "ready", error => "rejected:" + String(error));
    await clock.advance(10_000);
    assert.match(await within(2_000, outcome), /done/);
    assert.match(await outcome, /rejected:Error: The earlier Orbit window did not finish closing/);
    assert.equal(opens, 1, "no second Orbit beside the half closed one");
    assert.deepEqual(notices, []);
  } finally {
    hangs = false;
    Orbit.prototype.close = realClose;
    (Orbit as unknown as { open: typeof Orbit.open }).open = realOpen;
  }
});
