import type { Name } from "../../kernel/index.ts";
import type { HotkeySpec, HotkeysMap } from "../../contracts/transfer.ts";
import { unpackJson } from "../../shared/packed.ts";
import { isLegacyPluginId } from "./plugins.ts";

export type CommandFate = "mapped" | "menu" | "place" | "gone";

export interface LegacyCommandMapping {
  readonly oldFullId: string;
  readonly plugin: string;
  readonly commandId: string;
  readonly editions: readonly ("team" | "personal")[];
  readonly newFullId: string | null;
  readonly fate: CommandFate;
  readonly name?: Name;
  readonly says?: Name;
}

const PACKED_LEGACY_COMMANDS = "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";
export const LEGACY_COMMAND_ENTRIES: readonly LegacyCommandMapping[] = Object.freeze(unpackJson<LegacyCommandMapping[]>(PACKED_LEGACY_COMMANDS));

export const LEGACY_COMMAND_MAP: ReadonlyMap<string, LegacyCommandMapping> = new Map(
  LEGACY_COMMAND_ENTRIES.map(entry => [entry.oldFullId, entry]),
);

const COMMENT_SELECTION_DEFAULT: readonly HotkeySpec[] = [{ modifiers: ["Mod", "Shift"], key: "m" }];
const COMMENT_STRUCTURE_DEFAULT: readonly HotkeySpec[] = [{ modifiers: ["Mod", "Shift"], key: "k" }];

export const ORBIT_DEFAULT_HOTKEYS: ReadonlyMap<string, readonly HotkeySpec[]> = new Map([
  ["orbit:comment.open-new", COMMENT_SELECTION_DEFAULT],
  ["orbit:comment.create-on-block", COMMENT_STRUCTURE_DEFAULT],
]);

export interface HotkeyConflict {
  readonly kind: "merge-conflict" | "target-conflict" | "chord-collision" | "removed-default-overridden";
  readonly targetId: string;
  readonly sources: readonly string[];
  readonly chord?: string;
  readonly otherCommand?: string;
  readonly message: Name;
}

const MODIFIER_ORDER = ["Mod", "Ctrl", "Meta", "Alt", "Shift"] as const;

export function normalizeChord(spec: HotkeySpec): string {
  const mods = [...new Set(spec.modifiers)].sort((a, b) => {
    const ia = (MODIFIER_ORDER as readonly string[]).indexOf(a);
    const ib = (MODIFIER_ORDER as readonly string[]).indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  return [...mods, spec.key.toLowerCase()].join("+");
}

function dedupeSpecs(specs: readonly HotkeySpec[]): HotkeySpec[] {
  const seen = new Set<string>();
  const out: HotkeySpec[] = [];
  for (const spec of specs) {
    const key = normalizeChord(spec);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ modifiers: [...spec.modifiers], key: spec.key });
  }
  return out;
}

function isLegacyCommandId(fullId: string): boolean {
  const colon = fullId.indexOf(":");
  if (colon <= 0) return false;
  return isLegacyPluginId(fullId.slice(0, colon));
}

export interface ExportedShortcut {
  readonly id: string;
  readonly label?: string;
  readonly source?: string;
  readonly hotkeys?: readonly HotkeySpec[];
}

export interface ExportedShortcutTranslation {
  readonly translated: ReadonlyArray<ExportedShortcut & { readonly from?: string }>;
  readonly untranslatable: ReadonlyArray<{ readonly entry: ExportedShortcut; readonly fate: "menu" | "place" | "gone" | "unknown" | "unavailable"; readonly targetId?: string; readonly says: Name }>;
  readonly externalUnchanged: readonly ExportedShortcut[];
}

export function translateExportedShortcuts(entries: readonly ExportedShortcut[], available?: ReadonlySet<string>): ExportedShortcutTranslation {
  const translated: (ExportedShortcut & { from: string })[] = [], externalUnchanged: ExportedShortcut[] = [];
  const untranslatable: Array<ExportedShortcutTranslation["untranslatable"][number]> = [];
  for (const entry of entries) {
    if (!isLegacyCommandId(entry.id)) {
      externalUnchanged.push(entry);
      continue;
    }
    const mapping = LEGACY_COMMAND_MAP.get(entry.id);
    if (mapping?.newFullId && mapping.fate === "mapped") {
      if (available && !available.has(mapping.newFullId)) {
        untranslatable.push({
          entry,
          fate: "unavailable",
          targetId: mapping.newFullId,
          says: {
            zh: "此版本尚未提供对应命令，待该命令可用时会自动迁入。",
            en: "This build does not have this command yet; it will be carried over when available.",
          },
        });
      } else {
        translated.push({ ...entry, id: mapping.newFullId, from: entry.id });
      }
    } else untranslatable.push({
      entry, fate: mapping && mapping.fate !== "mapped" ? mapping.fate : "unknown",
      says: mapping?.says ?? { zh: "没有对应的新命令。", en: "No matching command." },
    });
  }
  return { translated, untranslatable, externalUnchanged };
}

export function translateHotkeys(source: HotkeysMap, available?: ReadonlySet<string>) {
  const entries = Object.entries(source).map(([id, hotkeys]) => ({ id, hotkeys }));
  const { translated, untranslatable, externalUnchanged } = translateExportedShortcuts(entries, available);
  const others = externalUnchanged.filter(item => !item.id.startsWith("orbit:"));
  const record: Record<string, readonly HotkeySpec[]> = {}, conflicts: HotkeyConflict[] = [];
  for (const [targetId, items] of Object.entries(Object.groupBy(translated, item => item.id))) {
    if (!items) continue;
    const sources = items.map(item => item.from!);
    const bindings = items.map(item => item.hotkeys!);
    const combined = dedupeSpecs(bindings.flat());
    if (Object.hasOwn(source, targetId)) {
      if (JSON.stringify(source[targetId]) !== JSON.stringify(combined)) conflicts.push({
        kind: "target-conflict", targetId, sources,
        message: { zh: "将保留新版已有的快捷键。", en: "Existing Orbit shortcuts will be kept." },
      });
      continue;
    }
    if (new Set(bindings.filter(keys => keys.length).map(keys => keys.map(normalizeChord).join(","))).size > 1) conflicts.push({
      kind: "merge-conflict", targetId, sources,
      message: { zh: "不同的快捷键将合并保留。", en: "The shortcuts will be combined." },
    });
    if (combined.length && bindings.some(keys => !keys.length)) conflicts.push({
      kind: "removed-default-overridden", targetId, sources,
      message: { zh: "将优先使用自定义快捷键。", en: "Custom shortcuts will take precedence over a removed default." },
    });
    record[targetId] = combined;
  }
  const next = { ...source, ...record };
  const chords = new Map<string, Set<string>>();
  for (const other of others) for (const key of other.hotkeys!) {
    const chord = normalizeChord(key);
    const set = chords.get(chord) ?? new Set<string>();
    set.add(other.id);
    chords.set(chord, set);
  }
  for (const [targetId, keys] of Object.entries({ ...Object.fromEntries(ORBIT_DEFAULT_HOTKEYS), ...next })) {
    if (!targetId.startsWith("orbit:")) continue;
    for (const chord of keys.map(normalizeChord)) {
      for (const other of chords.get(chord) ?? []) conflicts.push({
        kind: "chord-collision", targetId, sources: [], chord, otherCommand: other,
        message: { zh: chord + " 也用于 " + other, en: chord + " is also used by " + other },
      });
    }
  }
  return {
    next, record, conflicts, preservedOtherCount: others.length,
    untranslatable: untranslatable.map(({ entry, fate, targetId, says }) => ({ oldFullId: entry.id, hotkeys: entry.hotkeys!, fate, ...(targetId ? { targetId } : {}), says })),
  };
}
