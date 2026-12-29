import { continueTidy, MOST, reasons, refusals, runs, saveRun, tidyAll, tidyNote, undoTidy } from "../../contracts/property.ts";
import type { RunKey, SavedRun, Step, Tidied } from "../../contracts/property.ts";
import { localRights } from "../../contracts/access.ts";
import type { ManagedWork } from "../../contracts/docmodel.ts";
import { digest, files, Refusal } from "../../kernel/index.ts";
import type { Rec } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { lookAgain, lookingAt, readVisibleFile, refusedIn, rowOf, type MayRead, type Progress } from "./look.ts";
import { oldRuns } from "./old-runs.ts";
import type { TidyPart } from "./parts.ts";
import { authorizeStep, bring, sideOf, stepOf, type Side } from "./steps.ts";

type Run = Rec<typeof runs>;

/** Why one note stays as it is. What has nothing to do with this note ends the run instead. */
function whyLeft(error: unknown): NonNullable<Step["left"]> {
  const code = (error as { readonly code?: unknown }).code;
  if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return "locked";
  if (!(error instanceof Refusal)) throw error;
  switch (error.code) {
    case "no-note": return "gone";
    case "busy": return "locked";
    case "managed": case "broken": case "conflict": return "unclear";
    case "stopped": case "over": case "off": case "cancelled": case "failed": throw error;
    default: return "right";
  }
}

export const tidy: TidyPart = (desk, finishedRun) => {
  const { context, rules, notes } = desk, looks = lookingAt(desk), refuse = tidyAll.refuses;
  const began = (run: Run) => run.original ?? run.$.made.at!;
  const newestFirst = () => [...context.own.all(runs)].reverse().sort((a, b) => Date.parse(began(b)) - Date.parse(began(a)));
  let isBusy = false;

  const nameOf = (place: string | undefined, at = context.now()) => {
    const when = new Date(at), two = (part: number) => String(part).padStart(2, "0");
    return [`${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}:${two(when.getMinutes())}`, ...place === undefined ? [] : [place]].join(" · ");
  };
  const keep = async (run: RunKey, values: SavedRun) => { await context.own.call(saveRun, { run, ...values }); };
  const visible = (run: Run, mayRead: MayRead) => run.steps.every(({ path }) => mayRead(path));
  function kept(run: RunKey, mayRead: MayRead): Run {
    const found = context.own.get(runs, run);
    if (!found || !visible(found, mayRead)) throw new Refusal("no-run", undoTidy.refuses["no-run"]);
    return found;
  }
  function told(run: Run, after = 0): Tidied {
    const { key, name, state, steps } = run;
    const left = steps.flatMap(({ path, left }) => left ? [{ path, why: left }] : []), next = after + MOST;
    return { run: key, name, at: began(run), state, notes: steps.length, left: left.length, rows: left.slice(after, next), next: next < left.length ? next : null };
  }

  function start() {
    if (isBusy) throw new Refusal("running", refuse.running);
    isBusy = true;
  }
  async function* alone(work: () => AsyncGenerator<Progress, Tidied>): AsyncGenerator<Progress, Tidied> {
    start();
    try { return yield* work(); } finally { isBusy = false; }
  }

  /** The way back is on the disk before the first note is touched, or no note is. */
  async function begin(run: RunKey, name: string, steps: readonly Step[], single = false): Promise<void> {
    try { await keep(run, { name, state: "writing", steps, stopped: false, single }); } catch { throw new Refusal("no-way-back", refuse["no-way-back"]); }
  }
  async function newerSteps(run: Run) {
    const byPath = new Map<string, Step[]>();
    for (const newer of newestFirst()) {
      if (newer.key === run.key) break;
      for (const step of newer.steps) {
        if (newer.state === "undone" ? !step.left : step.left) continue;
        const matches = byPath.get(step.path);
        if (matches) matches.push(step);
        else byPath.set(step.path, [step]);
      }
      await context.work.breathe();
    }
    return ({ path, after, below }: Step) => byPath.get(path)?.some(step => step.after === after && step.below === below);
  }

  /** Where the notes are by now that somebody has moved or renamed: each is known by its whole text, and one that stands there twice is known by nothing. */
  async function* whereabouts(gone: readonly Step[], to: Side, taken: ReadonlySet<string>, mayRead: MayRead): AsyncGenerator<Progress, ReadonlyMap<string, string>> {
    const vault = context.use(files), all = [...vault.all()].filter(({ path, folder }) => !folder && /\.md$/i.test(path) && !taken.has(path) && mayRead(path)), found = new Map<string, Readonly<{ [Of in Side]: string[] }>>(gone.map(({ path }) => [path, { before: [], after: [] }]));
    for (const [at, { path }] of all.entries()) {
      const text = await readVisibleFile(vault, path, mayRead);
      if (text !== null) for (const step of gone) { const side = sideOf(step, text); if (side) found.get(step.path)![side].push(path); }
      await context.work.breathe();
      if (at % 50 === 0) yield { done: at, of: all.length };
    }
    return new Map([...found].flatMap(([path, sides]) => { const [now, ...more] = sides[to === "after" ? "before" : "after"].length ? sides[to === "after" ? "before" : "after"] : sides[to]; return now === undefined || more.length ? [] : [[path, now] as const]; }));
  }

  /**
   * Brings every note of a run to one side. Where a note stands is read from the note, so a run that broke off is simply done again.
   * While it lasts, `left` marks the notes that this pass has nothing to do with; afterwards those that it couldn't bring there.
   */
  async function* bringAll<Input>(run: Run, to: Side, work: ManagedWork<Input>, mayRead: MayRead): AsyncGenerator<Progress, Tidied> {
    const { key, name } = run, { turn } = work, again = run.state === "undone", stopped = turn.via === "automatic";
    const steps = again ? run.steps.map(({ left, ...step }): Step => left ? step : { ...step, left: "changed" }) : run.steps;
    const state = to === "after" ? "writing" : "undoing";
    let isDone = false;
    try {
      const door = await notes, after: Step[] = [];
      if (run.state !== state || run.stopped !== stopped) await keep(key, { name, state, steps, stopped });
      const newer = to === "before" ? await newerSteps(run) : null;
      const one = async (step: Step): Promise<Step["left"]> => {
        turn.signal.throwIfAborted();
        if (to === "after" && !run.single && !localRights(context, turn.by).maintains) throw new Refusal("not-yours", refuse["not-yours"]);
        if (!mayRead(step.path)) return "right";
        if (newer?.(step)) return "newer";
        if (desk.isLeftAlone(step.path)) return "alone";
        const scheme = desk.schemeOf(step.path);
        const isAlone = to === "after" && (scheme === "none" || step.scheme !== undefined && scheme !== step.scheme);
        try {
          if (isAlone) return sideOf(step, (await door.read({ file: step.path }, turn)).text) === to ? undefined : "alone";
          return await bring(context, door, step, to, work) === null ? "changed" : undefined;
        } catch (error) { turn.signal.throwIfAborted(); return whyLeft(error); }
      };
      for (const [at, { left, ...step }] of steps.entries()) {
        const why = left ? to === "after" ? left : undefined : await one(step);
        after.push(why ? { ...step, left: why } : step);
        await context.work.breathe();
        yield { done: at + 1, of: steps.length };
      }
      const gone = after.filter(({ left }) => left === "gone");
      if (to === "before" && gone.length) {
        const now = yield* whereabouts(gone, to, new Set(steps.map(({ path }) => path)), mayRead);
        for (const [at, { left, ...step }] of after.entries()) {
          const path = left === "gone" ? now.get(step.path) : undefined;
          if (path === undefined) continue;
          const why = await one({ ...step, path });
          after[at] = why ? { ...step, left: why } : step;
        }
      }
      await keep(key, { name, state: to === "after" ? "done" : "undone", steps: after, stopped: false });
      isDone = true;
      const result = told(kept(key, mayRead));
      finishedRun?.(result);
      return result;
    } finally {
      if (!isDone && !context.signal.aborted) await keep(key, { name, state, steps, stopped: true });
    }
  }

  /** What the end of the app has broken off is finished at the next start, once. What a person has stopped waits for him. */
  const ui = context.has(screens) ? context.use(screens) : undefined;
  let isStarted = false;
  const recover = (session?: AbortSignal) => {
    if (isStarted || context.signal.aborted || session?.aborted) return;
    isStarted = true;
    context.work.once("broken off", "idle", async job => {
      if (session?.aborted) return;
      for (const { key, state, stopped } of [...context.own.all(runs)]) {
        if (session?.aborted) return;
        if (!stopped && (state === "writing" || state === "undoing")) await job.call(continueTidy, { run: key });
      }
    });
  };
  if (ui?.whenAttached) context.defer(ui.whenAttached(recover));
  else recover();

  return {
    ...oldRuns(desk, nameOf, keep, looks.forCaller),
    listChanges: looks.listChanges,
    async listRuns(_, eye) {
      const mayRead = await looks.forReader(eye);
      return { runs: newestFirst().filter(run => visible(run, mayRead)).map(run => { const { rows: _, next: __, ...ran } = told(run); return ran; }) };
    },
    async getRun({ run, after }, eye) { return told(kept(run, await looks.forReader(eye)), after); },
    saveRun(tx, { run, ...values }) {
      const { state, steps, stopped } = values;
      if (tx.get(runs, run)) tx.change(runs, run, { state, steps, stopped });
      else tx.create(runs, values, { key: run });
    },
    tidyNote: { async run(input, turn) {
      const { path: asked, removeTags = [], removeProperties = [], dryRun = false } = input, door = await notes;
      const { path, text } = await door.read({ file: asked }, turn), scheme = desk.schemeOf(path), refused = (code: keyof typeof refusals) => new Refusal(code, refusals[code], { path });
      if (scheme === "none") throw refused("no-properties");
      if (desk.isLeftAlone(path)) throw refused("left");
      const plan = rules.tidy({ path, text, scheme }, { tags: new Set(removeTags), properties: new Set(removeProperties) }), why = plan.refused === "drawing" ? null : refusedIn(plan, !text.slice(plan.before.length).trim());
      if (plan.refused === "drawing") throw refused("left");
      const row = rowOf(path, plan, why);
      if (why !== null && !dryRun) {
        const { says, line } = plan.stands ?? { says: { zh: reasons[why].zh + "。", en: reasons[why].en + "." }, line: null };
        throw new Refusal("unclear", { zh: `“${path}”保持原样：${says.zh}`, en: `"${path}" stays as it is: ${says.en}` }, { path, why, ...line !== null && { stands: { path, line } } });
      }
      if (dryRun || plan.before === plan.after) return row;
      authorizeStep(context, turn.by, path, text, plan.after + text.slice(plan.before.length));
      const step = { ...stepOf(path, text, plan), scheme }, run: RunKey = `run:${digest(JSON.stringify([context.device, context.now(), step]))}`, name = nameOf(path);
      start();
      try {
        await begin(run, name, [step], true);
        let left: Step["left"], finished = false;
        try {
          const stood = await bring(context, door, step, "after", { operation: tidyNote, input, turn }).catch((error: unknown) => {
            if (!turn.signal.aborted) left = whyLeft(error);
            throw error;
          });
          if (stood === null) { left = "changed"; throw refused("changed"); }
          finished = true;
          return { ...row, run };
        } finally {
          if (!context.signal.aborted) {
            const stopped = !finished && !left;
            await keep(run, { name, state: stopped ? "writing" : "done", steps: [left ? { ...step, left } : step], stopped });
            if (finished) finishedRun?.(told(kept(run, () => true)));
          }
        }
      } finally { isBusy = false; }
    } },
    tidyAll: { async *run(input, turn) {
      const { look, notes: many, folder = null, removeTags, removeProperties } = input, run: RunKey = `run:${digest(JSON.stringify([look, many, folder, removeTags, removeProperties]))}`, before = context.own.get(runs, run);
      if (!localRights(context, turn.by).maintains) throw new Refusal("not-yours", refuse["not-yours"]);
      const mayRead = await looks.forCaller(turn);
      if (before && !visible(before, mayRead)) throw lookAgain();
      if (before?.state === "done") return told(before);
      if (before && before.state !== "writing") throw lookAgain();
      return yield* alone(async function* () {
        if (!before) {
          const shown = looks.of(input, mayRead), name = nameOf(input.folder);
          if (!shown) throw lookAgain();
          if (!shown.steps.length) return { run, name, at: new Date(context.now()).toISOString() as Tidied["at"], state: "done", notes: 0, left: 0, rows: [], next: null };
          await begin(run, name, shown.steps);
        }
        return yield* bringAll(kept(run, mayRead), "after", { operation: tidyAll, input, turn }, mayRead);
      });
    } },
    continueTidy: { async *run(input, turn) {
      const mayRead = await looks.forCaller(turn), run = kept(input.run, mayRead), { state } = run;
      return state === "writing" || state === "undoing" ? yield* alone(() => bringAll(run, state === "writing" ? "after" : "before", { operation: continueTidy, input, turn }, mayRead)) : told(run);
    } },
    undoTidy: { async *run(input, turn) {
      const mayRead = await looks.forCaller(turn), run = kept(input.run, mayRead);
      return run.state === "undone" && !run.steps.some(({ left }) => left) ? told(run) : yield* alone(() => bringAll(run, "before", { operation: undoTidy, input, turn }, mayRead));
    } },
  };
};
