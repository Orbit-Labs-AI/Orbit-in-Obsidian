import { leaveSetting, limits, moveBlocks, takeOut, undoWork, type Leave, type Work, type WorkKey, type WorkStep } from "../../contracts/compose.ts";
import { checkName, nameProblems, type FileKey } from "../../contracts/document.ts";
import { getBlocks, type ManagedWork, type NoteText } from "../../contracts/docmodel.ts";
import { noteLinks, type NoteLinks } from "../../contracts/lifecycle.ts";
import { digest, files, Refusal, type Caller, type Of } from "../../kernel/index.ts";
import { Edits } from "../../shared/markdown/edits.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { find, idOf, limitOf, placeOf, read, spanOf, spotOf, type Place, type Spot } from "../../shared/markdown/place.ts";
import { apply } from "../../shared/markdown/text.ts";
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { dress } from "../../shared/markdown/units.ts";
import { carry, type Carried } from "./carry.ts";
import { Journal, refused, stepOf, titleOf, workKey } from "./journal.ts";
import { leadsIn, leaveBehind, redirected } from "./links.ts";

type Move = Of<typeof moveBlocks.input>;
type Take = Of<typeof takeOut.input>;
type Job<I extends Move | Take> = ManagedWork<I>;
const order = (a: Change, b: Change) => a.from - b.from || a.to - b.to;
const terminal = (error: unknown) => !(error instanceof Refusal) || ["stopped", "cancelled", "failed", "over", "uncertain", "too-long"].includes(error.code);

function at(tree: MarkdownTree, name: string, file: string | undefined, moving: boolean): Spot {
  const place = name as Place, reference = read(place);
  if (!reference || !reference.first || reference.file && reference.file !== file || limitOf(place)) refused("unsure");
  const found = find(tree, place, true);
  if (found.state === "gone" || found.state === "unsure") refused(found.state);
  if (found.state !== "same" && !(reference.first.id && !reference.whole)) refused("changed");
  const spot = found.at, first = spot.blocks[0];
  if (spot.words || first.kind === "cell" || first.kind === "row" || first.kind === "properties") refused("managed");
  return moving && first.kind === "heading" && spot.blocks.length === 1 ? spotOf(spot.blocks, true) : spot;
}

function selected(tree: MarkdownTree, places: readonly string[], file?: string) {
  if (!places.length) refused("empty");
  const items = places.map(was => {
    const spot = at(tree, was, file, true);
    return { was, spot, ...spanOf(tree, spot) };
  }).sort((a, b) => a.from - b.from);
  if (items.some((item, i) => i > 0 && item.from < items[i - 1]!.to)) refused("overlap");
  return items;
}

function insert(tree: MarkdownTree, input: Move | Take, file: string | undefined, body: string, definitions: string) {
  const spot = "at" in input && input.at ? at(tree, input.at, file, false) : null;
  const where = "where" in input && input.where || (spot ? "after" : "end");
  const first = spot?.blocks[0], last = spot?.blocks.at(-1);
  let prefix = "", offset = tree.text.length;
  if (spot && first && last) {
    const span = spanOf(tree, spot);
    offset = where === "before" ? span.from : span.to;
    prefix = tree.prefix(where === "before" ? first : last);
    if (where === "end" && first.kind === "heading") offset = tree.section(first).to;
    else if (where === "end" && first.children.length) prefix = tree.prefix(first.children[0]!);
  }
  const line = "\n" + prefix;
  const before = tree.text.slice(0, offset), after = tree.text.slice(offset);
  const top = !before || before.endsWith("\n\n") ? "" : where === "before" && spot ? "" : before.endsWith("\n") ? line : line + line;
  const end = !after ? (!tree.text || tree.text.endsWith("\n") ? "\n" : "") : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? line : line + line;
  const edit = { from: offset, to: offset, insert: top + dress(body, prefix) + end };
  const edits = [edit];
  if (definitions) {
    if (!after.trim()) edit.insert = top + dress(body, prefix) + "\n\n" + definitions + end;
    else edits.push({ from: tree.text.length, to: tree.text.length, insert: (tree.text.endsWith("\n") ? "\n" : "\n\n") + definitions + "\n" });
  }
  return { edits, offset, start: top.length, prefix };
}

function label(tree: MarkdownTree, spot: Spot) {
  return tree.plainText(spot.blocks[0]).trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").slice(0, 72).replace(/[. ]+$/, "");
}

function present(work: WorkKey, tree: MarkdownTree, spots: readonly Spot[], target: MarkdownTree, carried: Carried, leave: Leave, made: boolean) {
  const anchors: string[] = [], starts = [...carried.starts];
  let body = carried.text;
  for (const [index, spot] of spots.entries()) {
    const first = spot.blocks[0], id = idOf(tree, first);
    if (made && leave === "live") break;
    if (id) anchors.push("^" + (carried.parts.ids.get(id) ?? id));
    else if (first.kind === "heading") anchors.push(tree.plainText(first));
    else if (leave === "live") {
      const mark = "orbit-" + digest(work + ":" + index).slice(0, 10);
      if (target.named(mark).length) refused("unsure");
      const end = body.slice(0, starts[index + 1] ?? body.length).trimEnd().length;
      const suffix = (first.kind === "paragraph" ? " " : "\n\n") + "^" + mark;
      body = body.slice(0, end) + suffix + body.slice(end);
      for (let i = index + 1; i < starts.length; i++) starts[i]! += suffix.length;
      anchors.push("^" + mark);
    }
  }
  return { anchors, starts, body };
}

async function destination<I extends Move | Take>(journal: Journal, job: Job<I>, source: NoteText, title: string): Promise<NoteText | Pick<NoteText, "text" | "path">> {
  const { input, turn } = job;
  if ("to" in input) {
    const note = await journal.read(input.to, turn);
    if (note.path === source.path) refused("same");
    if (input.toSince && input.toSince !== note.version) refused("changed");
    return note;
  }
  const { out } = await turn.call(checkName, { path: input.folder ?? source.path, title: input.title ?? title });
  if (out.problem) throw new Refusal(out.problem, nameProblems[out.problem]);
  if (!out.path) refused("no-note");
  return { path: out.path, text: "" };
}

async function begin<I extends Move | Take>(journal: Journal, job: Job<I>, key: WorkKey, receipt: string): Promise<Work> {
  const { turn, input } = job, source = await journal.read(input.file, turn);
  if (input.since && source.version !== input.since) refused("changed");
  const eye = journal.context.look(turn), register = journal.register;
  const tree = parse(source.text), items = selected(tree, input.blocks, register.keyOf(source.path, eye));
  const spots = items.map(item => item.spot), target = await destination(journal, job, source, label(tree, spots[0]!));
  const shared = [source, target].every(({ path }) => register.privacy(path, eye) === "shared");
  const made = !("to" in input), left = input.leave ?? journal.context.setting(leaveSetting);
  const from = await journal.identify(source.path, turn), to = made ? undefined : await journal.identify(target.path, turn);
  const there = parse(target.text), links = journal.context.use(noteLinks, turn);
  const carried = carry(tree, spots, there, leadsIn(links, source.path, target.path));
  if (!carried.text || carried.starts.some((start, i) => start >= carried.text.length || start === carried.starts[i + 1])) refused("empty");
  const { body, starts, anchors } = present(key, tree, spots, there, carried, left, made);
  const add = insert(there, input, to, body, carried.definitions);
  const own = redirected(links, there, target.path, source.path, carried.parts, target.path);
  const edits = [...add.edits, ...own].sort(order), next = reparse(there, edits);
  const start = Edits.of(own).mapPos(add.offset, -1) + add.start;
  const pairs = items.map(({ was, spot }, i) => {
    const piece = body.slice(0, starts[i]), offset = start + piece.length + (piece.split("\n").length - 1) * add.prefix.length;
    const named = next.blockAt(offset);
    if (!named) refused("unsure");
    const block = [...next.blocks(offset, offset + 1)].find(one => one.kind === spot.blocks[0].kind && next.locate(one).from === offset) ?? named;
    const name = placeOf(next, "" as FileKey, spotOf([block], spot.section && block.kind === "heading"));
    if (was.length > 400 || name.length > 400) refused("unsure");
    return { was, is: name };
  });
  return journal.save({
    work: key, receipt, does: made ? "take-out" : "move", title: titleOf(target.path).slice(0, 500), state: "begun",
    agent: !!turn.by.agent, shared, at: new Date(journal.context.now()).toISOString(), version: source.version,
    asked: JSON.stringify(input), selection: items.map(item => item.was), leave: left, pairs, anchors,
    steps: [stepOf(key, target, edits, to, made), stepOf(key, source, [], from)],
    along: { footnotes: carried.footnotes, links: carried.links + own.length, comments: 0, tasks: 0 },
    stayed: shared ? [] : [journal.context.say({ zh: "涉及私密笔记的移动不会转移讨论和任务。", en: "Discussions and tasks stay in place when a move involves private notes." })],
  });
}

const update = (row: Work, at: number, step: WorkStep) => ({ ...row, steps: row.steps.with(at, step) });
const stayed = (row: Work, path: string) => row.stayed.includes(path) || row.stayed.length === 50 ? row.stayed : [...row.stayed, path.slice(0, 500)];

async function others<I extends Move | Take>(journal: Journal, job: Job<I>, row: Work, links: NoteLinks, parts: Carried["parts"]) {
  const old = row.steps.at(-1)!, target = row.steps[0]!, { turn } = job;
  const eye = journal.context.look(turn);
  let keep = !links.complete;
  for (const path of new Set([...links.usedBy(old.path), ...row.steps.slice(1, -1).map(step => step.path)])) {
    if (path === old.path || path === target.path) continue;
    if (!row.shared || !/\.md$/i.test(path) || !turn.may(getBlocks, { file: path }).yes || journal.register.privacy(path, eye) !== "shared") {
      keep = true;
      continue;
    }
    let index = row.steps.findIndex(step => step.path === path);
    try {
      if (index < 0) {
        const note = await journal.read(path, turn);
        const edits = redirected(links, parse(note.text), path, old.path, parts, target.path);
        if (!edits.length) continue;
        if (row.steps.length >= limits.steps) { keep = true; continue; }
        const step = stepOf(row.work, note, edits.sort(order), journal.register.keyOf(path, eye));
        index = row.steps.length - 1;
        row = await journal.save({ ...row, steps: [...row.steps.slice(0, -1), step, old] });
      }
      const step = row.steps[index]!;
      if (step.is === "refused") { keep = true; continue; }
      if (step.is === "done") {
        if (await journal.side(step, turn) !== "after") keep = true;
        continue;
      }
      const done = await journal.write(step, job, true);
      row = await journal.save({ ...update(row, index, done), along: { ...row.along, links: row.along.links + done.edits.filter(change => !change.insert.startsWith("#^")).length } });
    } catch (error) {
      if (terminal(error) || error instanceof Refusal && error.code === "private") throw error;
      keep = true;
      if (index >= 0) row = await journal.save({ ...update(row, index, { ...row.steps[index]!, is: "refused" }), stayed: stayed(row, path) });
    }
    await journal.context.work.breathe(turn);
  }
  return { row, keep: keep || !links.complete };
}

async function advance<I extends Move | Take>(journal: Journal, job: Job<I>, original: Work, recovering: boolean): Promise<Work> {
  const { turn } = job;
  let row = original, target = row.steps[0]!, source = row.steps.at(-1)!;
  const finish = (state: Work["state"]) => journal.save({ ...row, state });
  const dest = await journal.side(target, turn);
  if (recovering && target.is === "meant" && (dest === "before" || target.does === "make" && dest === "missing")) return finish("stopped");
  if (dest === "changed" || dest === "missing" && target.does !== "make") return finish("twice");
  if (target.is === "meant") {
    try {
      target = await journal.write(target, job, row.shared);
    } catch (error) {
      if (!terminal(error) && dest !== "after" && await journal.side(target, turn) === dest) await finish("stopped");
      throw error;
    }
    if (target.does === "make") {
      const file = await journal.identify(target.path, turn);
      if (file) target = { ...target, file };
    }
    row = await journal.save(update(row, 0, target));
  }
  if (!journal.valid(target, turn, row.shared) || await journal.side(target, turn) !== "after") return finish("twice");
  if (!journal.valid(source, turn, row.shared)) return finish("twice");
  const old = await journal.read(source.path, turn).catch((error: unknown) => {
    if (error instanceof Refusal && error.code === "no-note") return null;
    throw error;
  });
  if (!old) return finish("twice");
  if (digest(old.text) !== source.after || source.before === source.after) {
    if (digest(old.text) !== source.before || !journal.valid(source, turn, row.shared)) return finish("twice");
    const now = await journal.read(target.path, turn), links = journal.context.use(noteLinks, turn);
    if (digest(now.text) !== target.after) return finish("twice");
    const there = parse(apply(now.text, target.back)), here = parse(old.text), spots = selected(here, row.selection, source.file).map(item => item.spot);
    const leads = leadsIn(links, source.path, target.path);
    const carried = carry(here, spots, there, leads);
    const inbound = await others(journal, job, row, links, carried.parts);
    row = inbound.row;
    const link = leaveBehind(links, source.path, target.path, row.leave, row.anchors, carried.parts.ids, inbound.keep);
    const edits = link ? carry(here, spots, there, leads, link).old : carried.old;
    source = stepOf(row.work, old, edits, source.file as FileKey | undefined);
    row = await journal.save(update(row, -1, source));
    const vault = journal.context.use(files, turn), seen = vault.get(target.path);
    if (!seen || await journal.side(target, turn) !== "after") return finish("twice");
    const stillThere = () => {
      const info = vault.get(target.path);
      return info?.changed === seen.changed && info.bytes === seen.bytes && journal.valid(target, turn, row.shared);
    };
    try {
      source = await journal.write(source, job, row.shared, false, stillThere);
    } catch (error) {
      if (terminal(error)) throw error;
      await finish("twice");
      if (error instanceof Refusal && ["changed", "no-note"].includes(error.code)) return { ...row, state: "twice" };
      throw error;
    }
    row = await journal.save(update(row, -1, source));
  } else if (source.is === "meant") {
    source = await journal.write(source, job, row.shared);
    row = await journal.save(update(row, -1, source));
  }
  if (await journal.side(target, turn) !== "after" || await journal.side(source, turn) !== "after") return finish("twice");
  await journal.publish(row, turn, false);
  return finish("done");
}

export async function moving<I extends Move | Take>(journal: Journal, job: Job<I>, key: string) {
  const id = workKey(key), receipt = digest(JSON.stringify([job.operation.id, job.input]));
  let row = journal.load(id, job.turn);
  if (row && row.receipt !== receipt) throw new Refusal("reused", { zh: "这个编号已用于别的操作。", en: "This key already belongs to another operation." });
  row ??= await begin(journal, job, id, receipt);
  if (row.state === "begun") row = await advance(journal, job, row, false);
  if (row.state === "stopped" || row.state === "undone" || row.state === "undoing") refused("changed");
  const { work, along, stayed, state, steps, title } = row;
  return { work, along, stayed, twice: state === "twice", made: [{ path: steps[0]!.path, title }] };
}

export async function undoing(journal: Journal, job: ManagedWork<Of<typeof undoWork.input>>, original: Work) {
  if (original.state === "undone" || original.state === "stopped") return { stayed: original.stayed };
  let row = await journal.save({ ...original, agent: !!job.turn.by.agent, state: "undoing", stayed: [] });
  const source = row.steps.at(-1)!;
  let restored = source.is === "reverted";
  for (let index = row.steps.length - 1; index >= 0; index--) {
    const step = row.steps[index]!;
    if (step.is === "refused" || step.is === "reverted") continue;
    const side = await journal.side(step, job.turn);
    let next: WorkStep | undefined;
    if (side === "before" && await journal.saved(step, job, row.shared) || step.does === "make" && side === "missing") next = { ...step, is: "reverted" };
    else if (side === "after" && (step.path === source.path || restored && await journal.side(source, job.turn) === "before" && await journal.saved(source, job, row.shared))) {
      try { next = await journal.write(step, job, row.shared, true); }
      catch (error) { if (terminal(error) || error instanceof Refusal && error.code === "private") throw error; }
    }
    if (step.path === source.path) restored = !!next;
    row = next ? update(row, index, next) : { ...row, stayed: stayed(row, step.path) };
    row = await journal.save(row);
  }
  if (restored && row.steps[0]!.is === "reverted") await journal.publish(row, job.turn, true);
  await journal.save({ ...row, state: row.stayed.length ? "twice" : "undone" });
  return { stayed: row.stayed };
}

export async function recover(journal: Journal, turn: Caller, row: Work) {
  if (row.agent) {
    const step = row.steps[0]!, side = await journal.side(step, turn);
    const empty = step.is === "meant" && (side === "before" || side === "missing" && step.does === "make");
    return journal.save({ ...row, state: empty ? "stopped" : "twice" });
  }
  if (row.state === "undoing") return undoing(journal, { turn, operation: undoWork, input: { work: row.work } }, row);
  if (row.state !== "begun") return;
  const asked: unknown = JSON.parse(row.asked);
  return row.does === "take-out"
    ? advance(journal, { turn, operation: takeOut, input: takeOut.input.check(asked, "") }, row, true)
    : advance(journal, { turn, operation: moveBlocks, input: moveBlocks.input.check(asked, "") }, row, true);
}
