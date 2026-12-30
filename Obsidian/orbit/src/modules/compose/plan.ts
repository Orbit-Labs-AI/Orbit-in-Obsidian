import { editThrough, joinNotes, showElsewhere, splitNote, type Route, type Work, type WorkKey } from "../../contracts/compose.ts";
import { getBlocks, type ManagedWork } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import { digest, files, Refusal, type Caller } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { type Journal, refused, stepOf, terminal, titleOf, update, workKey, type Step } from "./journal.ts";
import type { Parts } from "./carry.ts";
import { redirected } from "./links.ts";
import { checkEdit } from "./through.ts";

export interface Plan {
  readonly does: "split" | "join" | "show" | "edit";
  readonly steps: Step[];
  readonly release: number;
  readonly routes?: Route[];
  readonly links?: number;
  readonly footnotes?: number;
  readonly stayed?: string[];
}

export interface Redirect { from: string; to: string; parts: Parts; making?: boolean }

export async function incoming(journal: Journal, turn: Caller, work: WorkKey, changes: Redirect[], room: number) {
  const links = journal.context.use(noteLinks, turn), eye = journal.context.look(turn);
  const paths = new Set(changes.flatMap(({ from, to }) => [from, to]));
  const steps: Step[] = [];
  let keep = !links.complete, count = 0;
  if ([...paths].some(path => journal.register.privacy(path, eye) !== "shared")) return { keep: true, count, steps };
  const all = new Set([...new Set(changes.map(change => change.from))].flatMap(path => [...links.usedBy(path)]));
  for (const path of all) {
    if (paths.has(path)) continue;
    if (steps.length >= room || !/\.md$/i.test(path) || !turn.may(getBlocks, { file: path }).yes || journal.register.privacy(path, eye) !== "shared") {
      keep = true;
      continue;
    }
    const note = await journal.read(path, turn), tree = parse(note.text);
    const edits = changes.flatMap(change => redirected(links, tree, path, change.from, change.parts, change.to, change.making)).sort((a, b) => a.from - b.from);
    if (edits.length) steps.push(stepOf(work, note, edits, journal.register.keyOf(path, eye)));
    count += edits.length;
    await journal.context.work.breathe(turn);
  }
  return { keep: keep || !links.complete, count, steps };
}

async function advance<I>(journal: Journal, job: ManagedWork<I>, row: Work, recover: boolean) {
  const { turn } = job, vault = journal.context.use(files, turn);
  const finish = (state: Work["state"]) => journal.save({ ...row, state });
  const receivers = new Set(row.routes?.map(route => route.target));
  const check = async () => {
    const copies = [...receivers].map(i => row.steps[i]!);
    const info = copies.map(step => vault.get(step.path));
    for (const step of copies) if (await journal.side(step, turn) !== "after") refused("changed");
    return () => copies.every((step, i) => {
      const file = vault.get(step.path), seen = info[i];
      return !!file && !!seen && file.changed === seen.changed && file.bytes === seen.bytes && journal.valid(step, turn, row.shared);
    });
  };
  for (let i = 0; i < row.steps.length; i++) {
    let step = row.steps[i]!;
    const side = await journal.side(step, turn);
    const before = step.does === "make" ? side === "missing" : side === "before";
    const after = step.does === "trash" ? side === "missing" : side === "after";
    if (recover && !i && step.is === "meant" && before) return finish("stopped");
    if (step.is === "done") {
      if (!after) return finish("twice");
      continue;
    }
    if (!before && !after) return finish("twice");
    try {
      const guard = row.does === "edit" ? await checkEdit(journal, editThrough.input.check(job.input, ""), turn, step)
        : i >= row.release! ? await check() : undefined;
      if (step.does === "trash" && after) step = { ...step, is: "done" };
      else step = await journal.write(step, job, row.shared, false, guard);
      if (step.does === "make") {
        const file = await journal.identify(step.path, turn);
        if (file) step = { ...step, file };
      }
      row = await journal.save(update(row, i, step));
    } catch (error) {
      if (terminal(error)) throw error;
      const stopped = !i && before && await journal.side(step, turn) === side;
      const result = await finish(stopped ? "stopped" : "twice");
      if (stopped || !(error instanceof Refusal) || !["changed", "no-note", "exists"].includes(error.code)) throw error;
      return result;
    }
  }
  row = await journal.publish(row, turn, false);
  return finish("done");
}

export async function perform<I>(journal: Journal, job: ManagedWork<I>, key: string, prepare: (work: WorkKey) => Promise<Plan>) {
  const work = workKey(key), { turn, input, operation } = job, receipt = digest(JSON.stringify([operation.id, input]));
  let row = journal.load(work, turn);
  if (row && row.receipt !== receipt) throw new Refusal("reused", { zh: "这个编号已用于别的操作。", en: "This key already belongs to another operation." });
  if (!row) {
    const plan = await prepare(work), { steps, release, does, routes = [], links = 0, footnotes = 0, stayed = [] } = plan;
    const shared = steps.every(step => journal.register.privacy(step.path, journal.context.look(turn)) === "shared");
    if (!shared && routes.length) stayed.push(journal.context.say({ zh: "私密笔记的讨论和任务留在原处。", en: "Discussions and tasks stay with private notes." }));
    row = await journal.save({
      work, receipt, does, steps, release, routes, shared, stayed, state: "begun", title: titleOf(steps[0]!.path).slice(0, 500),
      at: new Date(journal.context.now()).toISOString(), agent: !!turn.by.agent, version: routes[0]?.version ?? "", selection: [], leave: "nothing",
      pairs: [], anchors: [], asked: JSON.stringify(input), along: { footnotes, links, comments: 0, tasks: 0 },
    });
  }
  if (row.state === "begun") row = await advance(journal, job, row, false);
  if (row.state !== "done" && row.state !== "twice") refused("changed");
  return row;
}

export function resumePlan(journal: Journal, turn: Caller, row: Work, asked: unknown) {
  switch (row.does) {
    case "join": return advance(journal, { turn, operation: joinNotes, input: joinNotes.input.check(asked, "") }, row, true);
    case "split": return advance(journal, { turn, operation: splitNote, input: splitNote.input.check(asked, "") }, row, true);
    case "show": return advance(journal, { turn, operation: showElsewhere, input: showElsewhere.input.check(asked, "") }, row, true);
    case "edit": return advance(journal, { turn, operation: editThrough, input: editThrough.input.check(asked, "") }, row, true);
  }
}
