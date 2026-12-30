import assert from "node:assert/strict";
import { test } from "node:test";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Orbit, updateSettings } from "../../../src/kernel/index.ts";
import { createQuestion, instructions } from "../../../src/contracts/alphaino.ts";
import { createView } from "../../../src/contracts/board.ts";
import { createComment } from "../../../src/contracts/comment.ts";
import { createDecision, keepDecisionDraft } from "../../../src/contracts/decision.ts";
import { pathPrivacy } from "../../../src/contracts/guard.ts";
import { createEntry } from "../../../src/contracts/memory.ts";
import { updateDays } from "../../../src/contracts/metrics.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { setSubscription, subscriptionKey, subscriptions } from "../../../src/contracts/subscriptions.ts";
import { createTask, defaultDue, type TaskKey } from "../../../src/contracts/task.ts";
import { enterSends } from "../../../src/contracts/alphaino.ts";
import { modules } from "../../../src/modules/index.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { foundTeamInGit } from "../../../src/platform/desktop/git/found-team.ts";
import { openGit } from "../../../src/platform/desktop/git/index.ts";
function nodeClock() {
  return {
    now: () => Date.now(),
    wait: (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
      if (signal?.aborted) return resolve();
      const id = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => { clearTimeout(id); resolve(); }, { once: true });
    }),
    frame: (signal?: AbortSignal) => new Promise<void>(resolve => {
      if (signal?.aborted) return resolve();
      setImmediate(resolve);
    }),
    idle: () => new Promise<void>(resolve => setImmediate(resolve)),
    woke: () => {},
  };
}
import { device as createDevice, hash, random } from "../../../src/platform/host/device.ts";
import { deviceServices, kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { offline } from "../../../src/platform/host/storage.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { isPrivateVaultPath } from "../../../src/shared/orbit-root.ts";
import { lab } from "../../platform/desktop/git/lab.ts";

/**
 * Q08 lasting proof:
 * 1) Every collection across all 63 modules is accounted for as either device-only, solo-private, team-only, or approved solo-shared.
 * 2) In a real solo vault lived in across those collections, founding a team and cloning as a second person publishes ONLY the approved solo-shared collections and zero private files or records.
 */

const APPROVED_SOLO_SHARED_COLLECTIONS = new Set([
  "access.places",
  "activity.task-changes",
  "anchor.passages",
  "board.views",
  "calendar.read-reminders",
  "cite.references",
  "comment.comments",
  "comment.threads",
  "compose.moves",
  "config.settings",
  "decision.decisions",
  "delivery.letters",
  "document.files",
  "flow.actions",
  "flow.bindings",
  "flow.exceptions",
  "flow.notices",
  "flow.rules",
  "flow.templates",
  "forge.publications",
  "git.receipts",
  "graph.places",
  "identity.devices",
  "inbox.marks",
  "layout.startup",
  "lifecycle.kept",
  "lifecycle.moves",
  "lifecycle.outcomes",
  "mention.links",
  "metrics.days",
  "project.projects",
  "property.handovers",
  "review.reviews",
  "review.texts",
  "split.panes",
  "split.places",
  "split.vault-rules",
  "sync.conflicts",
  "task.tasks",
  "transfer.devices",
]);

const SOLO_PRIVATE_LOG_COLLECTIONS = new Set([
  "alphaino.chats",
  "alphaino.readings",
  "alphaino.turns",
  "decision.proposals",
  "layout.tab-handoff",
  "memory.entries",
  "memory.forgotten",
  "notify.subscriptions",
  "search.saved",
  "sync.editing",
]);

const TEAM_ONLY_SHARED_COLLECTIONS = new Set([
  "access.incoming-approvals",
  "access.push-attestations",
  "access.requests",
  "config.obsidian-shared",
  "guard.approved-builds",
  "guard.maintainers",
  "guard.protected",
  "guard.signers",
  "identity.folders",
  "identity.groups",
  "identity.people",
  "layout.team-template",
  "message.acknowledgements",
  "message.co-senders",
  "message.messages",
  "message.reply-waits",
  "metrics.pages",
]);

function memoryLocal(): Local {
  const data = new Map<string, unknown>();
  return {
    async read(keys) { return new Map(keys.filter(k => data.has(k)).map(k => [k, data.get(k)])); },
    async keys(prefix) { return [...data.keys()].filter(k => k.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const k of remove) data.delete(k);
      for (const [k, v] of put) data.set(k, v);
    },
  };
}

async function listFilesRecursive(dir: string, rel = ""): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name === ".git") continue;
    const nextRel = rel ? rel + "/" + entry.name : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listFilesRecursive(full, nextRel));
    else if (entry.isFile()) out.push(nextRel);
  }
  return out.sort();
}

test("Q08 catalog audit: every non-device collection across all 63 modules is explicitly classified", { tags: ["guard.found-team"] }, () => {
  const nonDevice = new Set<string>();
  for (const mod of modules) {
    for (const col of mod.of.collections ?? []) {
      if (col.place === "device") continue;
      nonDevice.add(col.id);
      if (col.neverShared) assert.ok(SOLO_PRIVATE_LOG_COLLECTIONS.has(col.id), `Never-shared collection missing from the private inventory: ${col.id}`);
    }
  }
  const known = new Set([
    ...APPROVED_SOLO_SHARED_COLLECTIONS,
    ...SOLO_PRIVATE_LOG_COLLECTIONS,
    ...TEAM_ONLY_SHARED_COLLECTIONS,
  ]);
  const unexpected = [...nonDevice].filter(id => !known.has(id)).sort();
  assert.deepEqual(unexpected, [], "New non-device collection added without Q08 solo->team visibility classification: " + unexpected.join(", "));
  for (const priv of SOLO_PRIVATE_LOG_COLLECTIONS) {
    assert.equal(APPROVED_SOLO_SHARED_COLLECTIONS.has(priv), false, "Private collection must never be in approved shared list: " + priv);
  }
});

test("Q08 end-to-end: founding a lived-in solo vault and cloning as a second person publishes only approved collections and zero private data", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, at } = await lab(t);
  const bare = join(home, "team.git");
  await at(home, "init", "-q", "--bare", "-b", "main", bare);
  await git("remote", "add", "origin", bare);

  await write("Notes/plan.md", "# Shared plan\nWritten alone before founding.\n");
  await write("Private/Diary.md", "Personal diary that must never reach a teammate.");
  await write("私有/秘密.md", "绝不能同步的中文私密笔记。");

  const local = memoryLocal();
  const storage = computer(root, () => {}, { signal: t.signal });
  const dev = await createDevice(local, async () => {});
  const disk = { ...storage, watch: () => () => {} };
  const host: Host = {
    person: { id: "me", name: "Me" },
    disk,
    carrier: offline(disk, () => "folder").carrier,
    local,
    device: dev,
    clock: nodeClock(),
    privacy: { git: async () => "excluded" },
    lacks: null,
    form: "computer",
    hash,
    random,
  };

  const open = (workspace: { kind: "solo" | "team"; name: string }) => Orbit.open(kernel(host), modules, {
    workspace,
    person: "me",
    language: () => "zh",
    environment: { device: "computer" },
    services: [...deviceServices(dev, { name: "Mac", form: "computer", called: "Alice" })],
  });
  const orbit = await open({ kind: "solo", name: "SoloVault" });
  let item: TaskKey;
  try {
    await orbit.settled;
    for (const id of ["identity", "guard", "task", "comment", "decision", "project", "board", "metrics", "alphaino", "memory"]) {
      await orbit.part(id).start();
    }
    await orbit.still();

    // Write expected shared solo records
    const { out: createdTask } = await orbit.me.call(createTask, { title: "Prepare release notes" });
    item = createdTask.tasks[0]!;
    assert.equal(orbit.me.may(setSubscription, { item, mode: "mute" }).yes, false);
    await orbit.me.call(createProject, { name: "Orbit Launch" });
    await orbit.me.call(createDecision, {
      question: "Which layout first?",
      options: [{ words: "List" }, { words: "Board" }],
    });
    await orbit.me.call(createComment, { on: { item }, text: "Review before launch" });
    await orbit.me.call(createView, {
      name: "My saved board",
      view: { layout: "list", filters: { status: ["todo"] }, group: "status" },
    });
    await orbit.me.call(updateDays, {
      days: [{ day: "2026-12-29", from: "counted", notes: { n1: { own: 420, ownCut: 10, is: "new" } }, changes: 2 }],
    });
    await orbit.me.call(updateSettings, { for: "person", set: { [defaultDue.id]: 3 } });

    // Write private / device-only records that MUST stay off the team clone
    await orbit.me.call(createQuestion, { words: "Private question to AlphainO" });
    await orbit.me.call(createEntry, {
      text: "Private personal memory",
      about: ["self"],
      sources: [{ at: "note:Private/Diary.md", title: "Diary", words: "secret" }],
    });
    await orbit.me.call(updateSettings, { for: "person", set: { [instructions.id]: "My private system prompt" } });
    await orbit.me.call(updateSettings, { for: "device", set: { [enterSends.id]: true } });
    await orbit.me.call(keepDecisionDraft, { question: "Private decision draft", options: ["A", "B"] }, { press: orbit.press() });
    await orbit.still();
  } finally {
    await orbit.close();
  }

  // Confirm private records genuinely exist locally under Orbit-Ob/private/log/ before founding, and collect every act ID + line
  const localPrivateLogs = await listFilesRecursive(join(root, "Orbit-Ob/private/log"));
  assert.ok(localPrivateLogs.length > 0, "Expected private solo records in Orbit-Ob/private/log before founding");
  const privateActIds = new Set<string>();
  const privateLines: string[] = [];
  for (const rel of localPrivateLogs) {
    const raw = await readFile(join(root, "Orbit-Ob/private/log", rel), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      privateLines.push(trimmed);
      try {
        const parsed = JSON.parse(trimmed) as { act?: string };
        if (typeof parsed.act === "string") privateActIds.add(parsed.act);
      } catch {}
    }
  }
  assert.ok(privateActIds.size > 0, "Expected concrete private acts in Orbit-Ob/private/log");

  // Found team workspace (repairs .git/info/exclude for Orbit-Ob/private/ and writes Orbit-Ob/team.json)
  const why = await foundTeamInGit(
    { root, configDir: ".obsidian", syncOn: () => false },
    { name: "FoundTeam", called: "Alice", folder: "" },
    t.signal,
  );
  assert.equal(why, null);

  const team = await open({ kind: "team", name: "FoundTeam" });
  const choice = subscriptionKey(team.me.me, item);
  try {
    await team.settled;
    const { act } = await team.me.call(setSubscription, { item, mode: "mute" }, { press: team.press() });
    await team.still();
    const saved = team.me.get(subscriptions, choice);
    assert.equal(saved?.choice?.mode, "mute");
    assert.equal(saved?.$.private, true);
    assert.ok(act);
    privateActIds.add(act);
  } finally {
    await team.close();
  }

  // Stage & push every file permitted by Git exclude rules and Orbit's pathPrivacy (simulating first Git sync)
  const repo = await openGit(root, t.signal);
  t.after(() => repo.dispose());
  const allLocal = await listFilesRecursive(root);
  const ignoredSet = new Set(await repo.ignored(allLocal, { signal: t.signal }));
  const shareable = allLocal.filter(file => {
    const ignored = ignoredSet.has(file);
    return !ignored && !isPrivateVaultPath(file) && pathPrivacy(file, { folder: "", ignored: false }) === "shared";
  });
  assert.ok(shareable.includes("Orbit-Ob/team.json"));
  assert.ok(shareable.includes("Notes/plan.md"));
  assert.equal(shareable.some(p => p.startsWith("Orbit-Ob/private/") || p.startsWith("Private/") || p.startsWith("私有/")), false);

  await git("add", "--", ...shareable);
  await git("commit", "-qm", "first team sync");
  await git("push", "-q", "origin", "main");

  // Clone as a second person into a brand new directory
  const secondVault = join(home, "teammate-clone");
  await at(home, "clone", "-q", bare, secondVault);

  const clonedFiles = await listFilesRecursive(secondVault);
  assert.ok(clonedFiles.includes("Orbit-Ob/team.json"));
  assert.ok(clonedFiles.includes("Notes/plan.md"));
  assert.equal(clonedFiles.some(p => p.startsWith("Private/") || p.startsWith("私有/") || p.startsWith("Orbit-Ob/private/")), false);
  await assert.rejects(lstat(join(secondVault, "Orbit-Ob/private")), { code: "ENOENT" });
  await assert.rejects(lstat(join(secondVault, "Private")), { code: "ENOENT" });

  // Audit EVERY record in every cloned Orbit-Ob/log/ file
  const clonedLogs = clonedFiles.filter(p => p.startsWith("Orbit-Ob/log/") && p.endsWith(".jsonl"));
  assert.ok(clonedLogs.length > 0, "Expected shared solo logs in cloned Orbit-Ob/log/");

  const seenCollections = new Set<string>();
  const seenSettingsKeys = new Set<string>();
  let allClonedLogText = "";
  for (const rel of clonedLogs) {
    const text = await readFile(join(secondVault, rel), "utf8");
    allClonedLogText += text;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as { do?: Array<{ in: string; set?: Record<string, unknown> }> };
      if (!Array.isArray(entry.do)) continue;
      for (const change of entry.do) {
        seenCollections.add(change.in);
        if (change.in === "config.settings" && change.set) {
          for (const key of Object.keys(change.set)) {
            if (key.startsWith("values/")) seenSettingsKeys.add(key.slice("values/".length));
          }
        }
      }
    }
  }

  // Every expected shared solo collection is readable by the second person
  for (const expected of [
    "task.tasks",
    "project.projects",
    "decision.decisions",
    "comment.threads",
    "comment.comments",
    "board.views",
    "metrics.days",
    "config.settings",
    "identity.devices",
  ]) {
    assert.ok(seenCollections.has(expected), "Expected solo shared collection missing from teammate clone: " + expected);
  }

  // Zero private collections or private content anywhere in the teammate clone
  for (const forbidden of [
    ...SOLO_PRIVATE_LOG_COLLECTIONS,
    "config.device-settings",
    "decision.drafts",
  ]) {
    assert.equal(seenCollections.has(forbidden), false, "Private collection leaked to teammate clone: " + forbidden);
  }
  assert.equal(seenSettingsKeys.has(instructions.id), false, "Private alphaino.instructions leaked to teammate clone");
  assert.equal(seenSettingsKeys.has(enterSends.id), false, "Device-only setting leaked to teammate clone");
  // Verify EVERY file AND EVERY Git object in the teammate clone contains zero private records, drafts, chats, instructions, or memories
  const allClonedBlobs = [allClonedLogText];
  for (const rel of clonedFiles) {
    allClonedBlobs.push(await readFile(join(secondVault, rel), "utf8"));
  }
  const objectList = (await at(secondVault, "rev-list", "--all", "--objects")).split("\n").filter(Boolean);
  for (const row of objectList) {
    const oid = row.split(" ", 1)[0]!;
    const type = (await at(secondVault, "cat-file", "-t", oid)).trim();
    if (type === "blob" || type === "commit") {
      allClonedBlobs.push(await at(secondVault, "cat-file", "-p", oid));
    }
  }
  const corpus = allClonedBlobs.join("\n");
  assert.equal(corpus.includes(choice), false, "A private notification choice leaked into the teammate clone or its Git objects");
  for (const phrase of [
    "Private question to AlphainO",
    "Private personal memory",
    "My private system prompt",
    "Private decision draft",
    "Personal diary that must never reach a teammate.",
    "绝不能同步的中文私密笔记。",
  ]) {
    assert.equal(corpus.includes(phrase), false, "Private text leaked into teammate clone files or Git objects: " + phrase);
  }
  for (const actId of privateActIds) {
    assert.equal(corpus.includes(actId), false, "Private log act ID leaked into teammate clone: " + actId);
  }
  for (const line of privateLines) {
    assert.equal(corpus.includes(line), false, "Private log line leaked into teammate clone");
  }

  // Strict allowlist check: any unexpected collection appearing in solo Orbit-Ob/log/ turns this test RED
  const unexpected = [...seenCollections].filter(id => !APPROVED_SOLO_SHARED_COLLECTIONS.has(id)).sort();
  assert.deepEqual(unexpected, [], "Unexpected collection leaked into teammate clone Orbit-Ob/log/: " + unexpected.join(", "));
});
