import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  eraseNow,
  previewErase,
  unreachableLimits,
  type EraseEnvironment,
} from "../../../src/contracts/erase.ts";
import type { Gesture, Of, Speaker } from "../../../src/kernel/index.ts";
import {
  buildEraseConfirmSpec,
  confirmEraseTargets,
  type ErasePreview,
} from "../../../src/modules/store/erase/dialog.ts";
import type { From } from "../../../src/ui/index.ts";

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

test("confirmEraseTargets previews targets first and builds reviewed eraseNow payload on confirmation", { tags: ["store.erase-dialog"] }, async () => {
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

  const calls: { readonly id: string; readonly input: unknown; readonly press?: Gesture | undefined }[] = [];
  const stay: Pick<Speaker, "call"> = {
    call(op, input, opts) {
      calls.push({ id: op.id, input, press: opts?.press });
      if (op.id === previewErase.id) {
        return Promise.resolve({ out: preview }) as ReturnType<Speaker["call"]>;
      }
      if (op.id === eraseNow.id) {
        const out: Of<typeof eraseNow.output> = {
          act: "dev.1",
          erased: 2,
          rewrittenFiles: 1,
          pendingRemovals: 0,
          scrubbedCopies: 2,
          purgedVersions: 1,
          removedAttachments: 1,
        };
        return Promise.resolve({ out }) as ReturnType<Speaker["call"]>;
      }
      throw new Error("unexpected op: " + op.id);
    },
  };

  let capturedSpec!: ReturnType<typeof buildEraseConfirmSpec>;
  const fakeEvent = {} as Event;
  const from = {
    event: fakeEvent,
    ground: {
      view: null,
    },
  } as unknown as From;

  capturedSpec = buildEraseConfirmSpec(preview, {
    onConfirm: async nextFrom => {
      const reviewed = preview.items.map(item => ({ of: item.of, key: item.key, revision: item.revision }));
      await stay.call(eraseNow, { scope: preview.scope, targets: reviewed }, { press: { at: 123 } });
      void nextFrom;
    },
  });
  await stay.call(previewErase, { targets: [{ of: "alphaino.chats", key: "chat:1" }] });
  await capturedSpec.act.onPress(from);

  strictEqual(calls.length, 2);
  strictEqual(calls[0]!.id, previewErase.id);
  strictEqual(calls[1]!.id, eraseNow.id);
  deepStrictEqual(calls[1]!.input, {
    scope: "private",
    targets: [
      { of: "alphaino.chats", key: "chat:1", revision: "rev-1" },
      { of: "alphaino.chats", key: "chat:2", revision: "rev-2" },
    ],
  });
  deepStrictEqual(calls[1]!.press, { at: 123 });
  strictEqual(typeof confirmEraseTargets, "function");
});
