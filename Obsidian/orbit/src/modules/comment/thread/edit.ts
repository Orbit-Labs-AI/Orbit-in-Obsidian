import {
  comments, draftOf, listWordings, updateComment, visibleComment, type Comment, type CommentKey, type Said,
} from "../../../contracts/comment.ts";
import {
  deleteDraft, draftKeyToId, drafts, editorModule, setDraft, type ComposerOptions, type DraftBase,
} from "../../../contracts/editor.ts";
import { namesOf } from "../../../contracts/mention.ts";
import { Refusal, type Of, type Rec, type Revision } from "../../../kernel/index.ts";
import { diffHunks } from "../../../shared/hunks.ts";
import { pickStands } from "../../../shared/pick.ts";
import { asWritten, Button, h, Native, sentence, state, Time, toast, type Life } from "../../../ui/index.ts";
import { checkEditRight } from "../rules.ts";
import { reasonOf, words } from "../window/words.ts";
import type { PartGround, PartOf } from "./part.ts";

const baseOf = (row: Comment): DraftBase => ({ revision: row.$.revision, text: row.said.text });

function keptNames(before: Said, text: string, picked: Said["names"]): Said["names"] {
  if (!before.names.length) return picked;
  const changes = diffHunks(before.text, text);
  const doc = { length: text.length, sliceString: text.slice.bind(text) };
  const kept = before.names.flatMap(name => {
    let offset = 0;
    for (const change of changes) {
      if (change.from >= name.to) break;
      if (change.to > name.from) return [];
      offset += change.insert.length - (change.to - change.from);
    }
    const from = name.from + offset, to = name.to + offset;
    if (!pickStands(doc, { from, to, text: before.text.slice(name.from, name.to) })) return [];
    return picked.some(pick => pick.from < to && pick.to > from) ? [] : [{ ...name, from, to }];
  });
  return [...kept, ...picked].sort((a, b) => a.from - b.from);
}

function saveEdit(at: PartGround, row: Comment): ComposerOptions["send"] {
  const { stay } = at;
  return async (text, { base, picks, key }) => {
    const current = () => visibleComment(stay, row.comment);
    const seen = current();
    if (!base || !seen || at.closed.peek()) return { failed: stay.say(listWordings.refuses.missing) };
    try {
      const names = keptNames(seen.said, text, await namesOf(picks, at.around.fileOf));
      await stay.call(updateComment, { comment: row.comment, text, names }, { key, expect: base.revision as Revision });
      const saved = current();
      return { done: true, ...(saved && { base: baseOf(saved) }) };
    } catch (error) {
      if (error instanceof Refusal && error.code === "changed") {
        const latest = current();
        if (latest && !at.closed.peek()) return { changed: baseOf(latest) };
      }
      return { failed: stay.say(reasonOf(error)) };
    }
  };
}

type EditDraft = Rec<typeof drafts>;

async function discard(at: PartGround, draft: EditDraft) {
  const { stay } = at;
  const { key, module, parts, preview, picks, lapsed, base, sending, question, at: written } = draft;
  const { text } = await stay.text(drafts, key, "text");
  await stay.call(deleteDraft, { draft: key }, { expect: draft.$.revision });
  toast(at.ground, {
    key: "comment-edit:" + key,
    text: words.discardedEdit,
    action: {
      label: words.undo,
      onPress: () => at.attempt(() => stay.call(setDraft, {
        draft: key, module, parts, preview, text, picks, onlyNew: true,
        ...lapsed && { lapsed }, ...base && { base }, ...sending && { sending }, ...question && { question }, ...written && { at: written },
      })),
    },
  });
}

type History = Of<typeof listWordings.output> & { readonly comment: CommentKey; readonly revision: Revision };

export const editPart: PartOf = at => {
  const { stay } = at;
  const editing = state<CommentKey | null>(null);
  const history = state<History | null>(null);
  const saved = state<ReadonlyMap<string, EditDraft>>(new Map());
  if (stay.isOn(editorModule)) at.life.own(stay.live(drafts, {
    where: ({ key, module, parts }: EditDraft) => module === "comment" && !!parts[3] && key === draftKeyToId(draftOf(stay.me, { edit: parts[3] })),
  }, rows => { saved.value = new Map(rows.map(row => [row.parts[3]!, row])); }));

  const wrote = (row: Comment) => stay.wrote(comments, row.comment, "said");
  const editable = (row: Comment) => !at.closed.value && !checkEditRight(row, wrote(row), stay.by, at.credit.value);
  const showing = (row: Comment) => history.value?.comment === row.comment && history.value.revision === row.$.revision ? history.value : null;
  const earlier = (row: Comment, previous?: History) => at.attempt(async () => {
    const { out } = await stay.call(listWordings, {
      comment: row.comment, most: 5, ...previous?.more && { after: previous.more },
    });
    if (at.life.ended || stay.get(comments, row.comment)?.$.revision !== row.$.revision) return;
    const wordings = previous ? [...previous.wordings, ...out.wordings]
      : out.wordings[0]?.text === row.said.text ? out.wordings.slice(1) : out.wordings;
    history.value = { comment: row.comment, revision: row.$.revision, more: out.more, wordings };
  });

  return {
    acts(row) {
      if (!editable(row) || editing.value === row.comment) return [];
      const draft = saved.value.get(row.comment);
      return [{
        id: "edit", icon: "pencil", label: draft ? words.resumeEdit : words.edit,
        onPress: () => { history.value = null; editing.value = row.comment; },
      }, ...draft ? [{
        id: "discard-edit", icon: "trash-2", label: words.discardEdit,
        onPress: () => at.attempt(() => discard(at, draft)),
      }] : []];
    },
    body(row) {
      if (editing.value !== row.comment || !editable(row)) return null;
      return {
        key: "edit:" + row.comment,
        draw(element, own) {
          const close = () => {
            if (editing.peek() !== row.comment) return;
            if (element.contains(element.ownerDocument.activeElement)) element.closest<HTMLElement>("[data-entry]")?.focus({ preventScroll: true });
            editing.value = null;
          };
          const box = at.fields(own).composer(element, {
            shape: "short", note: at.notePath, draft: draftOf(stay.me, { edit: row.comment }), base: baseOf(row),
            get label() { return words.editLabel[at.host.language.peek() === "zh" ? 0 : 1]; },
            get sendLabel() { return words.save[at.host.language.peek() === "zh" ? 0 : 1]; },
            sendTone: "quiet", send: saveEdit(at, row), onCancel: close, onEscape: close,
          });
          own.on(element as EventTarget, "orbit-sent", close);
          own.frame(() => box.field.focus("end"));
        },
      };
    },
    notes(row) {
      const last = wrote(row);
      if (!last || last.act === row.$.made.act) return [];
      return [{
        id: "edited", words: words.edited,
        onPress: () => { if (showing(row)) history.value = null; else return earlier(row); },
      }];
    },
    beneath(row) {
      const open = showing(row);
      if (!open) return null;
      return [
        ...open.wordings.map(({ by, at: when, text }, index) => [
          sentence(["之前的版本 · {who} {when}", "Earlier · {who} {when}"], {
            who: by?.name ? asWritten(by.name) : words.somebody, when: when ? h(Time, { at: when }) : null,
          }, "side"),
          h(Native, { key: row.$.revision + ":" + index, mount: (el: HTMLElement, own: Life) => {
            at.fields(own).show(el, { text, shape: "short", note: at.notePath });
          } }),
        ]),
        Boolean(open.more) && h(Button, { label: words.earlier, onPress: () => earlier(row, open) }),
      ];
    },
  };
};
