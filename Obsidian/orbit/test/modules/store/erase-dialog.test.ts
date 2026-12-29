import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  unreachableLimits,
  type EraseEnvironment,
} from "../../../src/contracts/erase.ts";
import {
  buildEraseConfirmSpec,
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
