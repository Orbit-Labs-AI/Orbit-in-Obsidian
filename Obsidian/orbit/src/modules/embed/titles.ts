import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { updateTitles } from "../../contracts/embed.ts";
import type { CheckedNote, NoteFinding, NoteRulesCode } from "../../contracts/lint.ts";
import { Refusal, type Context, type Eye, type Look, type Of, type Speaker, type Stop } from "../../kernel/index.ts";
import { findItemLinks, itemTitle, type FoundItemLink } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { sharedEye, type KnownItems } from "./known.ts";

const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };

function stale({ label, form }: FoundItemLink, title: string): boolean {
  const clean = label.trim();
  return clean !== title && (form === "block" || !/^(?:“|"|see |见)/.test(clean));
}

export function createTitleTools(
  context: Context,
  known: KnownItems,
  getManaged: () => ManagedNotes | undefined,
  isPrivatePath: (path: string, eye: Look) => boolean,
  isPrivatePathAsync: (path: string, eye: Look) => Promise<boolean>,
  watchPrivacy: (listener: () => void) => Stop,
) {
  const update = async (input: Of<typeof updateTitles["input"]>, turn: Eye & Speaker): Promise<Of<typeof updateTitles["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("no-note", NO_NOTE);
    const note = await managed.read({ file: input.file }, turn);
    const allowPrivate = (await isPrivatePathAsync(note.path, turn)) && turn.readPrivate();
    const lookupEye = allowPrivate ? turn : sharedEye(turn);
    const found = findItemLinks(parse(note.text), known.blocks);
    const replacements = new Map<string, string>();

    for (const one of found) {
      if (replacements.has(one.item)) continue;
      const entry = await known.snapshot(one.item, lookupEye);
      if (entry.is === "here") replacements.set(one.item, itemTitle(entry.title));
    }

    let changed = 0;
    await managed.write(
      {
        file: input.file,
        undo: "own step",
        make(now) {
          if (allowPrivate && !isPrivatePath(now.path, turn)) {
            changed = 0;
            return [];
          }
          const links = findItemLinks(parse(now.text), known.blocks);
          const edits: { from: number; to: number; insert: string }[] = [];
          changed = 0;
          for (const one of links) {
            const fresh = replacements.get(one.item);
            if (!fresh || !stale(one, fresh)) continue;
            edits.push({ from: one.from, to: one.to, insert: known.markdown(one.item, fresh, one.form, one.prefix) });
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
      if (!note.text.includes("obsidian://") && !note.text.includes("```orbit")) return [];
      const allowPrivate = Boolean(note.path && (await isPrivatePathAsync(note.path, eye)) && eye.readPrivate());
      const lookupEye = allowPrivate ? eye : sharedEye(eye);
      const found = findItemLinks(parse(note.text), known.blocks);
      const out: NoteFinding[] = [];
      for (const one of found) {
        const entry = await known.snapshot(one.item, lookupEye);
        const fresh = entry.is === "here" && itemTitle(entry.title);
        if (!fresh || !stale(one, fresh)) continue;
        const insert = known.format(one.item, fresh, one.form, one.prefix);
        out.push({
          rule: "embed.stale-title",
          level: "hint",
          from: one.from,
          to: one.to,
          says: typeof insert !== "string" ? insert : {
            zh: `条目“${one.label}”已改名为“${fresh}”。`,
            en: `“${one.label}” was renamed to “${fresh}”.`,
          },
          repairs: typeof insert !== "string" ? [] : [
            {
              says: { zh: `更新为“${fresh}”`, en: `Update to “${fresh}”` },
              changes: [{ from: one.from, to: one.to, insert }],
            },
          ],
        });
      }
      return out;
    },
    changed: tell => watchPrivacy(() => tell(null)),
  };

  void context;
  return { update, lintRule };
}
