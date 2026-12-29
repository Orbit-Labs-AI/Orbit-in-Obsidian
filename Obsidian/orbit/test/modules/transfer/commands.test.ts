import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import type { Way } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import {
  LEGACY_COMMAND_ENTRIES, LEGACY_COMMAND_MAP, restoreHotkeys, translateExportedShortcuts, translateHotkeys,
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
    assert.equal(splitHistory?.newFullId, null);
    assert.equal(splitHistory?.fate, "place");
  });

  it("translates hotkeys, preserves removed defaults, detects merge/target/cross-plugin conflicts, and reports untranslatable commands", () => {
    const source = {
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "orbit-comments:comment-selection": [],
      "orbit-comments:comment-structure": [{ modifiers: ["Mod", "Shift"], key: "k" }],
      "orbit-decisions:insert-decision": [{ modifiers: ["Mod", "Alt"], key: "d" }],
      "orbit-decisions:start-vote": [{ modifiers: ["Mod", "Alt"], key: "v" }],
      "orbit-board:refresh-board": [{ modifiers: ["Mod"], key: "r" }],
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
    assert.deepEqual(res.next["templater-obsidian:insert-templater"], [{ modifiers: ["Mod", "Shift"], key: "k" }]);
    assert.deepEqual(res.next["dataview:force-refresh"], [{ modifiers: ["Alt"], key: "q" }]);
    assert.equal(res.preservedOtherCount, 2);

    assert.ok(res.conflicts.some(c => c.kind === "merge-conflict" && c.targetId === "orbit:decision.create"));
    assert.ok(res.conflicts.some(c => c.kind === "target-conflict" && c.targetId === "orbit:inbox.open"));
    assert.ok(res.conflicts.some(c => c.kind === "chord-collision" && c.otherCommand === "templater-obsidian:insert-templater"));

    assert.equal(res.untranslatable.length, 2);
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-board:refresh-board" && u.fate === "gone"));
    assert.ok(res.untranslatable.some(u => u.oldFullId === "orbit-identity:unknown-future-cmd" && u.fate === "unknown"));
  });

  it("handback removes only unchanged Orbit additions, not edits made in either edition during the week", () => {
    const initial = {
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "orbit-comments:comment-selection": [],
      "orbit-decisions:insert-decision": [{ modifiers: ["Mod", "Alt"], key: "d" }],
      "orbit-decisions:start-vote": [{ modifiers: ["Mod", "Alt"], key: "v" }],
      "templater-obsidian:insert-templater": [{ modifiers: ["Alt"], key: "e" }],
    };

    const translated = translateHotkeys(initial);
    const afterOneWeek = {
      ...translated.next,
      "orbit-board:open-board": [{ modifiers: ["Alt"], key: "x" }],
      "orbit:board.open": [{ modifiers: ["Mod", "Alt"], key: "b" }],
      "orbit:decision.create": [{ modifiers: ["Mod", "Shift"], key: "d" }],
      "quickadd:run-macro": [{ modifiers: ["Ctrl", "Shift"], key: "q" }],
    };

    const restored = restoreHotkeys(afterOneWeek, translated.record);
    assert.deepEqual(restored.next["orbit-board:open-board"], [{ modifiers: ["Alt"], key: "x" }]);
    assert.deepEqual(restored.next["orbit-comments:comment-selection"], []);
    assert.deepEqual(restored.next["orbit-decisions:insert-decision"], [{ modifiers: ["Mod", "Alt"], key: "d" }]);
    assert.deepEqual(restored.next["orbit-decisions:start-vote"], [{ modifiers: ["Mod", "Alt"], key: "v" }]);
    assert.deepEqual(restored.next["templater-obsidian:insert-templater"], [{ modifiers: ["Alt"], key: "e" }]);
    assert.deepEqual(restored.next["quickadd:run-macro"], [{ modifiers: ["Ctrl", "Shift"], key: "q" }]);
    assert.deepEqual(restored.next["orbit:board.open"], afterOneWeek["orbit:board.open"]);
    assert.deepEqual(restored.next["orbit:decision.create"], afterOneWeek["orbit:decision.create"]);
    assert.equal(restored.next["orbit:comment.open-new"], undefined);
  });

  it("translates exported shortcuts and explicitly reports untranslatable legacy commands", () => {
    const res = translateExportedShortcuts([
      { id: "orbit-board:open-board", source: "commander" },
      { id: "orbit-split-explorer:show-history", source: "commander" },
      { id: "orbit-personal:show-history", source: "quickadd" },
      { id: "app:open-settings", source: "commander" },
    ]);

    assert.equal(res.translated.length, 2);
    assert.equal(res.translated[0]?.id, "orbit:board.open");
    assert.equal(res.translated[1]?.id, "orbit:history.open");
    assert.equal(res.untranslatable.length, 1);
    assert.equal(res.untranslatable[0]?.entry.id, "orbit-split-explorer:show-history");
    assert.equal(res.externalUnchanged.length, 1);
    assert.equal(res.externalUnchanged[0]?.id, "app:open-settings");
  });
});

it("a shortcut of dev.23 leads to the command that takes its place", { tags: ["comment.side-view", "comment.write"] }, () => {
  const given = modules.flatMap(({ of }) => (of.gives ?? []).flatMap(one => "kind" in one && one.kind === "command" ? [one] : []));
  const led = given.filter(({ id }) => id.startsWith("comment.")).flatMap(({ id, data }) => ((data as Way).replaces ?? []).map(old => {
    const [, plugin, , command] = old.split("/");
    return [old, LEGACY_COMMAND_MAP.get(plugin + ":" + command)?.newFullId, "orbit:" + id] as const;
  }));
  assert.ok(led.length > 5);
  assert.deepEqual(led.filter(([, now, wanted]) => now !== wanted), []);
});
