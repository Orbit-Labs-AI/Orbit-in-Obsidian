import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { updateTitles } from "../../contracts/embed.ts";
import type { CheckedNote, NoteFinding, NoteRulesCode } from "../../contracts/lint.ts";
import { Refusal, type Context, type Eye, type Of, type Speaker } from "../../kernel/index.ts";
import { findItemLinks, writeItemMarkdown } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { KnownItems } from "./known.ts";

const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };

function isCustomLabel(label: string, currentTitle: string): boolean {
  const clean = label.trim();
  if (!clean) return false;
  if (clean === currentTitle.trim()) return false;
  return clean.startsWith("“") || clean.startsWith('"') || clean.startsWith("see ") || clean.startsWith("见");
}

export function createTitleTools(context: Context, known: KnownItems, getManaged: () => ManagedNotes | undefined) {
  const update = async (input: Of<typeof updateTitles["input"]>, turn: Eye & Speaker): Promise<Of<typeof updateTitles["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("no-note", NO_NOTE);
    const note = await managed.read({ file: input.file }, turn);
    const found = findItemLinks(parse(note.text));
    const replacements = new Map<string, string>();

    for (const one of found) {
      if (one.form === "block") continue;
      if (replacements.has(one.item)) continue;
      const entry = await known.snapshot(one.item, turn);
      if (entry.is === "here" && entry.title.trim()) {
        replacements.set(one.item, entry.title.trim());
      }
    }

    let changed = 0;
    await managed.write(
      {
        file: input.file,
        undo: "own step",
        make(now) {
          const links = findItemLinks(parse(now.text));
          const edits: { from: number; to: number; insert: string }[] = [];
          changed = 0;
          for (const one of links) {
            if (one.form === "block") continue;
            const fresh = replacements.get(one.item);
            if (!fresh || one.label.trim() === fresh || isCustomLabel(one.label, fresh)) continue;
            edits.push({ from: one.from, to: one.to, insert: writeItemMarkdown(one.item, fresh, one.form) });
            changed++;
          }
          return edits;
        },
      },
      { operation: updateTitles, input, turn },
    );

    return { changed };
  };

  const lintRule: NoteRulesCode = {
    async check(note: CheckedNote, eye: Eye): Promise<readonly NoteFinding[]> {
      if (!note.text.includes("obsidian://")) return [];
      const found = findItemLinks(parse(note.text));
      const out: NoteFinding[] = [];
      for (const one of found) {
        if (one.form === "block") continue;
        const entry = await known.snapshot(one.item, eye);
        if (entry.is !== "here" || !entry.title.trim()) continue;
        const fresh = entry.title.trim();
        if (one.label.trim() === fresh || isCustomLabel(one.label, fresh)) continue;
        out.push({
          rule: "embed.stale-title",
          level: "hint",
          from: one.from,
          to: one.to,
          says: {
            zh: `条目“${one.label}”已改名为“${fresh}”。`,
            en: `“${one.label}” was renamed to “${fresh}”.`,
          },
          repairs: [
            {
              says: { zh: `更新为“${fresh}”`, en: `Update to “${fresh}”` },
              changes: [{ from: one.from, to: one.to, insert: writeItemMarkdown(one.item, fresh, one.form) }],
            },
          ],
        });
      }
      return out;
    },
  };

  void context;
  return { update, lintRule };
}
