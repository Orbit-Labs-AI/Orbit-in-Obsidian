import { namedLinks, updateCard } from "../../contracts/card.ts";
import type { ManagedNotes, NoteChange } from "../../contracts/docmodel.ts";
import { Refusal, type Context, type Of, type Speaker } from "../../kernel/index.ts";
import { protectedLines, readLines } from "../../shared/markdown/link-line.ts";
import { isCard, parseLinkLine, resizeLink, switchLink, type ParsedLink } from "./links.ts";
import type { CardChange } from "./parts.ts";

type Input = Of<typeof updateCard.input>;
type Result = Of<NonNullable<typeof updateCard.output>>;

function refuse(code: "no-link" | "no-card" | "moved" | "titled"): never {
  throw new Refusal(code, updateCard.refuses![code]!);
}

function locate(text: string, { line, url }: Input) {
  const rows = readLines(text), blocked = protectedLines(text, rows.length, rows);
  function match(i: number) {
    const row = rows[i];
    if (!row || blocked[i]) return null;
    const mark = i === 0 && row.text.startsWith("\uFEFF") ? 1 : 0;
    const source = row.text.slice(mark);
    const link = parseLinkLine(source);
    return link && (url === undefined || link.url === url) ? { line: i + 1, from: row.from + mark, source, link } : null;
  }
  let found = match(line - 1);
  if (found) return found;
  if (url === undefined) refuse("no-link");
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i]!.text.includes(url)) continue;
    const candidate = match(i);
    if (!candidate) continue;
    if (found) refuse("moved");
    found = candidate;
  }
  return found ?? refuse("moved");
}

function result(line: number, link: ParsedLink, named: boolean, changed: boolean): Result {
  const card = isCard(link, named);
  return { line, card, width: card ? link.width : null, changed };
}

function plan(text: string, input: Input, named: boolean) {
  const { source, link, from, line } = locate(text, input);
  const before = isCard(link, named);
  const on = input.as === "other" ? !before : input.as ? input.as === "card" : before;
  let next = source;
  if (on !== before) {
    const edit = switchLink(source, on, named) ?? refuse("titled");
    next = source.slice(0, edit.from) + edit.insert + source.slice(edit.to);
  }
  if (input.width !== undefined) {
    if (!on) refuse("no-card");
    if (parseLinkLine(next)?.width !== input.width) {
      const edit = resizeLink(next, input.width) ?? refuse("no-link");
      next = next.slice(0, edit.from) + edit.insert + next.slice(edit.to);
    }
  }
  const after = parseLinkLine(next) ?? refuse("no-link");
  if (after.url !== link.url || isCard(after, named) !== on) refuse("moved");
  const edits: NoteChange[] = next === source ? [] : [{
    from: from + link.start, to: from + link.end, insert: next.slice(after.start, after.end),
  }];
  return { edits, url: link.url, out: result(line, after, named, edits.length > 0) };
}

export const change: CardChange = {
  may: (speaker, at, edit) => speaker.may(updateCard, { ...at, ...edit }),
};

export function cardEditing(context: Context) {
  const door = Promise.withResolvers<ManagedNotes>();
  return {
    give: door.resolve,
    async run(input: Input, turn: Speaker & { readonly key: string }): Promise<Result> {
      const notes = await door.promise;
      let out: Result | undefined, expected = input.url;
      const wrote = await notes.write({
        file: input.path, key: turn.key, undo: "own step",
        make({ text }) {
          const now = plan(text, { ...input, url: expected }, context.setting(namedLinks));
          expected ??= now.url;
          out = now.out;
          return now.edits;
        },
      }, { operation: updateCard, input, turn });
      if (!wrote.saved) throw new Refusal("not-saved", { en: "The note was not saved.", zh: "笔记未保存。" });
      if (out) return out;
      const { text } = await notes.read({ file: input.path }, turn);
      const { link, line } = locate(text, input);
      return result(line, link, context.setting(namedLinks), false);
    },
  };
}
