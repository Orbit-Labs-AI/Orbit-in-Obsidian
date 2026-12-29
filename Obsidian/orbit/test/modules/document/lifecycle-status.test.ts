import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  documentModule,
  ensureFile,
  fileKey,
  getFile,
  type FileKey,
} from "../../../src/contracts/document.ts";
import {
  archiveFolder,
  moves as lifecycleMoves,
  outcomes as lifecycleOutcomes,
  states,
} from "../../../src/contracts/lifecycle.ts";
import {
  contract,
  flag,
  implement,
  key,
  list,
  maybe,
  one,
  operation,
  shape,
  text,
  updateSettings,
  writes,
  type Module,
} from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "./harness.ts";

const pathType = text(1000);
const ticketKey = key("move");
const away = one(["archive", "delete"] as const);

const recordMove = operation({
  id: "lifecycle.test-record",
  feature: "lifecycle.crash-safe",
  does: "write",
  agent: "may",
  name: { en: "Record lifecycle move", zh: "记录生命周期变更" },
  what: { en: "Writes a moves/outcomes pair for testing document.get-key.", zh: "写入 moves 与 outcomes 记录供测试使用。" },
  input: shape({
    ticket: ticketKey,
    file: maybe(fileKey),
    path: pathType,
    folder: flag(),
    action: away,
    destination: pathType,
    state: states,
    actual: maybe(pathType),
    left: maybe(list(pathType, 5_000)),
    back: maybe(list(pathType, 5_000)),
  }),
  output: shape({ ticket: ticketKey }),
  writes: [
    writes(lifecycleMoves, { create: true, fields: ["file", "path", "folder", "action", "destination", "evidence", "along", "taken"] }),
    writes(lifecycleOutcomes, { create: true, fields: ["state", "destination", "left", "back"] }),
  ],
  says: ({ path }, lang) => (lang === "zh" ? `记录 ${path}` : `Record ${path}`),
});

const lifecycleTestContract = contract({
  id: "lifecycle",
  needs: [documentModule],
  name: { en: "Archive and delete", zh: "归档与删除" },
  what: { en: "Test lifecycle records and archive setting.", zh: "测试生命周期记录与归档设置。" },
  collections: [lifecycleMoves, lifecycleOutcomes],
  settings: [archiveFolder],
  operations: { recordMove },
});

const lifecycleTestModule: Module = {
  of: lifecycleTestContract,
  load: async () => ({
    default: implement(lifecycleTestContract, () => ({
      operations: {
        recordMove(tx, input) {
          tx.create(lifecycleMoves, {
            file: input.file ?? null,
            path: input.path,
            folder: input.folder,
            action: input.action,
            destination: input.destination,
            evidence: "test",
            along: [],
            taken: [],
          }, { key: input.ticket });
          tx.create(lifecycleOutcomes, {
            state: input.state,
            destination: input.actual ?? input.destination,
            left: input.left ?? [],
            back: input.back ?? [],
          }, { key: input.ticket });
          return { ticket: input.ticket };
        },
      },
    })),
  }),
};

test("document.get-key reports archived status from the archive folder setting, and deletion timestamp and author for deleted files", { tags: ["document.lifecycle-status"] }, async t => {
  const world = new World(80);
  const device = new VaultDevice(world, [lifecycleTestModule], "ada");
  device.vault.seed("Notes/Active.md", "live note");
  device.vault.seed("Archive/Old.md", "archived note");
  device.vault.seed("Notes/ToDelete.md", "gone soon");
  await device.open();
  t.after(() => device.close());

  const activeKey = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Active.md" }))).out.file;
  const archivedKey = (await world.finish(device.orbit.me.call(ensureFile, { path: "Archive/Old.md" }))).out.file;
  const deletedKey = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/ToDelete.md" }))).out.file;

  const activeAns = (await world.finish(device.orbit.me.call(getFile, { file: activeKey }))).out;
  strictEqual(activeAns.is, "here");
  strictEqual(activeAns.archived, false);

  const archivedAns = (await world.finish(device.orbit.me.call(getFile, { file: archivedKey }))).out;
  strictEqual(archivedAns.is, "here");
  strictEqual(archivedAns.archived, true);

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "lifecycle.archive-folder": "CustomArchive" },
  }));
  await world.finish(device.orbit.still());

  const noLongerArchived = (await world.finish(device.orbit.me.call(getFile, { file: archivedKey }))).out;
  strictEqual(noLongerArchived.is, "here");
  strictEqual(noLongerArchived.archived, false);

  device.vault.rename("Notes/Active.md", "CustomArchive/Notes/Active.md", { is: "typed" });
  await world.finish(device.orbit.still());
  const movedIntoArchive = (await world.finish(device.orbit.me.call(getFile, { file: activeKey }))).out;
  strictEqual(movedIntoArchive.is, "here");
  strictEqual(movedIntoArchive.path, "CustomArchive/Notes/Active.md");
  strictEqual(movedIntoArchive.archived, true);

  device.vault.remove("Notes/ToDelete.md", { is: "typed" });
  await world.finish(device.orbit.still());

  const byKey = (await world.finish(device.orbit.me.call(getFile, { file: deletedKey }))).out;
  strictEqual(byKey.is, "deleted");
  strictEqual(byKey.key, deletedKey);
  strictEqual(byKey.path, "Notes/ToDelete.md");
  ok(typeof byKey.at === "string" && Number.isFinite(Date.parse(byKey.at)), `expected ISO at timestamp, got ${String(byKey.at)}`);
  strictEqual(byKey.by, "ada");

  const byPath = (await world.finish(device.orbit.me.call(getFile, { path: "Notes/ToDelete.md" }))).out;
  strictEqual(byPath.is, "deleted");
  strictEqual(byPath.key, deletedKey);
  strictEqual(byPath.at, byKey.at);
  strictEqual(byPath.by, "ada");
  deepStrictEqual(device.orbit.problems, []);
});

test("document.get-key reads lifecycle.moves and lifecycle.outcomes for pages deleted, archived, moved, or restored before dev.24", { tags: ["document.lifecycle-status"] }, async t => {
  const world = new World(81);
  const device = new VaultDevice(world, [lifecycleTestModule], "ada");
  device.vault.seed("Archive/Legacy/Moved.md", "moved before takeover");
  device.vault.seed("Archive/Folder/Sub.md", "folder archived before takeover");
  device.vault.seed("Notes/Restored.md", "returned");
  await device.open();
  t.after(() => device.close());

  await world.finish(device.orbit.part("lifecycle").start());
  await world.finish(device.orbit.still());

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:del1",
    path: "Notes/GoneInDev23.md",
    folder: false,
    action: "delete",
    destination: "",
    state: "applied",
  }));

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:arch1",
    path: "Legacy/Moved.md",
    folder: false,
    action: "archive",
    destination: "Archive/Legacy/Moved.md",
    state: "applied",
  }));

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:fold1",
    path: "Folder",
    folder: true,
    action: "archive",
    destination: "Archive/Folder",
    state: "applied",
    left: ["Folder/Stayed.md"],
  }));

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:ret1",
    path: "Notes/Restored.md",
    folder: false,
    action: "delete",
    destination: "",
    state: "returned",
  }));

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:blk1",
    path: "Notes/Blocked.md",
    folder: false,
    action: "delete",
    destination: "",
    state: "blocked",
  }));

  await world.finish(device.orbit.still());

  const delAns = (await world.finish(device.orbit.me.call(getFile, { path: "Notes/GoneInDev23.md" }))).out;
  strictEqual(delAns.is, "deleted");
  strictEqual(delAns.key, null);
  strictEqual(delAns.path, "Notes/GoneInDev23.md");
  ok(typeof delAns.at === "string" && Number.isFinite(Date.parse(delAns.at)));
  strictEqual(delAns.by, "ada");

  const movedAns = (await world.finish(device.orbit.me.call(getFile, { path: "Legacy/Moved.md" }))).out;
  strictEqual(movedAns.is, "here");
  strictEqual(movedAns.path, "Archive/Legacy/Moved.md");
  strictEqual(movedAns.archived, true);

  const folderChildAns = (await world.finish(device.orbit.me.call(getFile, { path: "Folder/Sub.md" }))).out;
  strictEqual(folderChildAns.is, "here");
  strictEqual(folderChildAns.path, "Archive/Folder/Sub.md");
  strictEqual(folderChildAns.archived, true);

  const stayedAns = (await world.finish(device.orbit.me.call(getFile, { path: "Folder/Stayed.md" }))).out;
  strictEqual(stayedAns.is, "unknown");

  const restoredAns = (await world.finish(device.orbit.me.call(getFile, { path: "Notes/Restored.md" }))).out;
  strictEqual(restoredAns.is, "unknown");

  const blockedAns = (await world.finish(device.orbit.me.call(getFile, { path: "Notes/Blocked.md" }))).out;
  strictEqual(blockedAns.is, "unknown");

  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:chain1",
    path: "Chain/Step1.md",
    folder: false,
    action: "archive",
    destination: "Chain/Step2.md",
    state: "applied",
  }));
  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:chain2",
    path: "Chain/Step2.md",
    folder: false,
    action: "delete",
    destination: "",
    state: "applied",
  }));
  await world.finish(device.orbit.still());

  const chainedAns = (await world.finish(device.orbit.me.call(getFile, { path: "Chain/Step1.md" }))).out;
  strictEqual(chainedAns.is, "deleted");
  strictEqual(chainedAns.path, "Chain/Step2.md");
  strictEqual(chainedAns.by, "ada");

  const kGone = "file:oldkey0001" as FileKey;
  await world.finish(device.orbit.me.call(recordMove, {
    ticket: "move:bykey1",
    file: kGone,
    path: "Notes/ByKeyOnly.md",
    folder: false,
    action: "delete",
    destination: "",
    state: "applied",
  }));
  await world.finish(device.orbit.still());

  const byKeyAns = (await world.finish(device.orbit.me.call(getFile, { file: kGone }))).out;
  strictEqual(byKeyAns.is, "deleted");
  strictEqual(byKeyAns.key, kGone);
  strictEqual(byKeyAns.path, "Notes/ByKeyOnly.md");
  strictEqual(byKeyAns.by, "ada");
  deepStrictEqual(device.orbit.problems, []);
});

test("document.get-key does not record an unopened-collection problem when lifecycle is not registered", { tags: ["document.lifecycle-status"] }, async t => {
  const world = new World(82);
  const device = new VaultDevice(world, [], "ada");
  device.vault.seed("Notes/Plain.md", "plain");
  await device.open();
  t.after(() => device.close());

  const created = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Plain.md" }))).out.file;
  const answer = (await world.finish(device.orbit.me.call(getFile, { file: created }))).out;
  strictEqual(answer.is, "here");
  strictEqual(answer.archived, false);
  const missing = (await world.finish(device.orbit.me.call(getFile, { path: "Notes/Missing.md" }))).out;
  strictEqual(missing.is, "unknown");
  deepStrictEqual(device.orbit.problems, []);
});
