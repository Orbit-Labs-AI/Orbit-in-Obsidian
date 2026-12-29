import { askToEdit, editRequests, refusals, updateRule, type HeldBack } from "../../contracts/access.ts";
import { ensureFile } from "../../contracts/document.ts";
import { createTask, limits, tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Context, type Files, type Of, type Tx } from "../../kernel/index.ts";
import { cleaned, folderKey } from "../../shared/home.ts";
import type { Places } from "./places.ts";

export function askToEditHere(context: Context, here: Places, vault: Files | undefined, held?: ReadonlyMap<string, HeldBack>) {
  return (tx: Tx, { paths, why }: Of<typeof askToEdit.input>) => {
    const created: TaskKey[] = [], open: TaskKey[] = [], seen = new Set<string>();
    for (const input of paths) {
      const at = here.placed(input);
      if (at === "outside" || at === "not-ready") throw new Refusal(at, refusals[at]);
      const note = vault?.get(cleaned(at));
      const hold = held?.get(at);
      if (!note && !hold) throw new Refusal("no-file", updateRule.refuses!["no-file"]!);
      const path = note?.path ?? at, folder = note?.folder ?? false;
      const verdict = here.reads.may({ does: "edit", path }, tx.by);
      const reason = verdict.yes ? verdict.reminds ?? hold : verdict;
      if (!reason) throw new Refusal("may-already", askToEdit.refuses["may-already"]);
      if (reason.code !== "in-charge" && reason.code !== "nobody") throw new Refusal(reason.code, reason.says);
      if (here.scope(path, folder) !== "shared") throw new Refusal("private", ensureFile.refuses!.private!);
      const person = reason.ask[0];
      if (!person) throw new Refusal("nobody", askToEdit.refuses.nobody);
      const file = folder || !note ? null : tx.do(ensureFile, { path }).file;
      const token = digest(JSON.stringify([tx.by.person, file ?? folderKey(path)]));
      if (seen.has(token)) continue;
      seen.add(token);
      let n = 0, request = `edit-request:${token}` as const;
      while (tx.fate(editRequests, request) === "deleted") request = `edit-request:${token}-${++n}`;
      const prior = tx.get(editRequests, request);
      if (prior) {
        if (!prior.task) throw new Refusal("not-ready", refusals["not-ready"]);
        const row = tx.visible.get(tasks, prior.task);
        if (!row && tx.visible.fate(tasks, prior.task) !== "deleted") throw new Refusal("not-ready", refusals["not-ready"]);
        if (row && !row.archived && row.status !== "done" && row.status !== "canceled") {
          open.push(row.key);
          continue;
        }
      }
      const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
      const title = context.say({ zh: "申请修改“{name}”", en: "Request to edit “{name}”" }, { name });
      const [task] = tx.do(createTask, {
        title: Array.from(title).slice(0, limits.title).join(""),
        description: [path, why?.trim()].filter(Boolean).join("\n\n"),
        assignees: [{ to: "person", person }], files: file ? [file] : [],
      }).tasks;
      if (!task) throw new Refusal("not-ready", refusals["not-ready"]);
      if (prior) tx.change(editRequests, request, { task });
      else tx.create(editRequests, { task }, { key: request });
      created.push(task);
    }
    return { tasks: created, open };
  };
}
