// Two devices with a Sync stand-in: node test/e2e/sync-backup.app.check.ts [sync-and-backup|git|neither|sync|both] [folder for pictures]
import assert from "node:assert/strict";
import { readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { merge } from "../../src/shared/merge/index.ts";
import { appCheckArgs } from "../kit/app-parts.ts";
import { createFakeObsidianSyncApp, sha256Hex } from "../platform/obsidian-sync/fake-app.ts";
import type { OrbitAppSession } from "./app.ts";
import { call, git, twoDevices, waitFor, write } from "./git-devices.ts";
import { Hand, pastFirstPage } from "./hand.ts";

export const appParts = ["sync-and-backup", "git", "neither", "sync", "both"] as const;
type Mode = Exclude<(typeof appParts)[number], "sync-and-backup">;
const plan = "Plan.md", draft = "Draft.md", moved = "Route.md", gone = "Cancelled.md";
const original = "# Plan\n\nTake the train.\n\nTravel on Friday.\n";
const route = "# Route\n\nMeet outside the station.\n", edited = route + "\nBring a map.\n";
const seed = { [plan]: original, [draft]: route, [gone]: "No longer needed.\n" };
const read = (device: OrbitAppSession, path: string) => readFile(join(device.vault, path), "utf8");

async function connect(device: OrbitAppSession) {
  const { exceptionDetails } = await device.host.cdp!.send("Runtime.evaluate", {
    expression: `window.syncFixture = (${createFakeObsidianSyncApp})({ version: 1, allowTypes: ["unsupported"] }); void 0`,
  }) as { exceptionDetails?: unknown };
  assert.equal(exceptionDetails, undefined);
  await device.host.eval(async () => {
    const { app, syncFixture } = window as any, { plugins } = app;
    const previous = plugins.plugins.orbit;
    await previous.running.orbit.still();
    await plugins.disablePlugin("orbit");
    await previous.close();
    type Version = { path: string; uid: number; ts: number; text: string; relatedpath: string | null };
    const versions: Version[] = syncFixture.versions = [];
    syncFixture.instance.getHistory = async (path: string, last: number | null) => {
      const items = versions.filter(entry => entry.path === path && (last === null || entry.uid < last)).reverse();
      const move = items.find(entry => entry.relatedpath);
      if (move) items.push(...versions.filter(entry => entry.path === move.relatedpath && entry.uid < move.uid).reverse());
      return { items, more: false };
    };
    syncFixture.instance.getContentForVersion = async (uid: number) => {
      const entry = versions.find(version => version.uid === uid);
      return entry ? new TextEncoder().encode(entry.text) : null;
    };
    app.internalPlugins.plugins.sync = syncFixture.syncPluginWrapper;
    await plugins.enablePlugin("orbit");
    await plugins.plugins.orbit.ready;
  });
  await pastFirstPage(device);
  assert.deepEqual((await call(device, "sync.status")).by, ["obsidian-sync"]);
}

async function pause(device: OrbitAppSession, paused: boolean) {
  const phase = await device.host.eval((paused: boolean) => {
    const { app, syncFixture } = window as any;
    syncFixture.instance.pause = paused;
    syncFixture.emit("status-change");
    return app.plugins.plugins.orbit.services.obsidianSync.inspect().phase;
  }, paused);
  assert.equal(phase, paused ? "paused" : "settled");
}

// Deliver bytes through Obsidian, not Orbit operations. A rename links to the old uploads;
// Sync can still list a later edit at the old name after the move.
async function publish(devices: OrbitAppSession[], path: string, text: string | null, by: string, previous?: string) {
  const hash = text === null ? "" : sha256Hex(text);
  for (const device of devices) {
    await device.host.eval(async (path: string, text: string | null, hash: string, device: string, previous: string | null, sender: boolean) => {
      const { app, syncFixture: sync } = window as any, { vault } = app;
      const { uid, mtime } = sync.pushServerFile(path, text, { hash, device });
      if (text === null) delete sync.instance.localFiles[path];
      else {
        sync.putLocalFile(path, text, { hash });
        if (path.endsWith(".md")) sync.versions.push({ uid, path, ts: mtime, text, relatedpath: previous });
      }
      if (sender) { sync.emit("status-change"); return; }
      const file = vault.getFileByPath(path);
      if (text === null) {
        if (file) await vault.delete(file);
      } else if (!file) {
        const parent = path.slice(0, path.lastIndexOf("/"));
        if (path.includes("/") && !vault.getFolderByPath(parent)) await vault.createFolder(parent);
        await vault.create(path, text);
      } else if (await vault.read(file) !== text) await vault.modify(file, text);
      sync.emit("status-change");
    }, path, text, hash, by, previous ?? null, device.name === by);
  }
}

async function records(devices: OrbitAppSession[], from: OrbitAppSession) {
  await from.host.eval(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
  const log = "Orbit-Ob/log";
  for (const file of await readdir(join(from.vault, log), { recursive: true })) {
    if (!file.endsWith(".jsonl")) continue;
    const path = log + "/" + file.replaceAll("\\", "/");
    await publish(devices, path, await read(from, path), from.name);
  }
}

async function approve(device: OrbitAppSession) {
  await call(device, "config.update", { set: { "git.backup": true }, for: "device" });
  const { backup } = await call(device, "git.review");
  assert.ok(backup, device.name + " can review a backup");
  assert.equal((await call(device, "git.confirm-backup", { version: backup.version }, true)).accepted, true);
}

async function checkout(device: OrbitAppSession) {
  return {
    branch: await git(device.vault, "symbolic-ref", "HEAD"),
    head: await git(device.vault, "rev-parse", "HEAD"),
    index: sha256Hex(await readFile(join(device.vault, ".git/index"))),
    unstaged: await read(device, "Personal.txt"),
  };
}

async function backUp(device: OrbitAppSession, server: string) {
  const status = await call(device, "git.backup-now");
  assert.match(status.branch ?? "", /^orbit\/device\//, JSON.stringify(status));
  assert.equal(status.separate, true);
  const branch = status.branch as string;
  assert.equal(await git(server, "rev-parse", branch + ":" + plan), await git(device.vault, "hash-object", plan));
  assert.equal(await git(server, "show", branch + ":" + gone), seed[gone].trim());
  return branch;
}

async function history(device: OrbitAppSession, branch: string, ownText: string, merged: string) {
  const { versions } = await call(device, "history.list-versions", { path: plan, from: ["git", "obsidian-sync"] });
  const ids: string[] = versions.map((entry: { id: string }) => entry.id);
  assert.equal(new Set(ids).size, ids.length, JSON.stringify(ids));
  const texts = new Set<string>();
  for (const id of ids.filter(id => id.startsWith("git:"))) {
    texts.add((await call(device, "history.get-version", { path: plan, version: id })).text);
  }
  for (const words of [original, ownText, merged]) assert.ok(texts.has(words), branch + " missing " + words);
}

async function movedNote(device: OrbitAppSession, file: string) {
  const versions = async (path: string) => (await call(device, "history.list-versions", { path, from: ["obsidian-sync"] })).versions
    .map(({ id, path }: { id: string; path: string }) => ({ id, path }));
  const before = await versions(moved), old = await versions(draft);
  assert.deepEqual(before, old.slice(1));
  assert.deepEqual(old.map((item: { path: string }) => item.path), [draft, draft, draft]);
  assert.equal(new Set(old.map((item: { id: string }) => item.id)).size, 3);
  for (const version of before) assert.equal((await call(device, "history.get-version", { path: moved, version: version.id })).text, route);
  assert.equal((await call(device, "history.get-version", { path: draft, version: old[0].id })).text, edited);
  const { entries } = await call(device, "sync.list-conflicts");
  assert.equal(entries.length, 1, JSON.stringify(entries));
  const { conflict, path, kind, state } = entries[0];
  assert.deepEqual([path, kind, state], [moved, "text", "open"]);
  const { issue, current } = await call(device, "sync.read-conflict", { conflict });
  assert.deepEqual([issue.file, issue.base, current], [file, null, route]);
  const copies = [issue.first, issue.second].map(side => [side.copy.path, side.words]).sort();
  assert.deepEqual(copies, [route, edited].map(text => ["Route (conflict " + sha256Hex(text).slice(0, 12) + ").md", text]).sort());
  const names = (await readdir(device.vault)).filter(name => name.endsWith(".md")).sort();
  const files = Object.fromEntries(await Promise.all(names.map(async name => [name, await read(device, name)])));
  assert.deepEqual(files, { [plan]: files[plan], [draft]: edited, [moved]: route, ...Object.fromEntries(copies) });
  return { conflict, result: { path, kind, state, copies, files } };
}

async function syncPage(device: OrbitAppSession, part: Mode, branch?: string) {
  const native = part === "sync" || part === "both", backup = part === "both", carries = part === "git";
  const by = native ? ["obsidian-sync"] : carries ? ["git"] : [];
  assert.deepEqual((await call(device, "sync.status")).by, by);
  await call(device, "sync.open");
  const hand = new Hand((method, params) => device.host.cdp!.send(method, params));
  const line = native ? "This device uses Obsidian Sync." : carries ? "This device syncs through Git." : "Changes stay on this device.";
  await hand.until(device.name + " reports its transport", (line, branch) => {
    const page = document.querySelector<HTMLElement>(".orbit-page")?.innerText;
    return page?.includes(line) && (!branch || page.includes("Last backup to " + branch + ":"));
  }, line, branch);
  const page = await hand.run(() => document.querySelector<HTMLElement>(".orbit-page")!.innerText);
  assert.equal(page.includes("Review 1 conflict"), native || carries);
  assert.equal(page.includes("Sync now"), carries);
  assert.equal(page.includes("Back up now"), backup);
}

async function scenario(part: Mode, ann: OrbitAppSession, ben: OrbitAppSession, tmp: string, server: string) {
  const native = part === "sync" || part === "both", backup = part === "both", carries = part === "git";
  const devices = [ann, ben], until = waitFor(devices);
  const sync = (device: OrbitAppSession) => until(device.name + " completes a Git round", async () =>
    (await call(device, "sync.now")).phase === "settled");
  if (native) {
    await Promise.all(devices.map(connect));
    for (const [name, text] of Object.entries(seed)) await publish(devices, name, text, "seed");
    await publish(devices, draft, route, ann.name);
  }
  if (carries) {
    for (const device of devices) {
      const { setup } = await call(device, "guard.status");
      if (setup) await call(device, setup.operation, setup.input);
      await call(device, "config.update", { set: { "sync.git": true }, for: "device" });
      await sync(device);
    }
  }
  const saved = new Map<OrbitAppSession, { branch: string; user: Awaited<ReturnType<typeof checkout>> }>();
  if (backup) {
    for (const device of devices) {
      const personal = join(device.vault, "Personal.txt");
      await writeFile(personal, "For the index.\n");
      await git(device.vault, "add", "Personal.txt");
      await writeFile(personal, "Not staged on " + device.name + ".\n");
      const user = await checkout(device);
      await approve(device);
      saved.set(device, { branch: await backUp(device, server), user });
    }
    assert.notEqual(saved.get(ann)!.branch, saved.get(ben)!.branch);
  }
  const { file } = await call(ann, "document.ensure-key", { path: draft });
  const { thread } = await call(ann, "comment.create", { on: { item: file }, text: "Meet here?" });
  if (native) await records(devices, ann);
  if (carries) { await sync(ann); await sync(ben); }
  if (native || carries) await until("the comment reaches Ben", async () =>
    (await call(ben, "comment.list")).threads.some((row: { thread: string }) => row.thread === thread));

  const road = join(tmp, "Ben.git");
  if (native) await pause(ben, true);
  if (backup || carries) await rm(road);
  const a = original.replace("train", "bus"), b = original.replace("Friday", "Monday");
  const both = "# Plan\n\nTake the bus.\n\nTravel on Monday.\n";
  await Promise.all([write(ann, plan, a), write(ben, plan, b)]);
  await Promise.all([ann.host.eval(async (from: string, to: string) => {
    const { vault } = (window as any).app;
    await vault.rename(vault.getFileByPath(from), to);
  }, draft, moved), write(ben, draft, edited)]);
  await write(ann, gone, null);
  await until("the key follows the move", async () => (await call(ann, "document.get-key", { file })).path === moved);
  if (carries) {
    assert.equal((await call(ben, "sync.now")).phase, "offline");
    await sync(ann);
  }
  if (backup) await backUp(ann, server);
  assert.equal(await read(ben, gone), seed[gone]);
  assert.equal(await read(ben, plan), b);
  if (backup || carries) await symlink(server, road, "junction");
  if (backup) await backUp(ben, server);
  assert.equal(await read(ann, plan), a);
  if (native) {
    await pause(ben, false);
    const merged = merge("note", { base: original, ours: await read(ann, plan), theirs: await read(ben, plan) });
    assert.deepEqual(merged.clashes, []);
    await publish(devices, plan, merged.text, "Sync");
    await publish(devices, moved, await read(ann, moved), ann.name, draft);
    await publish(devices, draft, await read(ben, draft), ben.name);
    await publish(devices, gone, null, ann.name);
    await records(devices, ann);
    for (const device of devices) await until(device.name + " sees the moved note conflict", async () =>
      (await call(device, "sync.list-conflicts")).entries.length > 0);
  }
  if (carries) {
    await sync(ben);
    await sync(ann);
    await sync(ben);
    const conflicts = await Promise.all(devices.map(async device => {
      const { entries } = await call(device, "sync.list-conflicts");
      assert.deepEqual(entries.map(({ path, kind, state }: Record<string, string>) => [path, kind, state]),
        [[draft, "deleted", "open"]]);
      const { conflict } = entries[0];
      const { issue, current } = await call(device, "sync.read-conflict", { conflict });
      assert.deepEqual([issue.base, issue.first.words, issue.second.words, current], [route, edited, null, edited]);
      assert.equal(await read(device, draft), edited);
      return conflict;
    }));
    assert.equal(conflicts[0], conflicts[1], "both devices offer the same edit-versus-deletion decision");
  }
  for (const device of devices) {
    const separate = part === "neither", alone = separate && device === ben;
    const expectedPath = alone ? draft : moved;
    const expectedWords = alone ? edited : route;
    await until(device.name + " keeps the right route", async () => device.host.eval(async (name: string, words: string) => {
      const { vault } = (window as any).app, file = vault.getFileByPath(name);
      return !!file && await vault.read(file) === words;
    }, expectedPath, expectedWords));
    assert.equal(await read(device, plan), separate ? device === ann ? a : b : both);
    if (alone) assert.equal(await read(device, gone), seed[gone]);
    else await assert.rejects(read(device, gone), { code: "ENOENT" });
    const comments = (await call(device, "comment.list")).threads;
    assert.deepEqual(comments.map((row: { thread: string; comments: number }) => [row.thread, row.comments]), alone ? [] : [[thread, 1]]);
    if (!alone) {
      assert.equal(comments[0].on, file);
      assert.equal((await call(device, "document.get-key", { file })).path, moved);
    }
    const before = saved.get(device);
    if (before) {
      assert.equal(await backUp(device, server), before.branch);
      assert.equal(await read(device, plan), both);
      assert.equal(await read(device, moved), route);
      await assert.rejects(read(device, gone), { code: "ENOENT" });
      assert.equal(await git(server, "show", before.branch + ":" + moved), route.trim());
      assert.equal(await git(server, "show", before.branch + ":" + draft), edited.trim());
      assert.deepEqual(await checkout(device), before.user);
      await history(device, before.branch, device === ann ? a : b, both);
    }
    await syncPage(device, part, before?.branch);
    assert.deepEqual(device.host.consoleErrors.filter((line: string) => /orbit/i.test(line)), []);
  }
  if (backup) {
    assert.deepEqual((await git(server, "for-each-ref", "--format=%(refname:short)", "refs/heads")).split("\n"),
      ["main", ...Array.from(saved.values(), item => item.branch)].sort());
    assert.equal(await git(server, "rev-parse", "main"), saved.get(ann)!.user.head);
  }
  console.log(part + ": offline paragraph edits, move and edit, deletion, comment and per-device Sync page passed.");
  if (!native) return;
  const left = await movedNote(ann, file), right = await movedNote(ben, file);
  assert.deepEqual(left, right);
  return left.result;
}

const run = (mode: Mode) => twoDevices(seed, mode === "both" || mode === "git", (...args) => scenario(mode, ...args));
const { part } = appCheckArgs(appParts);
if (part === "sync-and-backup") {
  const withoutGit = await run("sync");
  assert.deepEqual(await run("both"), withoutGit, "backup must not replay edits or add conflict copies");
} else await run(part);
