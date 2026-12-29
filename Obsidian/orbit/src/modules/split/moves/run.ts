import { continueMove, copyFiles, keepMove, linkHost, moveFiles, moveHost, moves, undoLast, undoMove, type ChangedLinks, type LostLink, type MoveOutcome, type MoveStep } from "../../../contracts/split-moves.ts";
import { places, switchSection, undoLastChange, type FileSection } from "../../../contracts/split.ts";
import { digest, Refusal, type Files, type FileChange, type Of, type Rec, type Speaker, type Tx, type Values } from "../../../kernel/index.ts";
import { parentOf } from "../../../shared/paths.ts";
import type { SplitEngine } from "../engine.ts";
import { allowed, inside, join, leaf, note, plan, proof, refused, type Left, type Placement, type Progress, type Step } from "./plan.ts";

type Entry = Rec<typeof moves>;
type Draft = Values<typeof moves>;
type MoveId = Entry["move"];
type Follow = (caller: Speaker, moves: Placement[], shared: Placement[]) => Promise<void>;
const isRename = (s: MoveStep): s is Step => s.does === "move" && !!s.from && !!s.to;
const changes = (steps: readonly MoveStep[]) => steps.filter(isRename).map(({ from, to }) => ({ from, to }));
const pending = (paths: readonly MoveStep[], why: Left["why"]) => paths.map(s => ({ path: s.from ?? s.to!, why }));
const blank = (id: MoveId | null, left: Left[] = []): MoveOutcome => ({ move: id, moved: [], left, lost: [], repaired: 0 });
const newRecord = (what: Draft["what"], into: string, rest: readonly MoveStep[]): Draft =>
  ({ what, into, rest, state: "running", steps: [], links: [], lost: [] });

function journal(tx: Tx, { move, value }: Of<typeof keepMove.input>) {
  if (!move) return { move: tx.create(moves, value) };
  const { state, steps, rest, links, lost, remembered, section } = value;
  const row = tx.need(moves, move);
  tx.expect(row.$.revision);
  tx.change(moves, move, { state, steps, rest, links, lost, remembered: remembered ?? null, section: section ?? null });
  return { move };
}

function retarget(path: string, from: string, to: string) {
  return inside(path, from) ? to + path.slice(from.length) : path;
}

function mergeChangedLinks(
  prior: readonly ChangedLinks[],
  added: readonly ChangedLinks[],
  moved: readonly Step[],
): ChangedLinks[] {
  const remap = (path: string) => {
    let current = path;
    for (const step of moved) current = step.folder ? retarget(current, step.from, step.to) : current === step.from ? step.to : current;
    return current;
  };
  const byNote = new Map<string, ChangedLinks["links"][number][]>();
  const push = (notePath: string, entries: readonly ChangedLinks["links"][number][]) => {
    let list = byNote.get(notePath);
    if (!list) byNote.set(notePath, list = []);
    for (const next of entries) {
      const idx = list.findIndex(prev => prev.card === next.card && prev.key === next.key && prev.after === next.before);
      if (idx >= 0) list[idx] = { ...list[idx]!, after: next.after };
      else list.push(next);
    }
  };
  for (const entry of prior) push(remap(entry.note), entry.links);
  for (const entry of added) push(entry.note, entry.links);
  return [...byNote.entries()].map(([note, links]) => ({ note, links }));
}

function uniqueLost(items: readonly LostLink[]): LostLink[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = JSON.stringify([item.note, item.raw, item.leads]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function reverse(row: Entry, all: readonly Entry[], files: Files) {
  const later = all.filter(r => r.$.made.n > row.$.made.n).sort((a, b) => a.$.made.n - b.$.made.n);
  const left: Left[] = [], steps: Step[] = [];
  const made = new Set<string>();
  for (const original of row.steps.slice().reverse()) {
    if (original.does === "make" && original.to) {
      steps.push({ does: "clear", from: original.to, to: original.to, folder: true, proof: "" });
      continue;
    }
    if (!isRename(original)) continue;
    let from = original.to, to = original.from, changed = false;
    for (const event of later) for (const change of event.steps) {
      if (!isRename(change)) continue;
      if (from === change.from) {
        if (parentOf(change.to) !== parentOf(from)) { changed = true; break; }
        to = join(parentOf(to), leaf(change.to));
      } else if (change.folder) to = retarget(to, change.from, change.to);
      from = retarget(from, change.from, change.to);
    }
    if (changed || !files.get(from) || files.get(to)) {
      left.push({ path: from, why: changed ? "changed" : files.get(to) ? "exists" : "missing" });
      continue;
    }
    const dirs: string[] = [];
    for (let p = parentOf(to); p && !files.get(p) && !made.has(p); p = parentOf(p)) {
      made.add(p);
      dirs.unshift(p);
    }
    for (const p of dirs) steps.push({ does: "make", from: p, to: p, folder: true, proof: "" });
    steps.push({ does: "move", from, to, folder: original.folder, proof: original.proof, ...(original.previous && { restore: original.previous }) });
  }
  return { steps, left };
}
type ProgressRow = { doing: "checking" | "moving" | "links"; done: number; of: number; path?: string };
type Task<T> = (tell: Progress) => Promise<T>;

const inTurn = <T>(engine: SplitEngine, from: Speaker, task: () => Promise<T>, lane: "now" | "soon" = "soon") =>
  engine.context.work.run({ keys: ["split-disk"], from, signal: from.signal, lane }, task);

async function* serial<T>(engine: SplitEngine, from: Speaker, task: Task<T>): AsyncGenerator<ProgressRow, T, void> {
  let next = Promise.withResolvers<ProgressRow | undefined>(), pending: ProgressRow | undefined;
  const job = inTurn(engine, from, () =>
    task((doing, done, of, path) => {
      pending = { doing, done, of, ...(path && { path }) };
      next.resolve(pending);
    }));
  let finished = false;
  const end = () => { finished = true; next.resolve(undefined); };
  void job.then(end, end);
  while (!finished) {
    const value = await next.promise;
    if (!value) break;
    next = Promise.withResolvers<ProgressRow | undefined>();
    yield value;
  }
  return await job;
}

export function fileMoves(engine: SplitEngine, follow: Follow, ui?: { actor: Speaker; report(error: unknown): void }, askSection?: (caller: Speaker, steps: readonly { from: string; to: string; folder: boolean; section: FileSection }[]) => void) {
  const ctx = engine.context;
  const board = ctx.has(moveHost) ? ctx.use(moveHost) : undefined;
  if (ui && board?.clipboard) ctx.defer(board.clipboard({
    folder(pane) {
      const scope = engine.readDeviceState(ctx).scope[pane];
      if (scope) return scope;
      const folders = engine.readConfiguredPanes(ctx).find(p => p.id === pane)?.folders;
      return folders?.length === 1 ? folders[0]!.path : null;
    },
    check(into, names) {
      if (into === null) throw new Refusal("missing", { en: "Drop onto a folder.", zh: "请放到文件夹上。" });
      if (engine.gate.waitingForRights) throw refused("rights-unknown");
      if (into) allowed(engine, ui.actor, into, into, true);
      for (const name of names) {
        if (!name || name.includes("/") || name.includes("\\")) throw refused("not-allowed-here");
        allowed(engine, ui.actor, join(into, name), into, true);
      }
    },
    async paste(paths, into, cut, stillSelected) {
      if (into === null) throw new Refusal("missing", { en: "Choose a folder first.", zh: "请先选择文件夹。" });
      if (cut && paths.some(path => !stillSelected(path))) throw new Refusal("changed", { en: "A cut item was replaced. Select it again.", zh: "剪切的项目已被替换，请重新选择。" });
      if (cut) return (await ui.actor.call(moveFiles, { paths, into })).out.moved.map(item => item.to);
      return (await ui.actor.call(copyFiles, { paths, into })).out.copied.map(item => item.to);
    },
    report: ui.report,
  }));

  const log = () => [...ctx.all(moves)].sort((a, b) => a.$.made.n - b.$.made.n);
  const begun = new Set<MoveId>();
  const save = async (row: Draft, move?: MoveId) => {
    const { what, state, into, steps, rest, links, lost, remembered, leave, section, undoes } = row;
    const value = { what, state, into, steps, rest, links, lost, ...(remembered && { remembered }), ...(leave && { leave }), ...(section && { section }), ...(undoes && { undoes }) };
    try {
      const id = (await ctx.own.call(keepMove, { ...(move && { move }), value })).out.move;
      if (!move) begun.add(id);
      return id;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      const reason = new Refusal("failed", move
        ? { zh: "移动记录未能更新。下次启动时会核对文件的位置。", en: "The move record could not be updated. Orbit will check the file locations at startup." }
        : { zh: "无法在本机保存移动计划。文件仍在原处。", en: "The move plan could not be saved on this device. Nothing moved." });
      reason.cause = error;
      throw reason;
    }
  };
  const load = (key: MoveId) => {
    const row = ctx.get(moves, key);
    if (!row) throw new Refusal("missing", { zh: "找不到这次移动。", en: "That move is not in this device's history." });
    return row;
  };
  const services = () => {
    if (engine.gate.waitingForRights) throw refused("rights-unknown");
    if (!engine.files || !ctx.has(moveHost) || !ctx.has(linkHost)) throw new Refusal("missing", { en: "Files are not available.", zh: "当前无法访问文件。" });
    return { files: engine.files, disk: ctx.use(moveHost), links: ctx.use(linkHost) };
  };

  const check = async (caller: Speaker, steps: readonly MoveStep[], files: Files, copy = false) => {
    const roots = new Map(steps.filter(isRename).map(s => [s.from, s]));
    for (const step of steps) allowed(engine, caller, step.from ?? step.to!, parentOf(step.to ?? step.from!), copy, step.to ?? step.from!);
    const paths: string[] = [];
    let count = 0;
    for (const info of files.all()) {
      for (let p = info.path; p; p = parentOf(p)) {
        const root = roots.get(p);
        if (!root) continue;
        if (info.path !== p) allowed(engine, caller, info.path, parentOf(root.to + info.path.slice(p.length)), copy);
        if (!info.folder) paths.push(info.path);
        break;
      }
      if (++count % 128 === 0) await ctx.work.breathe(caller);
    }
    return paths;
  };

  const advance = async (step: MoveStep, caller: Speaker, copy: boolean): Promise<Left["why"] | null> => {
    const { files, disk } = services(), from = step.from!, to = step.to!;
    const until = ctx.now() + 3000;
    for (;;) {
      if (caller.signal.aborted) return "stopped";
      try {
        allowed(engine, caller, from || to, parentOf(to || from), copy, to || from);
        if (step.does === "make") return files.get(to) ? "exists" : await disk.make(to) ? null : "busy";
        if (step.does === "clear") return await disk.clear(from) ? null : "changed";
        const current = files.get(from);
        if (!current) return "missing";
        if (files.get(to)) return "exists";
        if (step.folder !== current.folder || step.proof !== await proof(files, current)) return "replaced";
        if (caller.signal.aborted) return "stopped";
        allowed(engine, caller, from, parentOf(to), copy, to);
        if (copy ? await disk.copy(from, to) : await files.move(from, to, { links: "stay" })) return null;
        return files.get(to) ? "exists" : "busy";
      } catch (error) {
        if (error instanceof Refusal) return error.code === "stopped" ? "stopped" : "refused";
        const code = (error as { code?: string }).code;
        if (code === "EEXIST") return "exists";
        if (!["EBUSY", "EPERM", "EACCES"].includes(code ?? "")) throw error;
        if (ctx.now() >= until) return "busy";
        await ctx.work.breathe(caller);
      }
    }
  };

  const close = async (caller: Speaker, move: MoveId, draft: Draft, completed: readonly MoveStep[], rest: readonly MoveStep[], tell: Progress, already: readonly ChangedLinks[] = [], untouched: readonly LostLink[] = []) => {
    const { files, links } = services(), moved = changes(completed);
    const previous = draft.undoes ? ctx.get(moves, draft.undoes) : undefined;
    const undo = previous?.links ?? [];
    let result: { changed: readonly ChangedLinks[]; lost: Draft["lost"] } = { changed: [], lost: [] };
    const stayed: { note: string; raw: string; leads: string }[] = [];
    let failure: unknown;
    try {
      if (moved.length) {
        tell("links", 0, moved.length);
        result = await links.settle(draft.remembered ?? [], completed.filter(isRename), undo, ctx.signal);
        await follow(caller, moved, moved);
        const sections = new Map<FileSection, string[]>();
        if (draft.section) for (const step of completed.filter(isRename)) {
          const target = previous ? step.restore : draft.section.to;
          if (!target) continue;
          engine.syncClassifier(ctx);
          if (engine.classifier.sectionOf(step.to, step.folder) === target) continue;
          if (!sections.has(target)) sections.set(target, []);
          sections.get(target)!.push(step.to);
        }
        for (const [section, paths] of sections) {
          try { await caller.call(switchSection, { paths, section }); }
          catch (error) {
            if (!(error instanceof Refusal)) throw error;
            stayed.push(...paths.map(path => ({ note: path, raw: ctx.say({ en: `Its section stayed: ${error.says.en}`, zh: `它的分区没有变：${error.says.zh}` }), leads: "" })));
          }
        }
      }
    } catch (error) { failure = error; }
    const allChanged = [...already, ...result.changed];
    const total = allChanged.reduce((sum, entry) => sum + entry.links.length, 0);
    await record(move, draft, completed, rest, allChanged, [...untouched, ...result.lost, ...stayed], failure !== undefined);
    if (failure !== undefined) throw failure;
    return { ...blank(move), moved, lost: uniqueLost([...untouched, ...result.lost, ...stayed]), repaired: total };
  };

  const record = async (move: MoveId, draft: Draft, completed: readonly MoveStep[], rest: readonly MoveStep[], changed: readonly ChangedLinks[], lost: Draft["lost"], halted = false) => {
    const { files } = services();
    const rewritten = new Set(changed.map(entry => entry.note));
    const nextRest: MoveStep[] = [];
    for (const entry of rest) {
      if (entry.does === "move" && entry.from && rewritten.has(entry.from)) {
        const info = files.get(entry.from);
        nextRest.push(info ? { ...entry, proof: await proof(files, info) } : entry);
      } else nextRest.push(entry);
    }
    const steps: MoveStep[] = [];
    for (const entry of draft.steps) {
      if (entry.does === "move" && entry.to && rewritten.has(entry.to)) {
        const info = files.get(entry.to);
        steps.push(info ? { ...entry, proof: await proof(files, info) } : entry);
      } else steps.push(entry);
    }
    for (const entry of completed) {
      const info = entry.to && files.get(entry.to);
      steps.push(info && entry.does === "move" ? { ...entry, proof: await proof(files, info) } : entry);
    }
    await save({ ...draft, state: halted || nextRest.length ? "stopped" : "done", steps, rest: nextRest,
      links: mergeChangedLinks(draft.links, changed, completed.filter(isRename)), lost: uniqueLost([...draft.lost, ...lost]), remembered: [] }, move);
  };

  async function runSteps(caller: Speaker, draft: Draft, tell: Progress, options: { id?: MoveId; copy?: boolean; leave?: boolean; settleStopped?: boolean } = {}) {
    const { files, disk, links } = services();
    if (log().some(row => row.state === "running" && row.move !== options.id)) throw refused("another-waits");
    const paths = await check(caller, draft.rest, files, options.copy);
    const moved = new Set(paths);
    const untouched: LostLink[] = [];
    const linkers = options.leave || options.copy ? [] : links.linkers(paths).filter(path => {
      if (moved.has(path)) return false;
      try { allowed(engine, caller, path, parentOf(path)); return true; }
      catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (error.code === "rights-unknown" || error.code === "not-ready") throw error;
        if (!(caller.by.agent && !ctx.look(caller).readPrivate() && !engine.gate.isShared(path))) {
          untouched.push({ note: path, raw: "", leads: "" });
        }
        return false;
      }
    });
    const targets = [...new Set([...paths, ...linkers])];
    await disk.save(targets);
    const remembered = options.copy ? [] : await links.remember(targets);
    const rest: MoveStep[] = [];
    engine.syncClassifier(ctx);
    for (const step of draft.rest) {
      if (!isRename(step)) { rest.push(step); continue; }
      const info = files.get(step.from);
      if (!info) return blank(options.id ?? null, [{ path: step.from, why: "missing" }]);
      const stamp = await proof(files, info);
      if (step.proof && step.proof !== stamp) return blank(options.id ?? null, [{ path: step.from, why: "replaced" }]);
      rest.push({ ...step, proof: stamp, ...(draft.section && !step.previous && { previous: engine.classifier.sectionOf(step.from, step.folder) }) });
      if (rest.length % 64 === 0) await ctx.work.breathe(caller);
    }
    if (draft.section && !options.copy) {
      const previous = draft.undoes ? ctx.get(moves, draft.undoes) : undefined, wanted = draft.section.to;
      askSection?.(caller, rest.filter(isRename).flatMap(step => {
        const section = previous ? step.restore : wanted;
        return section ? [{ from: step.from, to: step.to, folder: step.folder, section }] : [];
      }));
    }
    if (options.settleStopped) {
      for (const prev of log()) {
        if (prev.state === "stopped" && prev.move !== options.id) await save({ ...prev, state: "done", rest: [] }, prev.move);
      }
    }
    const value = { ...draft, state: "running" as const, rest, remembered, ...(options.leave && { leave: true }) };
    const move = options.copy ? null : await save(value, options.id);
    let done = 0, why: Left["why"] | null = null;
    for (const step of rest) {
      tell("moving", done, rest.length, step.from);
      if (step.folder && isRename(step)) {
        try { await check(caller, [step], files, options.copy); }
        catch (error) { if (!(error instanceof Refusal)) throw error; why = "refused"; break; }
      }
      why = await advance(step, caller, !!options.copy);
      if (why) break;
      if (++done % 32 === 0) await ctx.work.breathe(caller);
    }
    const completed = rest.slice(0, done), remaining = rest.slice(done);
    const answer = move ? await close(caller, move, value, completed, remaining, tell, [], completed.length ? untouched : []) : { ...blank(null), moved: changes(completed) };
    return { ...answer, left: [...answer.left, ...pending(remaining, why ?? "stopped")] };
  }
  const act = async (input: Of<typeof moveFiles.input>, caller: Speaker, tell: Progress, copy = false) => {
    services();
    const { steps, left } = await plan(engine, caller, input.paths, input.into, copy, tell);
    if (!steps.length) return blank(null, left);
    const draft = newRecord("moved", input.into, steps);
    const result = await runSteps(caller, { ...draft, ...(input.section && { section: { to: input.section, choice: "" } }) }, tell, { copy, leave: input.links === "leave", settleStopped: !copy });
    return { ...result, left: [...left, ...result.left] };
  };

  const undo = async (row: Entry, caller: Speaker, tell: Progress, dryRun = false) => {
    const { files } = services();
    const all = log();
    if (row.state === "running" || all.some(other => other.undoes === row.move)) throw refused("nothing-to-move");
    const { steps, left } = reverse(row, all, files);
    if (!steps.length) return blank(null, left);
    if (dryRun) {
      await check(caller, steps, files);
      return { ...blank(null, left), moved: changes(steps) };
    }
    const result = await runSteps(caller, {
      ...newRecord("undone", "", steps), undoes: row.move, ...(row.section && { section: row.section }),
    }, tell);
    return { ...result, left: [...left, ...result.left] };
  };

  async function resume(caller: Speaker) {
    const files = engine.files;
    if (!files) return;
    if (engine.gate.waitingForRights) throw refused("rights-unknown");
    const links = ctx.has(linkHost) ? ctx.use(linkHost) : undefined;
    await inTurn(engine, caller, async () => {
      for (const row of log()) {
        if (row.state !== "running" || begun.has(row.move)) continue;
        const completed: MoveStep[] = [], rest: MoveStep[] = [], already: ChangedLinks[] = [];
        const candidates = row.rest.filter(isRename).map(({ from, to, folder }) => ({ from, to, folder }));
        for (const step of row.rest) {
          const from = step.from && files.get(step.from), to = step.to && files.get(step.to);
          if (step.does === "clear" ? !from : step.does === "make" ? !!to && to.folder
            : !from && to && to.folder === step.folder && await proof(files, to) === step.proof) {
            completed.push(step);
          } else if (isRename(step) && !from && to && !to.folder && !step.folder && note(step.to) && row.remembered?.length && links?.repaired) {
            const text = await files.read(step.to);
            const reverted = links.repaired(row.remembered, candidates, step.from, text);
            if (reverted && digest(reverted.text) === step.proof) {
              completed.push(step);
              if (reverted.links.length) already.push({ note: step.to, links: reverted.links });
            } else rest.push(step);
          } else rest.push(step);
        }
        try {
          const moved = completed.filter(isRename);
          for (const step of completed) allowed(engine, caller, step.to!, parentOf(step.to!));
          let seen = 0;
          for (const info of files.all()) {
            if (++seen % 128 === 0) await ctx.work.breathe(caller);
            if (moved.some(step => inside(info.path, step.to))) allowed(engine, caller, info.path, parentOf(info.path));
          }
          for (const entry of row.remembered ?? []) {
            const path = moved.reduce((at, step) => retarget(at, step.from, step.to), entry.path);
            allowed(engine, caller, path, parentOf(path));
          }
          await close(caller, row.move, row, completed, rest, () => {}, already);
        } catch (error) {
          if (!(error instanceof Refusal) || error.code === "rights-unknown" || error.code === "not-ready") throw error;
          await record(row.move, row, completed, rest, already, [], true);
        }
      }
    }, "now");
  }

  async function observed(changes: FileChange["moved"]) {
    if (engine.gate.team) return;
    for (const [origin, what] of [["carrier", "arrived"], ["other", "renamed"]] as const) {
      const steps = changes.filter(m => m.origin.is === origin).map(({ from, to, folder }) =>
        ({ does: "move" as const, from, to, folder, proof: "" }));
      if (steps.length) await save({ ...newRecord(what, "", []), state: "done", steps });
    }
  }

  function history() {
    const records = log(), undone = new Set(records.map(row => row.undoes));
    return records.filter(row => row.steps.length && row.state !== "running").map(row => ({
      id: row.move, source: "move" as const, at: Date.parse(row.$.made.at!), summary: ctx.say({
        en: `Moved ${row.steps.length} items`, zh: `移动了 ${row.steps.length} 项`,
      }), undoable: !undone.has(row.move),
    }));
  }

  const recent = () => {
    const items: { entry: string; at: number; what: "move" | "section" | "rule" }[] = [];
    for (const row of history()) if (row.undoable) items.push({ entry: row.id, at: row.at, what: "move" });
    for (const row of engine.readDeviceRules(ctx).history) items.push({ entry: row.id, at: row.at, what: "rule" });
    const seen = new Set<string>();
    for (const row of ctx.all(places)) {
      const prior = row.prior;
      if (!prior || seen.has(prior.choice) || ctx.wrote(places, row.path, "prior")?.act !== row.$.last.act) continue;
      const stamp = ctx.wrote(places, prior.origin ?? row.path, "prior");
      if (!stamp?.at || stamp.by?.person !== ctx.me || stamp.device !== ctx.device) continue;
      seen.add(prior.choice);
      items.push({ entry: prior.choice, at: Date.parse(stamp.at), what: "section" });
    }
    return items.sort((a, b) => b.at - a.at);
  };

  return {
    resume, observed, history,
    operations: {
      keepMove: journal,
      moveFiles: { run(input: Of<typeof moveFiles.input>, caller: Speaker) { return serial(engine, caller, tell => act(input, caller, tell)); } },
      copyFiles: { run(input: Of<typeof copyFiles.input>, caller: Speaker) {
        return serial(engine, caller, async tell => {
          const out = await act(input, caller, tell, true);
          return { copied: out.moved, left: out.left };
        });
      } },
      continueMove: { run({ move, how }: Of<typeof continueMove.input>, caller: Speaker) {
        return serial(engine, caller, async tell => {
          services();
          const row = load(move);
          if (row.state !== "stopped") throw refused("nothing-to-move");
          if (how === "rest") return runSteps(caller, row, tell, { id: move, leave: Boolean(row.leave) });
          const result = how === "back" ? await undo(row, caller, tell) : blank(move);
          if (!result.left.length) await save({ ...row, state: "done", rest: [] }, move);
          return result;
        });
      } },
      undoMove: { run({ move, dryRun }: Of<typeof undoMove.input>, caller: Speaker) {
        return serial(engine, caller, tell => undo(load(move), caller, tell, dryRun));
      } },
      undoLast: { run({ to, dryRun }: Of<typeof undoLast.input>, caller: Speaker) {
        return serial(engine, caller, async tell => {
          const items = recent(), last = to ? items.findIndex(item => item.entry === to) : 0;
          if (last < 0 || !items.length) throw new Refusal("nothing-to-undo", undoLast.refuses!["nothing-to-undo"]!);
          const undid = [], left: Left[] = [], moved: Placement[] = [], lost = [];
          for (const { entry, what } of items.slice(0, last + 1)) {
            if (what === "move") {
              const result = await undo(load(entry as MoveId), caller, tell, dryRun);
              left.push(...result.left);
              moved.push(...result.moved);
              lost.push(...result.lost);
              if (result.left.length) break;
            } else if (!dryRun) await caller.call(undoLastChange, {});
            undid.push({ entry, what });
          }
          return { undid, moved, left, lost };
        });
      } },
    },
  };
}
