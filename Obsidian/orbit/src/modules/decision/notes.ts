import {
  copyDecision, createDecision, decisions, getDecision, placeDecision, quickDecision, undoPlacement,
  type decisionModule, type DecisionKey, type NoteOperation,
} from "../../contracts/decision.ts";
import { openNew } from "../../contracts/detail.ts";
import type { ManagedWork, NoteChange, NoteText } from "../../contracts/docmodel.ts";
import { ensureFile, type FileKey } from "../../contracts/document.ts";
import { projectModule, projects } from "../../contracts/project.ts";
import { clipboard } from "../../contracts/services.ts";
import { tasks } from "../../contracts/task.ts";
import { digest, Refusal, undo, type ActId, type By, type Context, type Eye, type Implementation, type Speaker } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { screens, toast } from "../../ui/index.ts";
import { blockText, insertBlock, listSelection, replaceSelection, requestAt } from "./placement.ts";
import { DecisionNotes } from "./places.ts";
import { quickForm } from "./quick.ts";

type Operations = Pick<Implementation<typeof decisionModule>["operations"], NoteOperation>;
type Turn = Eye & Speaker & { readonly key: string };
type Point = { readonly path?: string; readonly since?: string; readonly at?: number; readonly end?: number; readonly file?: FileKey };
type Back = { readonly by: By; readonly file: FileKey; readonly version: string; readonly reverse: NoteChange; readonly acts: readonly ActId[]; readonly decision: DecisionKey; readonly revision: string };
const changed = () => new Refusal("changed", { en: "The note or decision has changed. Nothing was replaced.", zh: "笔记或决策有修改，这次没有替换内容。" });
const noNote = () => new Refusal("no-note", { en: "Open a note and put the cursor where the decision belongs.", zh: "请先打开笔记，把光标放在要插入决策的地方。" });
const missing = () => new Refusal("missing", getDecision.refuses!.missing!);
const samePerson = (a: By, b: By) => a.person === b.person && a.agent?.id === b.agent?.id;

export function noteActions(context: Context, notes: DecisionNotes): Operations {
  const backs = new Map<string, Back>();
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const restored = async (turn: Speaker, acts: readonly ActId[]) => {
    for (const act of [...acts].reverse()) {
      const { out } = await turn.call(undo, { act });
      if (out.kept.length) throw changed();
    }
  };
  const see = async (input: Point, turn: Turn, checkHold = true) => {
    const path = input.path ?? (!turn.by.agent && ui?.note.peek()?.path);
    const target = input.file ?? path;
    if (!target) throw noNote();
    const door = await notes.door(turn), now = await door.read({ file: target }, turn);
    notes.writable(now.path, turn);
    if (checkHold) await notes.checkSync(now.path, turn);
    if (input.since !== undefined && now.version !== input.since) throw changed();
    const selected = !turn.by.agent && ui?.notes.picked();
    const selection = selected && selected.path === now.path && selected.spans.length === 1 ? selected.spans[0] : null;
    const at = input.at ?? selection?.from ?? (!turn.by.agent && ui?.notes.caret?.(now.path));
    if (typeof at !== "number" || input.at !== undefined && !input.since) throw noNote();
    const end = input.end ?? (input.at === undefined ? selection?.to : undefined) ?? at;
    if (end < at || end > now.text.length) throw changed();
    return { now, at, end, door };
  };

  const put = async <Input>(turn: Turn, work: ManagedWork<Input>, now: NoteText, change: NoteChange, decision: DecisionKey, block: string, acts: readonly ActId[], onKeep?: () => void) => {
    const door = await notes.door(turn);
    const row = turn.get(decisions, decision);
    if (!row || row.archived || row.$.private) throw missing();
    const syncAt = await notes.checkSync(now.path, turn);
    const file = notes.file(now.path, turn) ?? (await turn.call(ensureFile, { path: now.path })).out.file;
    const { from, to, insert } = change;
    const nextText = now.text.slice(0, from) + insert + now.text.slice(to);
    notes.preflight(now.path, nextText, turn);
    const reverse = { from, to: from + insert.length, insert: now.text.slice(from, to) };
    const sameNote = async (): Promise<boolean> => {
      try {
        const seen = await door.read({ file }, turn);
        return seen.path === now.path && seen.text === now.text;
      } catch (readError) {
        ui?.host.report(readError);
        return false;
      }
    };
    const revert = async (expectedVersion?: string, rawBack?: readonly NoteChange[]): Promise<boolean> => {
      let after: NoteText;
      try {
        after = await door.read({ file }, turn);
      } catch (readError) {
        ui?.host.report(readError);
        return false;
      }
      if (after.path === now.path && after.text === now.text) return true;
      if (after.path !== now.path || after.text !== nextText || (expectedVersion !== undefined && after.version !== expectedVersion)) return false;
      try {
        await door.write({
          file, key: `${turn.key}:rollback`, undo: "none", ...(rawBack && { rawBack }),
          make(current) {
            if (current.path !== after.path || current.version !== after.version || current.text !== nextText) throw changed();
            return [reverse];
          },
        }, work);
      } catch (rollbackError) {
        ui?.host.report(rollbackError);
      }
      return sameNote();
    };
    let written: Awaited<ReturnType<typeof door.write>>;
    try {
      written = await door.write({
        file, key: turn.key, undo: "own step",
        make(current) {
          notes.writable(current.path, turn);
          notes.checkSyncAtCommit(syncAt);
          if (current.path !== now.path || current.version !== now.version || turn.get(decisions, decision)?.$.revision !== row.$.revision) throw changed();
          notes.preflight(current.path, current.text.slice(0, from) + insert + current.text.slice(to), turn);
          return [change];
        },
      }, work);
    } catch (failure) {
      if (!(await revert())) onKeep?.();
      throw failure;
    }
    const receipt = digest(JSON.stringify([file, written.version, turn.key, decision]));
    backs.set(receipt, { by: turn.by, file, version: written.version, decision, revision: row.$.revision, reverse, acts });
    if (backs.size > 50) backs.delete(backs.keys().next().value!);
    try {
      await notes.record(written.path, nextText, turn);
    } catch (failure) {
      backs.delete(receipt);
      if (!(await revert(written.version, written.rawBack))) onKeep?.();
      throw failure;
    }
    if (ui && !turn.by.agent) {
      toast(ui.here, { key: receipt, text: ["已将决策放进笔记", "Decision added to the note"], action: {
        label: ["撤销", "Undo"], onPress: async () => { await ui.stay(context.signal).call(undoPlacement, { receipt }); },
      } });
    }
    return { decision, block, path: written.path, version: written.version, receipt };
  };

  return {
    keepPlacements(tx, input) { notes.store(tx, input); },
    async decisionPlaces({ decision }, eye) { return notes.list(decision, eye); },
    copyDecision: { async run({ decision }, turn) {
      const row = turn.get(decisions, decision);
      if (!row || row.$.private) throw missing();
      const block = blockText(decision, row.question);
      if (!turn.by.agent) await context.use(clipboard, turn).write({ text: block });
      return { block, copied: !turn.by.agent };
    } },
    placeDecision: { async run(input, turn) {
      const { decision } = input, row = turn.get(decisions, decision);
      if (!row || row.archived || row.$.private) throw missing();
      const { now, at } = await see(input, turn), block = blockText(decision, row.question);
      return put(turn, { operation: placeDecision, input, turn }, now, insertBlock(now.text, at, block), decision, block, []);
    } },
    quickDecision: { async run(input, turn) {
      const { now, at, end } = await see(input, turn);
      const selected = end > at ? listSelection(now.text, at, end) : undefined;
      const question = (input.question ?? selected?.question)?.trim();
      const options = (input.options ?? selected?.options ?? []).map(words => ({ words: words.trim() }));
      if (!selected) insertBlock(now.text, at, "");
      if (!selected && !input.question && !input.options && ui && !turn.by.agent) {
        quickForm(context, ui, { path: now.path, at, since: now.version });
        return { shown: "dialog" as const, decision: null, path: now.path, version: now.version, receipt: null, block: "" };
      }
      if (!question || options.length < 2) throw new Refusal("needs-options", { zh: "请写下问题和至少两个选项。", en: "Enter a question and at least two options." });
      const sample = blockText("decision:0000000000000000" as DecisionKey, question);
      const preview = selected ? replaceSelection(selected, sample) : insertBlock(now.text, at, sample);
      notes.preflight(now.path, now.text.slice(0, preview.from) + preview.insert + now.text.slice(preview.to), turn);
      const file = notes.file(now.path, turn) ?? (await turn.call(ensureFile, { path: now.path })).out.file;
      const team = context.workspace.kind === "team", closes = input.closes ?? addDays(localDay(context.now()), 3);
      const groups = team && context.isOn(projectModule) ? [...turn.all(projects)].filter(one => !one.archived) : [];
      const project = groups.find(row => row.note === file || row.files.includes(file)) ??
        groups.flatMap(row => Object.values(row.folders).filter(folder => folder && now.path.startsWith(folder + "/")).map(folder => ({ row, folder })))
          .sort((a, b) => b.folder.length - a.folder.length)[0]?.row;
      const voters = project ? [...new Set([...project.members, ...project.lead ? [project.lead] : []])] : [];
      let keepDecision = false;
      const acts: ActId[] = [];
      try {
        const made = await turn.call(createDecision, { question, options, related: [file], ...team && { voters, closes, open: true } }, { key: "decision:" + turn.key });
        const decision = made.out.decisions[0]!;
        if (made.act) acts.push(made.act);
        const block = blockText(decision, question);
        const change = selected ? replaceSelection(selected, block) : insertBlock(now.text, at, block);
        const placed = await put(turn, { operation: quickDecision, input, turn }, now, change, decision, block, acts, () => { keepDecision = true; });
        return { shown: "placed" as const, ...placed };
      } catch (failure) {
        if (!keepDecision) await restored(turn, acts);
        else if (ui && !turn.by.agent) {
          toast(ui.here, {
            key: `decision-kept:${turn.key}`,
            text: ["未能还原笔记，已保留这条决策。", "Could not restore the note, so the decision was kept."],
          });
        }
        throw failure;
      }
    } },
    requestDecision: { async run(input, turn) {
      const { now, at } = await see(input, turn, false);
      const question = requestAt(now.text, at), file = notes.file(now.path, turn);
      if (!question || input.paragraph && !now.text.includes(input.paragraph)) throw new Refusal("not-requested", { zh: "这里没有待处理的决策请求。", en: "There is no outstanding decision request here." });
      const task = input.task && turn.get(tasks, input.task);
      const related = [...file ? [file] : [], ...task ? [task.key] : []];
      const voters = task && context.workspace.kind === "team" ? [...new Set(task.assignees.map(one => one.person))] : [];
      const { out } = await turn.call(openNew, { by: createDecision.id, with: {
        question, ...!file && { sourceNote: now.path }, ...related.length && { related },
        ...task && { priority: task.priority }, ...voters.length && { voters },
      } });
      return out;
    } },
    undoPlacement: { async run(input, turn) {
      const back = backs.get(input.receipt);
      if (!back || !samePerson(back.by, turn.by)) throw missing();
      const { file, version, reverse, acts, decision, revision } = back;
      const door = await notes.door(turn), now = await door.read({ file }, turn);
      const syncAt = await notes.checkSync(now.path, turn);
      const written = await door.write({
        file, key: turn.key, undo: "own step",
        make(current) {
          notes.writable(current.path, turn);
          notes.checkSyncAtCommit(syncAt);
          const row = turn.get(decisions, decision);
          if (current.path !== now.path || current.version !== version || !row || acts.length && row.$.revision !== revision) throw changed();
          return [reverse];
        },
      }, { operation: undoPlacement, input, turn });
      await restored(turn, acts);
      backs.delete(input.receipt);
      await notes.record(written.path, (await door.read({ file }, turn)).text, turn);
      return { path: written.path };
    } },
  };
}
