import assert from "node:assert/strict";
import { readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { OrbitAppSession } from "./app.ts";
import { call, git, twoDevices, write } from "./git-devices.ts";

const began = Date.now();
const said = (words: string) => console.log(`${((Date.now() - began) / 1000).toFixed(1)} s  ${words}`);

const apps: OrbitAppSession[] = [];

async function reads(server: string, app: OrbitAppSession, thread: string, comment: string, words: string): Promise<void> {
  const file = (await git(server, "grep", "-l", "-F", words, "main", "--", "Orbit-Ob/log")).slice(5);
  assert.ok(file.startsWith("Orbit-Ob/log/"));
  await until(app.name + " confirms the received record", async () => (await call(app, "sync.status", { file })).file.at === "elsewhere");
  said(app.name + " has the same record as the server");
  await app.host.cdp!.send("Page.bringToFront");
  const author = await until(app.name + " reads " + words, async () => {
    if (!(await call(app, "comment.open", { thread, comment }).catch(() => null))) return false;
    return app.host.eval((id: string, words: string) => {
      const entry = document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"]`);
      const who = entry?.querySelector<HTMLElement>(".orbit-thread-who")?.innerText.trim();
      return entry?.innerText.includes(words) && who ? { kind: entry.dataset.author, who } : false;
    }, comment, words);
  });
  assert.equal(author.kind, "me", app.name + " recognises its other device in the solo vault");
  assert.doesNotMatch(author.who, /[a-f0-9]{32}/i);
  await picture(app);
}

async function picture(app: OrbitAppSession, name = app.name) {
  if (!process.env.ORBIT_E2E_SHOTS) return;
  const image = await app.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  await writeFile(join(process.env.ORBIT_E2E_SHOTS, name + ".png"), image.data, "base64");
}

async function sync(app: OrbitAppSession) {
  return until(app.name + " completes a round", async () => (await call(app, "sync.now", {})).phase === "settled");
}

async function read(app: OrbitAppSession, name: string, expected: string) {
  return until(app.name + " sees " + name + ": " + expected, async () => app.host.eval(async (path: string, text: string) => {
    const { vault } = (window as any).app, file = vault.getFileByPath(path);
    return !!file && await vault.read(file) === text;
  }, name, expected));
}

async function notes(ann: OrbitAppSession, ben: OrbitAppSession, tmp: string, server: string) {
  const path = "Page.md";
  await sync(ben);
  await read(ben, path, "from Ann\n");
  await ben.host.eval(async (path: string) => {
    const { vault, workspace } = (window as any).app;
    await workspace.getLeaf("tab").openFile(vault.getFileByPath(path), { active: true, state: { mode: "source" } });
  }, path);
  await Promise.all([write(ann, path, "Ann changed the open page.\n"), write(ben, "Other.md", "Ben writes here.\n")]);
  await sync(ann);
  await sync(ben);
  await sync(ann);
  await read(ann, "Other.md", "Ben writes here.\n");
  await read(ben, path, "Ann changed the open page.\n");
  await until("the open editor has Ann’s new words", () => ben.host.eval((path: string) => {
    const leaves = (window as any).app.workspace.getLeavesOfType("markdown");
    return leaves.some((leaf: any) => leaf.view.file?.path === path && leaf.view.editor?.getValue() === "Ann changed the open page.\n");
  }, path));
  const kept = await ben.host.eval(async (path: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const inspect = async (name: string, input = {}) => (await orbit.me.call(orbit.named("guard." + name), input, { press: orbit.press() })).out;
    const copies = (await inspect("list-versions")).versions.filter((v: any) => v.path === path && v.reason === "carrier");
    return { count: copies.length, text: copies.length ? (await inspect("show-version", { id: copies[0].id })).text : null };
  }, path);
  assert.deepEqual(kept, { count: 1, text: "from Ann\n" });
  said("different notes crossed; the open editor changed and the guard has the exact previous words");
  await picture(ben, "open");
  const cursor = await ben.host.eval(async (path: string) => {
    const { workspace } = (window as any).app;
    const { view } = workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === path);
    const { editor } = view;
    editor.setCursor({ line: 0, ch: 0 });
    editor.replaceSelection("Ben typed. ");
    await view.save();
    view.containerEl.dataset.beforeRename = "same";
    return editor.getCursor();
  }, path);
  await sync(ben);
  await sync(ann);
  const typed = "Ben typed. Ann changed the open page.\n", moved = "Renamed.md";
  await read(ann, path, typed);
  await ann.host.eval(async (from: string, to: string) => {
    const { vault } = (window as any).app;
    await vault.rename(vault.getFileByPath(from), to);
  }, path, moved);
  await sync(ann);
  await sync(ben);
  await read(ben, moved, typed);
  const following = await ben.host.eval((to: string) => {
    const { workspace } = (window as any).app;
    const view = workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === to)?.view;
    if (!view) return null;
    const before = view.editor.getCursor();
    view.editor.undo();
    return { same: view.containerEl.dataset.beforeRename, before, after: view.editor.getValue() };
  }, moved);
  assert.deepEqual(following, { same: "same", before: cursor, after: "Ann changed the open page.\n" });
  said("the renamed tab kept its cursor and undo");
  await picture(ben, "renamed");
  await Promise.all([write(ann, "Both.md", "Together.\n"), write(ann, "Stay.md", "Before deletion.\n")]);
  await sync(ann);
  await sync(ben);
  await read(ben, "Both.md", "Together.\n");
  await read(ben, "Stay.md", "Before deletion.\n");
  await rm(join(tmp, "Ben.git"));
  await Promise.all([write(ben, "Both.md", "Ben’s version.\n"), write(ben, "Stay.md", "Ben kept writing.\n"), write(ben, "Offline.md", "Ben offline.\n")]);
  assert.equal((await call(ben, "sync.now", {})).phase, "offline");
  await Promise.all([write(ann, "Both.md", "Ann’s version.\n"), write(ann, "Stay.md", null)]);
  await sync(ann);
  await symlink(server, join(tmp, "Ben.git"), "junction");
  await sync(ben);
  await sync(ann);
  await read(ann, "Offline.md", "Ben offline.\n");
  await read(ann, "Stay.md", "Ben kept writing.\n");
  await read(ben, "Stay.md", "Ben kept writing.\n");
  await read(ann, "Both.md", "Ann’s version.\n");
  await read(ben, "Both.md", "Ann’s version.\n");
  assert.equal(await git(server, "show", "main:Both.md"), "Ann’s version.");
  const waiting = await call(ben, "sync.list-conflicts", {});
  assert.deepEqual(waiting.entries.map((entry: any) => [entry.path, entry.kind, entry.state]).sort(),
    [["Both.md", "text", "open"], ["Stay.md", "deleted", "open"]]);
  assert.equal((await call(ben, "sync.status", { file: "Both.md" })).file.at, "elsewhere");
  const both = waiting.entries.find((entry: any) => entry.path === "Both.md");
  const seen = await call(ben, "sync.read-conflict", { conflict: both.conflict });
  assert.deepEqual([seen.issue.first.words, seen.issue.second.words], ["Ann’s version.\n", "Ben’s version.\n"]);
  assert.ok(seen.allowed.includes("second"));
  assert.equal((await call(ben, "sync.resolve-conflict", { conflict: both.conflict, review: seen.review, take: "second" })).state, "chosen");
  await read(ben, "Both.md", "Ben’s version.\n");
  await sync(ben);
  await sync(ann);
  await read(ann, "Both.md", "Ben’s version.\n");
  assert.equal(await git(server, "show", "main:Both.md"), "Ben’s version.");
  said("after reconnecting, both versions survived in the conflict, the edit won over deletion and the other note arrived");
}

async function until<T>(what: string, look: () => Promise<T | false | undefined>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error("never: " + what + "; " + JSON.stringify(await Promise.all(apps.map(app => call(app, "sync.status", {})))));
}

await twoDevices({ "Plan.md": "# Plan\n\nWe go on Friday.\n" }, true, async (ann, ben, tmp, server) => {
  apps.push(ann, ben);
  said("two isolated Obsidians stand");
  assert.equal((await call(ann, "sync.status", {})).phase, "not-set-up");
  for (const app of [ann, ben]) {
    const guard = await call(app, "guard.status", {});
    if (guard.setup) await call(app, guard.setup.operation, guard.setup.input);
    assert.equal((await call(app, "guard.status", {})).setup, null);
  }
  await Promise.all([ann, ben].map(app => call(app, "config.update", { set: { "sync.git": true }, for: "device" })));
  for (const app of [ann, ben]) said("switched on: " + JSON.stringify(await until("settled", async () => {
    const now = await call(app, "sync.now", {});
    return now.phase === "settled" && now;
  })));
  const { file: item } = await call(ann, "document.ensure-key", { path: "Plan.md" });
  const { thread, comment } = await call(ann, "comment.create", { on: { item }, text: "Friday or Saturday?" });
  const place = await until("the act has arrived", async () => {
    const log = await readdir(join(ann.vault, "Orbit-Ob/log"), { recursive: true });
    const states = await Promise.all(log.filter(name => name.endsWith(".jsonl")).map(name => call(ann, "sync.status", { file: "Orbit-Ob/log/" + name.replaceAll("\\", "/") })));
    return states.length && states.every(({ file }) => file?.at === "elsewhere") && states.length;
  });
  said(place + " record files are elsewhere, without a command");
  await call(ben, "sync.now", {});
  await reads(server, ben, thread, comment, "Friday or Saturday?");
  said("Ben reads what Ann wrote");
  const reply = await call(ben, "comment.reply", { thread, text: "Saturday it is." });
  await until("the answer has left", async () => (await call(ben, "sync.now", {})).phase === "settled");
  await call(ann, "sync.now", {});
  await reads(server, ann, thread, reply.comment, "Saturday it is.");
  said("Ann reads the answer");
  await writeFile(join(ann.vault, "Page.md"), "from Ann\n");
  await until("the page is elsewhere", async () => (await call(ann, "sync.status", { file: "Page.md" }).catch(() => null))?.file?.at === "elsewhere");
  await notes(ann, ben, tmp, server);
  assert.equal((await git(server, "ls-tree", "-r", "--name-only", "main")).split("\n").some(name => name.startsWith(".obsidian") || name.includes("private")), false);
  for (const app of [ann, ben]) assert.deepEqual(app.host.consoleErrors.filter((one: string) => /orbit/i.test(one)), []);
  said("done");
});
