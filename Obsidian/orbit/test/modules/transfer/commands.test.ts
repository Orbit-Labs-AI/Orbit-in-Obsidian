import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  LEGACY_COMMAND_ENTRIES, LEGACY_COMMAND_MAP, translateExportedShortcuts, translateHotkeys,
} from "../../../src/modules/transfer/commands.ts";

describe("transfer command and hotkey mapping", { tags: ["transfer.plugin-takeover"] }, () => {
  it("covers every single one of the 65 Team and 48 Personal old commands with zero gaps", () => {
    const oldCommandsPath = resolve(import.meta.dirname, "../../../scripts/settings/old-commands.json");
    const allOldKeys = JSON.parse(readFileSync(oldCommandsPath, "utf8")) as string[];
    const teamKeys = allOldKeys.filter(key => key.startsWith("team/"));
    const personalKeys = allOldKeys.filter(key => key.startsWith("personal/"));

    assert.equal(teamKeys.length, 65);
    assert.equal(personalKeys.length, 48);
    assert.equal(allOldKeys.length, 113);
    assert.equal(LEGACY_COMMAND_ENTRIES.length, 91);
    assert.equal(LEGACY_COMMAND_MAP.get("orbit-tweet-card:toggle-offline")?.newFullId, "orbit:card.set-online");

    for (const key of allOldKeys) {
      const [edition, plugin, _kind, cmd] = key.split("/");
      const fullId = `${plugin}:${cmd}`;
      const mapping = LEGACY_COMMAND_MAP.get(fullId);
      assert.ok(mapping, `Missing mapping for ${key} (${fullId})`);
      assert.ok(mapping.editions.includes(edition as "team" | "personal"), `Edition ${edition} missing on ${fullId}`);
      if (mapping.fate === "mapped") {
        assert.ok(mapping.newFullId?.startsWith("orbit:"), `Mapped command ${fullId} must target orbit:*`);
      } else {
        assert.equal(mapping.newFullId, null);
        assert.ok(mapping.says?.zh && mapping.says?.en, `Untranslatable ${fullId} must carry bilingual explanation`);
      }
    }
  });

  it("distinguishes identical bare command IDs by full plugin prefix (show-history)", () => {
    const personalHistory = LEGACY_COMMAND_MAP.get("orbit-personal:show-history");
    const splitHistory = LEGACY_COMMAND_MAP.get("orbit-split-explorer:show-history");
    assert.equal(personalHistory?.newFullId, "orbit:history.open");
    assert.equal(splitHistory?.newFullId, "orbit:split.open-history");
    assert.equal(splitHistory?.fate, "mapped");
  });

  it("maps the retired Review and banner commands to the commands that replace them", () => {
    for (const [oldId, target] of [
      ["orbit-split-explorer:show-review", "orbit:review.open-list"],
      ["orbit-notify:retry-banners", "orbit:notify.send-test"],
      ["orbit-notify:send-test-banner", "orbit:notify.send-test"],
      ["orbit-notify:request-permission", "orbit:notify.send-test"],
    ] as const) {
      const mapping = LEGACY_COMMAND_MAP.get(oldId);
      assert.equal(mapping?.fate, "mapped", oldId);
      assert.equal(mapping?.newFullId, target, oldId);
    }
    const res = translateHotkeys({
      "orbit-split-explorer:show-review": [{ modifiers: ["Mod"], key: "r" }],
      "orbit-notify:retry-banners": [{ modifiers: ["Mod"], key: "b" }],
    });
    assert.deepEqual(res.record, {
      "orbit:review.open-list": [{ modifiers: ["Mod"], key: "r" }],
      "orbit:notify.send-test": [{ modifiers: ["Mod"], key: "b" }],
    });
    assert.deepEqual(res.untranslatable, []);
  });

  it("translates hotkeys, preserves removed defaults, detects merge/target/cross-plugin conflicts, and reports untranslatable commands", () => {
    const source = {
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "orbit-comments:comment-selection": [],
      "orbit-comments:comment-structure": [{ modifiers: ["Mod", "Shift"], key: "k" }],
      "orbit-decisions:insert-decision": [{ modifiers: ["Mod", "Alt"], key: "d" }],
      "orbit-decisions:start-vote": [{ modifiers: ["Mod", "Alt"], key: "v" }],
      "orbit-board:refresh-board": [{ modifiers: ["Mod"], key: "r" }],
      "orbit-projects:refresh": [{ modifiers: ["Mod"], key: "p" }],
      "orbit-identity:unknown-future-cmd": [{ modifiers: ["Alt"], key: "z" }],
      "orbit:inbox.open": [{ modifiers: ["Mod", "Shift"], key: "i" }],
      "orbit-notify:open-inbox": [{ modifiers: ["Mod", "Alt"], key: "i" }],
      "templater-obsidian:insert-templater": [{ modifiers: ["Mod", "Shift"], key: "k" }],
      "dataview:force-refresh": [{ modifiers: ["Alt"], key: "q" }],
    };

    const res = translateHotkeys(source);

    assert.deepEqual(res.next["orbit:board.open"], [{ modifiers: ["Mod", "Shift"], key: "b" }]);
    assert.deepEqual(res.next["orbit:comment.open-new"], []);
    assert.deepEqual(res.next["orbit:decision.create"], [
      { modifiers: ["Mod", "Alt"], key: "d" },
      { modifiers: ["Mod", "Alt"], key: "v" },
    ]);
    assert.deepEqual(res.next["orbit:inbox.open"], [{ modifiers: ["Mod", "Shift"], key: "i" }]);
    assert.deepEqual(res.next["orbit:board.refresh"], [{ modifiers: ["Mod"], key: "r" }]);
    assert.deepEqual(res.next["templater-obsidian:insert-templater"], [{ modifiers: ["Mod", "Shift"], key: "k" }]);
    assert.deepEqual(res.next["dataview:force-refresh"], [{ modifiers: ["Alt"], key: "q" }]);
    assert.equal(res.preservedOtherCount, 2);

    assert.ok(res.conflicts.some(c => c.kind === "merge-conflict" && c.targetId === "orbit:decision.create"));
    assert.ok(res.conflicts.some(c => c.kind === "target-conflict" && c.targetId === "orbit:inbox.open"));
    assert.ok(res.conflicts.some(c => c.kind === "chord-collision" && c.otherCommand === "templater-obsidian:insert-templater"));

    assert.equal(res.untranslatable.length, 2);
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-projects:refresh" && u.fate === "gone"));
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-identity:unknown-future-cmd" && u.fate === "unknown"));
  });


  it("translates exported shortcuts and explicitly reports untranslatable legacy commands", () => {
    const res = translateExportedShortcuts([
      { id: "orbit-board:open-board", source: "commander" },
      { id: "orbit-projects:refresh", source: "commander" },
      { id: "orbit-personal:show-history", source: "quickadd" },
      { id: "app:open-settings", source: "commander" },
    ]);

    assert.equal(res.translated.length, 2);
    assert.equal(res.translated[0]?.id, "orbit:board.open");
    assert.equal(res.translated[1]?.id, "orbit:history.open");
    assert.equal(res.untranslatable.length, 1);
    assert.equal(res.untranslatable[0]?.entry.id, "orbit-projects:refresh");
    assert.equal(res.externalUnchanged.length, 1);
    assert.equal(res.externalUnchanged[0]?.id, "app:open-settings");
  });

  it("omits hotkeys for mapped commands missing from the current build and reports them as unavailable", () => {
    const source = {
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "orbit-sync:sync-now": [{ modifiers: ["Mod", "Alt"], key: "s" }],
      "orbit-personal:show-history": [{ modifiers: ["Mod", "Alt"], key: "h" }],
    };
    const res = translateHotkeys(source, new Set(["orbit:board.open"]));
    assert.deepEqual(res.next["orbit:board.open"], [{ modifiers: ["Mod", "Shift"], key: "b" }]);
    assert.equal(res.next["orbit:sync.run"], undefined);
    assert.equal(res.next["orbit:history.open"], undefined);
    assert.equal(res.untranslatable.length, 2);
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-sync:sync-now" && u.fate === "unavailable" && u.targetId === "orbit:sync.run"));
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-personal:show-history" && u.fate === "unavailable" && u.targetId === "orbit:history.open"));
  });
});

it("a shortcut of dev.23 leads to the command that the register says takes its place", { tags: ["transfer.plugin-takeover"] }, () => {
  const rows = readFileSync(new URL("../../../scripts/settings/commands.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as { readonly id?: string; readonly replaces?: readonly string[] });
  const led = rows.flatMap(({ id, replaces = [] }) => replaces.map(old => {
    const [, plugin, , command] = old.split("/");
    return [old, LEGACY_COMMAND_MAP.get(plugin + ":" + command)?.newFullId, "orbit:" + id] as const;
  }));
  assert.ok(led.length > 100);
  assert.deepEqual(led.filter(([, now, wanted]) => now !== wanted), []);
});
