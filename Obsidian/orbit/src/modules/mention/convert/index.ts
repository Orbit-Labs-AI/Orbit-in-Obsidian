import { anchors, createAnchor, type Anchors } from "../../../contracts/anchor.ts";
import { updateEntries } from "../../../contracts/inbox.ts";
import { convertDialog, convertMention, mentionLinkKey, mentionLinks, type mentionModule } from "../../../contracts/mention.ts";
import { taskFromMention, tasks, updateTask, type TaskKey } from "../../../contracts/task.ts";
import { Refusal, type Context, type Implementation, type Of } from "../../../kernel/index.ts";
import { closed } from "../../../shared/tasks.ts";
import { screens } from "../../../ui/index.ts";
import type { Places } from "../places/index.ts";

type Pin = Awaited<ReturnType<Anchors["read"]>>;
type Request = Of<typeof convertMention.input>;
type Ops = Pick<Implementation<typeof mentionModule>["operations"], "convertMention" | "unlinkMention" | "openConvert">;

const markRead = ({ reminder }: Request) => reminder ? {
  operation: updateEntries,
  input: { entries: [reminder], set: { read: true } },
} : undefined;

function refuse(reason: "other-person" | "not-found" | "changed" | "duplicate"): never {
  throw new Refusal(reason, convertMention.refuses[reason]);
}

export function conversion(context: Context, places?: Places): Ops {
  let read: Anchors | undefined;
  context.items(anchors, ([item]) => { read = item?.code; });
  return {
    openConvert(input) { return context.use(screens).open(convertDialog, input); },
    convertMention: {
      prepare: markRead,
      async look(input, eye) {
        if (input.person && input.person !== eye.by.person) refuse("other-person");
        if (!input.source.trim() || !input.words.trim()) refuse("changed");
        const prior = eye.get(mentionLinks, mentionLinkKey(input.source, eye.by.person));
        if (prior?.task && eye.get(tasks, prior.task)) return null;
        if (!input.file) {
          if (input.source.startsWith("mention:")) refuse("changed");
          return null;
        }
        const pin = read && await places?.evidence(input.file, input.source, input.words, eye, read);
        if (!pin) refuse("changed");
        return pin;
      },
      do(tx, input: Request, pin: Pin | null) {
        const { mode, source, file, words } = input, person = tx.by.person;
        const link = mentionLinkKey(source, person), previous = tx.visible.get(mentionLinks, link);
        const mark = () => {
          const read = markRead(input);
          if (read) tx.do(read.operation, read.input);
        };
        if (previous) {
          if (previous.person !== person || previous.source !== source || previous.file !== (file ?? null)) refuse("other-person");
          if (previous.task && tx.visible.get(tasks, previous.task)) {
            if (mode.kind === "link" && previous.task !== mode.task) refuse("duplicate");
            mark();
            return { link, task: previous.task, reused: true, pinned: !!previous.anchor };
          }
          tx.expect(previous.$.revision);
        }
        if (file && !pin) refuse("changed");
        let task: TaskKey, reused = false;
        if (mode.kind === "link") {
          const row = tx.visible.get(tasks, mode.task);
          if (!row || row.$.private || closed(row) || row.archived) refuse("not-found");
          if (row.$.revision !== mode.expect) refuse("changed");
          tx.expect(mode.expect);
          task = row.key;
          tx.do(updateTask, { tasks: [task], set: { files: { add: file ? [file] : [] } } });
        } else {
          const { kind: _, ...draft } = mode;
          ({ task, reused } = taskFromMention(tx, source, { ...draft, ...file && { files: [file] } }));
        }
        const anchor = pin ? tx.do(createAnchor, pin).anchor : null;
        if (previous) tx.change(mentionLinks, link, { task, anchor, words });
        else tx.create(mentionLinks, { source, person, task, words, anchor, file: file ?? null }, { key: link });
        mark();
        return { link, task, reused, pinned: !!anchor };
      },
    },
    unlinkMention(tx, { link }) {
      const row = tx.visible.get(mentionLinks, link);
      if (!row || row.person !== tx.by.person) refuse("other-person");
      if (row.task || row.anchor || row.words) tx.change(mentionLinks, link, { task: null, anchor: null, words: "" });
    },
  };
}
