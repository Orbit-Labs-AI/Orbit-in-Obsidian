import { getBlocks, type ManagedNotes } from "../../contracts/docmodel.ts";
import { registeredFiles, registerChanged } from "../../contracts/document.ts";
import { pageChanged } from "../../contracts/services.ts";
import { createTask, tasks, type FileKey, type taskModule } from "../../contracts/task.ts";
import { makeNoteTask, updateCheckbox, type listCheckboxes } from "../../contracts/task-notes.ts";
import { filesChanged, Refusal, rereading, type Eye, type Implementation, type Of, type Rec, type Speaker } from "../../kernel/index.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
import { minimalChange } from "../../shared/markdown/tree.ts";
import { readNote } from "./old/note.ts";
import { boxes, change, different, flipped, hasSigns, plain } from "./checkbox.ts";
import { path as readable } from "./readable.ts";
import { requireResolved, type Work } from "./work.ts";

type Actions = Pick<Implementation<typeof taskModule>["operations"], "makeNoteTask" | "checkboxes" | "listCheckboxes" | "updateCheckbox">;
type Row = Of<typeof listCheckboxes.output>["rows"][number];
type Turn = Speaker & Eye;

export const changedNote = () => new Refusal("changed", makeNoteTask.refuses!.changed!);

export function peopleOfNote(path: string, text: string) {
  const read = readNote(path, text, "team"), first = read.tasks[0];
  if (first?.kind !== "document" || read.tasks.length !== 1 || read.remarks.some(one => one.is === "damaged" || one.field === "permission" || one.field === "assignees")) throw different();
  return { title: first.title, assignees: first.assignees.map(login => ({ to: "person" as const, person: "gh-" + login })) };
}

export function notebook(work: Work, open: () => Promise<ManagedNotes>): Actions & { forget(file: FileKey): void } {
  const { context } = work;
  let registered: readonly Rec<typeof registeredFiles>[] = [], ready: Promise<void> | undefined;
  const list = () => ready ??= new Promise<void>(resolve => {
    context.defer(context.live(registeredFiles, {
      where: row => !row.gone && !row.sameAs && row.path !== readable && /\.md$/i.test(row.path),
      order: (a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0,
    }, rows => { registered = rows; resolve(); }));
  });
  const cache = new Map<FileKey, readonly Row[]>();
  let generation = 0, weight = 0;
  const size = (rows: readonly Row[]) => rows.reduce((count, row) => count + 150 + row.title.length + row.names.join("").length, 0);
  function forget(key?: FileKey) {
    generation++;
    if (key && cache.has(key)) { weight -= size(cache.get(key)!); cache.delete(key); }
  }
  context.hear(pageChanged, ({ path }) => forget(work.register?.keyOf(path, context)));
  context.hear(filesChanged, ({ files }) => { for (const { path } of files) forget(work.register?.keyOf(path, context)); });
  context.hear(registerChanged, ({ keys }) => { for (const file of keys) forget(file); });
  const forgetAll = () => { generation++; cache.clear(); weight = 0; };
  context.defer(context.rights(forgetAll));
  context.hear(rereading, forgetAll);

  async function rows(file: FileKey, turn: Turn, marked?: boolean, fresh = false) {
    const share = !turn.by.agent && turn.by.person === context.me && turn.may(getBlocks, { file }).yes;
    let entries = share && !fresh ? cache.get(file) : undefined;
    if (!entries) {
      const started = generation;
      const page = await (await open()).read({ file }, turn);
      entries = boxes(page.text).filter(box => !box.task).map(box => {
        const { at, from, title, ticked, repeats, names, priority, due, parent } = box;
        return { file, at, position: from, flipped: flipped(box), title, ticked, repeats, names, priority, due, parent };
      });
      if (share && started === generation && entries.length <= 1_000) {
        const cost = size(entries);
        forget(file);
        while (cache.size && (cache.size >= 2_000 || weight + cost > 2_000_000)) forget(cache.keys().next().value);
        if (cost <= 2_000_000) { cache.set(file, entries); weight += cost; }
      }
    }
    const scope = work.homeScope(file, turn)?.scope;
    const note = work.noteTask(turn, file, scope === "shared" ? "shared" : undefined)?.key ?? null;
    const agents = context.workspace.kind === "solo" ? await work.agents() : null;
    return entries.map(entry => {
      const parent = entry.parent ? (() => { const row = turn.get(tasks, entry.parent); return row && !(scope === "shared" && row.$.private) ? entry.parent : null; })() : note;
      return { ...entry, names: agents ? agents(entry.names).map(one => one.agent) : entry.names, parent };
    }).filter(entry => !marked || hasSigns(entry));
  }
  return {
    forget,
    makeNoteTask: { async run(request, turn) {
      const { file, since } = request;
      const checkVersion = (version: string) => {
        if (since !== undefined && since !== version) throw changedNote();
      };
      const notes = await open(), page = await notes.read({ file }, turn);
      checkVersion(page.version);
      requireResolved(page.text);
      const target = work.requireScope(file, turn);
      const mine = target.scope === "private";
      const existing = work.noteTask(turn, target.file, target.scope);
      if (existing) return { task: existing.key };
      const head = editYaml(page.text, []);
      if (!head.ok || page.path === readable) throw different();
      const given = head.keys.some(key => key.trim().toLowerCase() === "orbit_kind");
      const marked = given ? head : editYaml(page.text, [{ kind: "set", key: "orbit_kind", value: "document-task",
        ...(head.keys[0] && { before: head.keys[0] }) }]);
      if (!marked.ok) throw different();
      const next = marked.text;
      const first = peopleOfNote(page.path, next);
      const input = {
        title: first.title, ...(mine && { private: true }), home: { file: target.file, as: "note" as const, at: "", words: first.title },
        assignees: context.workspace.kind === "team" ? first.assignees : (await work.agents())(first.assignees.map(one => one.person.slice(3))),
      };
      await turn.call(createTask, input, { dry: true });
      if (marked.changed) await notes.write({
        file, key: turn.key, undo: "own step",
        make({ text, version }) {
          checkVersion(version);
          const now = work.requireScope(file, turn, target.scope);
          if (now.file !== target.file || text !== page.text) throw changedNote();
          return [minimalChange(text, next)];
        },
      }, { operation: makeNoteTask, input: request, turn });
      const now = work.requireScope(file, turn, target.scope);
      if (now.file !== target.file) throw different();
      const { out } = await turn.call(createTask, input, { key: "document-task:" + target.file });
      return { task: out.tasks[0]! };
    } },
    checkboxes: { async run({ file, marked, after = 0 }, turn) {
      const all = await rows(file, turn, marked, true);
      const page = all.slice(after, after + 100).map(({ file: _, ...row }) => row);
      return { rows: page, more: after + page.length < all.length ? after + page.length : null };
    } },
    listCheckboxes: { async run({ marked, after }, turn) {
      await open();
      await list();
      const sharedOnly = context.look(turn).sharedAnswer || turn.by.agent !== undefined || turn.by.person !== context.me;
      const files = sharedOnly ? registered.filter(row => !row.$.private) : registered, page: Row[] = [];
      const [key, at] = after?.split("/") ?? [];
      let pos = 0, end = files.length, offset = Number(at ?? 0);
      if (key) {
        while (pos < end) {
          const middle = (pos + end) >>> 1;
          if (files[middle]!.file < key) pos = middle + 1;
          else end = middle;
        }
        if (files[pos]?.file !== key) throw different();
      }
      if (after && (!key || !at || after !== key + "/" + offset || !Number.isSafeInteger(offset) || offset < 0)) throw different();
      const last = Math.min(pos + 20, files.length);
      while (pos < last && page.length < 100) {
        const { file } = files[pos]!;
        if (turn.get(registeredFiles, file) && work.register?.canonical(file, turn) === file && work.register?.about(file, turn).is === "here") {
          const found = await rows(file, turn, marked);
          const picked = found.slice(offset, offset + 100 - page.length);
          page.push(...picked);
          if (offset + picked.length < found.length) { offset += picked.length; break; }
        }
        offset = 0;
        pos++;
      }
      return { rows: page, more: pos < files.length ? files[pos]!.file + "/" + offset : null, read: pos, notes: files.length };
    } },
    updateCheckbox: { async run(input, turn) {
      const { file, at, words, ticked } = input;
      await (await open()).write({
        file, key: turn.key, undo: "own step",
        make: ({ text }) => change(plain(text, at, input.position), ticked, words),
      }, { operation: updateCheckbox, input, turn });
      forget(file);
    } },
  };
}
