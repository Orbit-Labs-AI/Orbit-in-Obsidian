import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { contract, implement } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import {
  eraseNow, previewErase, unreachableLimits,
  type EraseEnvironment,
} from "../../../src/contracts/erase.ts";
import {
  buildEraseConfirmSpec,
  confirmEraseTargets,
  openEraseConfirm,
  reviewedErase,
  type ErasePreview,
} from "../../../src/modules/store/erase/dialog.ts";

function makePreview(env: EraseEnvironment, labels: readonly string[]): ErasePreview {
  return {
    scope: env.scope,
    items: labels.map((label, i) => ({
      of: "alphaino.chats",
      key: "chat:" + String(i + 1),
      label,
      revision: "rev-" + String(i + 1),
      dependent: i > 0,
    })),
    attachments: 1,
    localCopies: 2,
    limits: [...unreachableLimits(env)],
  };
}

test("buildEraseConfirmSpec reports only applicable unreachable notices for private-local, team-git, and solo-sync environments in EN and ZH", { tags: ["store.erase-dialog"] }, () => {
  const localPrivate = makePreview({
    scope: "private",
    workspace: "team",
    carrier: "git",
    gitBackup: true,
    privateInBackup: false,
    privateWasTracked: false,
    otherDevices: true,
    localOnly: true,
  }, ["Budget draft"]);
  const localSpec = buildEraseConfirmSpec(localPrivate, {
    subject: { singular: { en: "chat", zh: "段对话" }, plural: { en: "chats", zh: "段对话" } },
    onConfirm: () => {},
  });

  strictEqual(localSpec.tone, "danger");
  deepStrictEqual(localSpec.title, ["彻底抹除这 1 段对话？", "Erase this chat for good?"]);
  deepStrictEqual(localSpec.act.label, ["彻底抹除", "Erase for good"]);
  deepStrictEqual(localSpec.items, ["Budget draft"]);
  ok(localSpec.says[1].includes("external backups"));
  ok(localSpec.says[0].includes("外部备份"));
  strictEqual(localSpec.says[1].includes("Git"), false);
  strictEqual(localSpec.says[1].includes("Obsidian Sync"), false);
  strictEqual(localSpec.says[1].includes("Other devices"), false);
  strictEqual(localSpec.says[0].includes("Git"), false);
  strictEqual(localSpec.says[0].includes("Obsidian Sync"), false);
  strictEqual(localSpec.says[0].includes("其他设备"), false);

  const sharedTeamGit = makePreview({
    scope: "shared",
    workspace: "team",
    carrier: "git",
    gitBackup: false,
    privateInBackup: false,
    privateWasTracked: false,
    otherDevices: true,
    localOnly: false,
  }, ["Thread A", "Reply B"]);
  const teamSpec = buildEraseConfirmSpec(sharedTeamGit, { onConfirm: () => {} });
  deepStrictEqual(teamSpec.title, ["彻底抹除这 2 项内容？", "Erase 2 items for good?"]);
  deepStrictEqual(teamSpec.items, ["Thread A", "Reply B"]);
  ok(teamSpec.says[1].includes("Git history"));
  ok(teamSpec.says[1].includes("Other devices"));
  ok(teamSpec.says[1].includes("external backups"));
  strictEqual(teamSpec.says[1].includes("Obsidian Sync"), false);
  ok(teamSpec.says[0].includes("Git 历史"));
  ok(teamSpec.says[0].includes("其他设备"));
  strictEqual(teamSpec.says[0].includes("Obsidian Sync"), false);

  const soloSync = makePreview({
    scope: "private",
    workspace: "solo",
    carrier: "obsidian-sync",
    gitBackup: false,
    privateInBackup: false,
    privateWasTracked: false,
    otherDevices: true,
    localOnly: false,
  }, ["Private note chat"]);
  const syncSpec = buildEraseConfirmSpec(soloSync, { onConfirm: () => {} });
  ok(syncSpec.says[1].includes("Obsidian Sync"));
  ok(syncSpec.says[1].includes("Other devices"));
  strictEqual(syncSpec.says[1].includes("Git"), false);
  ok(syncSpec.says[0].includes("Obsidian Sync"));
  strictEqual(syncSpec.says[0].includes("Git"), false);

  const taskWithCommentsSpec = buildEraseConfirmSpec({
    items: [
      { of: "task.tasks", key: "task:1", label: "Task A", revision: "rev-1", dependent: false },
      { of: "comment.threads", key: "thread:1", label: "thread:1", revision: "rev-2", dependent: true },
      { of: "comment.comments", key: "comment:1", label: "comment:1", revision: "rev-3", dependent: true },
      { of: "comment.comments", key: "comment:2", label: "comment:2", revision: "rev-4", dependent: true },
      { of: "comment.comments", key: "comment:3", label: "comment:3", revision: "rev-5", dependent: true },
    ],
    limits: [],
    staying: [
      { kind: "comments", why: "rights", count: 2, by: ["Bob"] },
      { kind: "subtasks", why: "own", count: 1 },
    ],
  }, { onConfirm: () => {} });
  deepStrictEqual(taskWithCommentsSpec.title, ["彻底抹除这 1 项内容及 3 条评论？", "Erase this item and 3 comments for good?"]);
  deepStrictEqual(taskWithCommentsSpec.items, ["Task A"]);
  ok(taskWithCommentsSpec.says[1].includes("2 comments by Bob cannot be erased by you and will stay."));
  ok(taskWithCommentsSpec.says[0].includes("Bob 的 2 条评论你无权彻底抹除，将会保留。"));
  ok(taskWithCommentsSpec.says[1].includes("1 subtask will stay."));
  ok(taskWithCommentsSpec.says[0].includes("1 项子任务将会保留。"));
});

test("permanent erase sends only the reviewed scope, keys and revisions, including dependents", { tags: ["store.erase-dialog"] }, () => {
  const preview = makePreview({
    scope: "private",
    workspace: "solo",
    carrier: "none",
    gitBackup: false,
    privateInBackup: false,
    privateWasTracked: false,
    otherDevices: false,
    localOnly: true,
  }, ["Secret chat", "Secret turn"]);

  deepStrictEqual(reviewedErase(preview), {
    scope: "private",
    targets: [
      { of: "alphaino.chats", key: "chat:1", revision: "rev-1" },
      { of: "alphaino.chats", key: "chat:2", revision: "rev-2" },
    ],
  });
});

test("a private chat preview names messages in the chosen language without changing the reviewed turn", { tags: ["store.erase-dialog"] }, t => {
  const ui = domHost();
  t.after(() => ui.dispose());
  const preview = makePreview({
    scope: "private", workspace: "solo", carrier: "none", gitBackup: false,
    privateInBackup: false, privateWasTracked: false, otherDevices: false, localOnly: true,
  }, ["Harbour notes", "turn:319b0cd6a124a15c"]);
  const turn = { ...preview.items[1]!, of: "alphaino.turns", key: preview.items[1]!.label };
  const seen = { ...preview, items: [preview.items[0]!, turn] };
  for (const [language, word] of [["en", "Chat message"], ["zh", "对话消息"]] as const) {
    (ui.host.language as { value: string }).value = language;
    const layer = openEraseConfirm({ at: ui.win.document.body, ground: ui.ground, life: ui.life, event: new Event("click") }, seen, {
      onConfirm: () => { throw new Error("preview only"); },
    });
    ui.flushFrames();
    ok(layer);
    const labels = [...layer.element.querySelectorAll("li")].map(row => row.textContent);
    deepStrictEqual(labels, ["Harbour notes", word]);
    strictEqual(reviewedErase(seen).targets[1]!.key, turn.key);
    layer.close("closed");
  }
});

test("Confirm sends exactly the previewed dependent revisions and only after a person acts", { tags: ["store.erase-dialog"] }, async t => {
  const preview = makePreview({
    scope: "private", workspace: "solo", carrier: "none", gitBackup: false,
    privateInBackup: false, privateWasTracked: false, otherDevices: false, localOnly: true,
  }, ["Review this chat", "And its turn"]);
  const called: unknown[] = [];
  const store = contract({
    id: "store", name: { en: "Store", zh: "存储" }, what: { en: "Erase", zh: "抹除" },
    operations: { previewErase, eraseNow },
  });
  const world = new World();
  const device = new Device(world, [{ of: store, load: async () => ({ default: implement(store, () => ({
    operations: {
      previewErase(input) { called.push(input); return preview; },
      eraseNow: { async run(input) {
        called.push(input);
        return { act: "dev.1", erased: 2, rewrittenFiles: 1, pendingRemovals: 0, scrubbedCopies: 2, purgedVersions: 1, removedAttachments: 1 };
      } },
    },
  })) }) }]);
  const ui = domHost();
  const orbit = await device.open();
  t.after(async () => { ui.dispose(); await device.close(); });
  const at = ui.win.document.createElement("button");
  ui.win.document.body.appendChild(at);
  const targets = [{ of: "alphaino.chats", key: "chat:1" }];
  const from = { at, ground: ui.ground, life: ui.life, event: new Event("click") };
  const layer = await world.finish(confirmEraseTargets(orbit.me, from, targets, { press: () => orbit.press() }));
  ui.flushFrames();
  deepStrictEqual(called, [{ targets }]);
  ok(layer);
  const buttons = layer.element.querySelectorAll("button");
  strictEqual(buttons.length, 2);
  strictEqual(buttons[0]!.dataset.tone, "danger");
  buttons[0]!.click();
  await world.run();
  ui.flushFrames();
  strictEqual(ui.errors.length, 0, String(ui.errors[0]));
  deepStrictEqual(called, [{ targets }, reviewedErase(preview)]);
  strictEqual(layer.open, false);
});
