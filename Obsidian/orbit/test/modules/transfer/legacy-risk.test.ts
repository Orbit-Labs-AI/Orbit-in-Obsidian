import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { places } from "../../../src/contracts/access.ts";
import { passages } from "../../../src/contracts/anchor.ts";
import { comments, threadOf, threads } from "../../../src/contracts/comment.ts";
import { decisions, vote, wordingOf } from "../../../src/contracts/decision.ts";
import { registeredFiles } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { protectedRules } from "../../../src/contracts/guard-team.ts";
import { oldKinds } from "../../../src/contracts/old-records.ts";
import { oldPlaces } from "../../../src/modules/transfer/places.ts";
import { loadTransferSupport } from "../../../src/modules/transfer/ready.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport, type CarrierState, type HeldWhy, type Transport } from "../../../src/contracts/sync.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { deviceTakers, listRemarks, retry, start, transferStatus } from "../../../src/contracts/transfer.ts";
import { digest, files, offer, sha256, updateSettings, type FileInfo, type Files, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { legacyVault } from "../../../src/platform/services/transfer.ts";
import { Device, World } from "../../kit/world/world.ts";

const settledState: CarrierState = { phase: "settled", waiting: 0, since: "2026-12-29T10:00:00.000Z", says: null, cause: null };

class SettledTransport implements Transport {
  state: CarrierState = settledState;
  readonly files = new Map<string, HeldWhy>();
  watch() { return () => {}; }
  held() { return this.files; }
  choices() { return null; }
  async choose() { return false; }
  async keepBranch() { return false; }
  async followAgain() { return false; }
  place() { return null; }
  use() {}
  nudge() {}
  suspend() {}
  async drained() {}
  async now() {}
}

class MemoryVault implements Files {
  readonly texts = new Map<string, string>();
  readonly empty = new Set<string>();
  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [path, text] of Object.entries(initial)) {
      if (path.endsWith("/")) this.empty.add(path.slice(0, -1));
      else this.texts.set(path, text);
    }
  }
  #folders(): Set<string> {
    const out = new Set(this.empty);
    for (const path of [...this.texts.keys(), ...this.empty]) {
      for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) out.add(path.slice(0, i));
    }
    return out;
  }
  *all(): Iterable<FileInfo> {
    for (const path of this.#folders()) yield { path, bytes: 0, changed: 1, folder: true };
    for (const [path, text] of this.texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  get(path: string) { return [...this.all()].find(one => one.path === path); }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) {
    if (seen === null && this.texts.has(path)) return false;
    this.texts.set(path, text);
    return true;
  }
  async move(from: string, to: string) {
    if (this.get(to)) return false;
    for (const [path, text] of [...this.texts]) {
      if (path === from || path.startsWith(from + "/")) {
        this.texts.delete(path);
        this.texts.set(to + path.slice(from.length), text);
      }
    }
    if (this.empty.delete(from)) this.empty.add(to);
    return true;
  }
  async trash() {}
}

function fakeApp(vaultFiles: ReadonlyMap<string, string>, storage: Readonly<Record<string, string>> = {}) {
  return {
    appId: "risk-vault",
    loadLocalStorage: (key: string) => storage[key] ?? null,
    vault: {
      configDir: ".obsidian",
      getFiles: () => [...vaultFiles.keys()].filter(path => !path.split("/").some(part => part.startsWith("."))).map(path => ({ path })),
      adapter: {
        stat: async (path: string) => vaultFiles.has(path) ? { type: "file", size: Buffer.byteLength(vaultFiles.get(path)!) } : null,
        read: async (path: string) => vaultFiles.get(path)!,
        exists: async (path: string) => vaultFiles.has(path) || [...vaultFiles.keys()].some(name => name.startsWith(path + "/")),
        list: async (path: string) => {
          const children = [...vaultFiles.keys()].filter(name => name.startsWith(path + "/"));
          const top = (name: string) => name.split("/").slice(0, path.split("/").length + 1).join("/");
          return { files: children.filter(name => name === top(name)), folders: [...new Set(children.filter(name => name !== top(name)).map(top))] };
        },
      },
    },
  } as unknown as Parameters<typeof legacyVault>[0];
}

async function openTeamTransfer(
  t: TestContext,
  vaultFiles: Readonly<Record<string, string>>,
  preconfigurePrivateFolder: string | null,
  storage: Readonly<Record<string, string>> = {},
  kind: "team" | "solo" = "team",
) {
  const world = new World();
  const vault = new MemoryVault(vaultFiles);
  const app = fakeApp(vault.texts, storage);
  const device = new Device(world, modules, "gh-ada", { privacy: { git: async () => "excluded" } });
  const road = new SettledTransport();
  device.setup = (): Setup => ({
    person: "gh-ada",
    language: () => "en",
    workspace: { kind, name: "TestVault" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, road),
      ...legacyVault(app, () => ({ me: "gh-ada", team: kind === "team" })),
    ],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  if (preconfigurePrivateFolder !== null) {
    await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: preconfigurePrivateFolder }, for: "team" }));
  }
  await world.finish(orbit.still());
  const runTransfer = () => world.finish(orbit.me.call(start, {}, { press: orbit.press() }));
  return { world, device, orbit, vault, runTransfer };
}

test("transfer.start must ensure FileKeys for never-moved notes so comments, threads, anchors, note access rules and decision links are not dropped", { tags: ["transfer.import-records"] }, async t => {
  const notePath = "Docs/Spec.md";
  const noteText = "# Launch Spec\n\nImportant specification paragraph.";
  const textHash = sha256(noteText);
  const commentId = "22222222-2222-4222-8222-222222222222";
  const commentEv = "33333333-3333-4333-8333-333333333333";
  const decId = "66666666-6666-4666-8666-666666666666";
  const decEv = "77777777-7777-4777-8777-777777777777";
  const quote = "Important specification";
  const from = noteText.indexOf(quote);

  const { world, orbit, runTransfer } = await openTeamTransfer(t, {
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
    "Collaboration/team/members.json": JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] }),
    "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { [notePath]: { owners: ["ada"], editors: ["ada"] } } }),
    [notePath]: noteText,
    [`Collaboration/log/events/${commentEv}.json`]: JSON.stringify({
      schema: 1, id: commentEv, actor: "ada", at: "2026-09-01T10:00:00Z", entity: "comment", entityId: commentId, parents: [],
      patch: {
        owner: "ada", documentId: commentId, parentId: "", text: "Clarify section 2",
        anchor: { kind: "range", path: notePath, quote, from, to: from + quote.length, textHash, prefix: "", suffix: " paragraph." },
      },
    }),
    [`Collaboration/log/events/${decEv}.json`]: JSON.stringify({
      schema: 1, id: decEv, actor: "ada", at: "2026-09-01T12:00:00Z", entity: "decision", entityId: decId, parents: [],
      patch: {
        owner: "ada", title: "Approve spec?", status: "open",
        options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
        links: { notes: [notePath] },
      },
    }),
  }, "Private");

  const result = await runTransfer();
  equal(result.out.whole, false);
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.is, "stopped");

  const specFile = [...orbit.me.all(registeredFiles)].find(row => row.path === notePath);
  const cKey = `comment:${digest(commentId)}` as const;
  const hasComment = Boolean(orbit.me.get(comments, cKey));
  const hasThread = Boolean(orbit.me.get(threads, threadOf(cKey)));
  const passageCount = [...orbit.me.all(passages)].length;
  const noteRule = [...orbit.me.all(places)].find(rule => rule.path === notePath);
  const dec = orbit.me.get(decisions, `decision:${decId}`);
  ok(
    specFile && hasComment && hasThread && passageCount === 1 && noteRule && dec?.related.length === 1,
    `never-moved note Docs/Spec.md dropped records: file=${specFile?.file ?? "none"}, comment=${hasComment}, thread=${hasThread}, passages=${passageCount}, noteAccessRule=${Boolean(noteRule)}, decisionRelated=${JSON.stringify(dec?.related ?? [])}`,
  );
});

test("a shared decision keeps its public content without a private file key or unrelated vault notes", { tags: ["transfer.import-records"] }, async t => {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", event = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { orbit, runTransfer } = await openTeamTransfer(t, {
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
    "Private/Secret.md": "Private", "Unrelated.md": "Old notes", "Tools/obsidian/README.md": "Not a note",
    [`Collaboration/log/events/${event}.json`]: JSON.stringify({ schema: 1, id: event, actor: "ada", at: "2026-09-01T12:00:00Z", entity: "decision", entityId: id, parents: [],
      patch: { owner: "ada", title: "Keep the shared decision?", status: "open", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], links: { notes: ["Private/Secret.md"] } },
    }),
  }, "Private");
  await runTransfer();
  const row = orbit.me.get(decisions, `decision:${id}`);
  ok(row);
  equal(row.$.private, false);
  equal(row.related.length, 0);
  equal([...orbit.me.all(registeredFiles)].length, 0);
});

test("in a mixed vault Personal archive keys exist before any note lookup can assign a new key", { tags: ["transfer.import-records"] }, async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: {}, configurable: true });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else Reflect.deleteProperty(globalThis, "localStorage"); });
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", from = "Docs/Old.md", to = "Archive/Old.md";
  const { orbit, runTransfer } = await openTeamTransfer(t, {
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
    "Orbit/store.json": JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" }),
    "Orbit/data/state/lifecycle-ops.json": JSON.stringify([{ id, at: "2026-09-01T00:00:00Z", action: "archive", moves: [{ from, to }] }]),
    [to]: "Earlier", "Docs/Unrelated.md": "Unrelated",
  }, "Private");
  await runTransfer();
  const row = [...orbit.me.all(registeredFiles)].find(one => one.path === to);
  equal(row?.file, "file:" + digest(JSON.stringify(["personal", id, from, to])));
  equal([...orbit.me.all(registeredFiles)].some(one => one.path === "Docs/Unrelated.md"), false);
});

test("transfer.start must import protection.json before prepare() and early writers so shared team records are not trapped as private and hit private-collision on re-run", { tags: ["transfer.import-records"] }, async t => {
  const commit = "a".repeat(40);
  const h = sha256(JSON.stringify([commit, "moved", "Docs/Old.md"]));
  const moveId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  const docUuid = "88888888-8888-4888-8888-888888888888";
  const taskId = "99999999-9999-4999-8999-999999999999";
  const memberPage = "Members/Ada (@ada)/任务与待办.md";
  const taskMeta = JSON.stringify({ id: taskId, title: "Ship release", owner: "ada", status: "todo", createdAt: "2026-09-01T10:00:00Z", updatedAt: "2026-09-01T10:00:00Z" });

  const { orbit, runTransfer, world } = await openTeamTransfer(t, {
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
    "Collaboration/team/members.json": JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] }),
    "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, privateFolder: "Private", paths: [] }),
    "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { "Docs/": { owners: ["ada"], editors: ["*"] } } }),
    "Docs/New.md": "Moved shared document",
    [`Collaboration/log/documents/${moveId}.json`]: JSON.stringify({
      schema: 1, id: moveId, documentId: docUuid, event: "moved", path: "Docs/Old.md", to: "Docs/New.md", by: "ada", at: "2026-09-01T09:00:00Z", commit,
    }),
    [memberPage]: [
      "<!-- orbit-tasks:begin -->",
      `<!-- orbit-task:${taskMeta} -->`,
      `- [ ] Ship release ^orbit-${taskId}`,
      `<!-- orbit-task:end ${taskId} -->`,
      "<!-- orbit-tasks:end -->",
    ].join("\n"),
  }, null);

  await runTransfer();

  const prot = orbit.me.get(protectedRules, "rule:team");
  ok(prot, "guard.old-protected should have imported protection.json");
  const movedDoc = orbit.me.get(registeredFiles, `file:${docUuid}`);
  const memberTask = orbit.me.get(tasks, `task:${taskId}`);
  const folderRule = [...orbit.me.all(places)].find(rule => rule.path === "Docs");

  await runTransfer();
  const rem2 = (await world.finish(orbit.me.call(listRemarks, {}))).out.remarks;
  const collisions = rem2.filter(r => r.is === "private-collision");

  ok(
    movedDoc?.$.private === false && memberTask?.$.private === false && folderRule?.$.private === false && collisions.length === 0,
    `shared team records misclassified as private before guard.old-protected: movedDoc.private=${String(movedDoc?.$.private)}, memberTask.private=${String(memberTask?.$.private)}, folderRule.private=${String(folderRule?.$.private)}, rerunPrivateCollisions=${collisions.length}`,
  );
});

test("transfer.start keeps a colleague's vote, an administrative close, a different owner's outcome and the owner's purge across retry", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const id = (n: number) => "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
  const records: Record<string, string> = { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }) };
  const options = [{ id: "a", label: "Now" }, { id: "b", label: "Later" }];
  const at = (n: number) => `2026-09-01T12:0${n}:00Z`;
  const add = (n: number, item: number, actor: string, patch: object, parents: string[] = [], ballot = false) => {
    records["Collaboration/log/events/" + id(n) + ".json"] = JSON.stringify({
      schema: 1, id: id(n), actor, at: at(n), parents, patch,
      entity: ballot ? "ballot" : "decision", entityId: id(item) + (ballot ? "--" + actor : ""),
    });
  };
  add(1, 11, "ada", { owner: "ada", title: "When?", eligible: ["ada", "lin"], options, status: "open" });
  add(2, 11, "lin", { decisionId: id(11), choices: ["a"] }, [], true);
  add(3, 11, "ada", { status: "closed", outcome: "a" }, [id(1)]);
  records["Collaboration/log/admin/" + id(3) + ".json"] = JSON.stringify({ schema: 1, event: id(3), entity: "decision", entityId: id(11), owner: "ada", admin: "carol", at: at(3) });
  add(4, 12, "lin", { owner: "lin", title: "Next?", options, status: "open" });
  add(5, 12, "lin", { status: "closed", outcome: "b" }, [id(4)]);
  add(6, 13, "ada", { owner: "ada", title: "Remove?", options, status: "open" });
  records["Collaboration/log/purged/" + id(7) + ".json"] = JSON.stringify({ schema: 1, id: id(7), actor: "ada", at: at(7), entities: [["decision", id(13)]] });
  add(8, 14, "lin", { owner: "lin", title: "Only Lin?", eligible: ["lin"], options, status: "open" });
  const { orbit, runTransfer, world } = await openTeamTransfer(t, records, "Private");
  for (let pass = 0; pass < 2; pass++) {
    await runTransfer();
    const row = orbit.me.get(decisions, `decision:${id(11)}`)!;
    deepStrictEqual(row.ballots["gh-lin"]?.[0]?.options, ["a"]);
    deepStrictEqual(row.outcome?.options, ["a"]);
    equal(row.$.last.by?.person, "gh-carol");
    deepStrictEqual(orbit.me.get(decisions, `decision:${id(12)}`)?.outcome?.options, ["b"]);
    equal(orbit.me.fate(decisions, `decision:${id(13)}`), "deleted");
  }
  const decision = `decision:${id(14)}` as const;
  const restricted = orbit.me.get(decisions, decision)!;
  const ballot = { decision, wording: wordingOf(restricted), options: ["a"] };
  await rejects(world.finish(orbit.me.call(vote, ballot, { press: orbit.press(), expect: restricted.$.revision })), { code: "not-a-voter" });
});

test("transfer.start imports a concluded Personal choice without opening it for a vote", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: {}, configurable: true });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else Reflect.deleteProperty(globalThis, "localStorage"); });
  const id = "33333333-3333-4333-8333-333333333333";
  const { orbit, runTransfer } = await openTeamTransfer(t, {
    "Orbit/store.json": JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" }),
    ["Orbit/data/choices/" + id + ".json"]: JSON.stringify({
      schema: 1, id, status: "settled", chosenId: "b", title: "When?", options: [{ id: "a", label: "Now" }, { id: "b", label: "Later" }],
      createdAt: "2026-09-01T12:00:00Z", updatedAt: "2026-09-02T12:00:00Z",
    }),
  }, null, {}, "solo");
  await runTransfer();
  await runTransfer();
  deepStrictEqual(orbit.me.get(decisions, `decision:${id}`)?.outcome?.options, ["b"]);
  equal([...orbit.me.all(decisions)].length, 1);
});

test("transfer.places legacy stores must not be silently dropped by transfer.retry, legacyVault/source.ts, or hidden behind ready.ts unread=[]", { tags: ["transfer.import-records"] }, async t => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const bag: Record<string, string> = {
    "risk-vault-orbit-comments-unsent:ada": JSON.stringify([{ id: "u1", text: "Do not lose this unsent comment" }]),
    "risk-vault-orbit-projects-outbox:lin:acme/else#14": JSON.stringify([{ title: "Foreign queue" }]),
    "risk-vault-orbit-projects-outbox:ada:acme/site#12": JSON.stringify([{ id: "o1", title: "Unsent outbox item" }]),
  };
  const fakeStorage = Object.assign(Object.create({
    getItem: (key: string) => Object.hasOwn(bag, key) ? bag[key]! : null,
  }), bag);
  Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, configurable: true, writable: true });
  t.after(() => {
    if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
    else delete (globalThis as Record<string, unknown>).localStorage;
  });

  const support = await loadTransferSupport({ details: async () => ({ team: true, sync: false, git: true, policy: true }) });
  const unread = await support.unread!();
  const earlyEv = "12121212-1212-4121-8121-121212121212";
  const earlyTask = "34343434-3434-4343-8343-343434343434";
  const { orbit, runTransfer, world } = await openTeamTransfer(t, {
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
    "Collaboration/team/members.json": JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] }),
    ".obsidian/plugins/orbit-board/data.json": "{}",
    "Collaboration/state/accounts/ada/workspace--here.json": "{}",
    "Tools/obsidian/layout.json": JSON.stringify({ schema: 1, left: ["orbit-board"] }),
    [`.orbit-collab/events/${earlyEv}.json`]: JSON.stringify({
      schema: 1, id: earlyEv, actor: "ada", at: "2026-08-01T10:00:00Z", entity: "task", entityId: earlyTask, parents: [],
      patch: { owner: "ada", title: "Early build task", status: "todo" },
    }),
  }, "Private");

  const registered = new Set<string>();
  orbit.me.items(oldKinds, items => { for (const item of items) registered.add(item.id); });
  orbit.me.items(deviceTakers, items => { for (const item of items) registered.add(item.id); });
  const nonGiftIds = new Set(["transfer.list-devices", "transfer.set-device", "transfer.start", "transfer.retry", "split", "layout", "forge"]);
  const missingReaders = oldPlaces
    .filter(p => "by" in p && p.by && !nonGiftIds.has(p.by) && !registered.has(p.by))
    .map(p => `${p.id}->${p.by}`);

  await runTransfer();
  const earlyImported = Boolean(orbit.me.get(tasks, `task:${earlyTask}`));
  const remAfterStart = (await world.finish(orbit.me.call(listRemarks, {}))).out.remarks;
  const earlyFlagged = remAfterStart.some(r => r.path?.includes(".orbit-collab/"));
  const retryOut = (await world.finish(orbit.me.call(retry, {}, { press: orbit.press() }))).out;
  const retryTaken = retryOut.things.reduce((sum, item) => sum + item.taken, 0);
  equal(JSON.stringify(retryOut).includes("Do not lose this unsent comment"), false);
  const saved = () => retryOut.things.flatMap(one => one.left).filter(one => one.what === "orbit-projects-outbox");
  equal(saved().length, 1);
  delete bag["risk-vault-orbit-projects-outbox:ada:acme/site#12"];
  Reflect.deleteProperty(fakeStorage, "risk-vault-orbit-projects-outbox:ada:acme/site#12");
  const second = (await world.finish(orbit.me.call(retry, {}, { press: orbit.press() }))).out;
  equal(second.things.flatMap(one => one.left).some(one => one.what === "orbit-projects-outbox"), false);
  const retryLeft = retryOut.things.reduce((sum, item) => sum + item.left.length, 0);

  ok(
    (missingReaders.length === 0 || unread.length > 0) && earlyImported && retryLeft >= 5,
    `legacy stores silently dropped: missingReaders=[${missingReaders.join(", ")}] with unread=${unread.length}; first-events imported=${earlyImported} flagged=${earlyFlagged}; transfer.retry taken=${retryTaken} left=${retryLeft} for unsent/outbox/layout`,
  );
});
