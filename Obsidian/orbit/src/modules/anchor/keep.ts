import { passages, rivalChoices, seen, setSeen, type AnchorKey, type FileKey, type PassageRow, type SeenRow, type Shown, type Span, type Step, type Version, type VersionsNeed } from "../../contracts/anchor.ts";
import { leaving, Refusal, type Context, type Eye, type Speaker, type Stop, type Tx } from "../../kernel/index.ts";
import { choicesOf, projectWas, type NameOf } from "../../shared/passage/report.ts";
import { limits } from "../../shared/passage/index.ts";
import type { AnchorNoteManager } from "./notes.ts";
import { toStoredStep } from "./rules.ts";
import { basisOf, type shareSteps } from "./share.ts";

type Show = (all: ReadonlyMap<AnchorKey, Shown>) => void;
type Ended = { readonly last: Version; readonly lost: Version };
export interface Judged {
  readonly row: PassageRow;
  readonly shown: Shown;
  readonly ended: Ended | null;
  readonly waiting: boolean;
}
interface Outcome {
  readonly checked: Version;
  readonly basis: string | null;
  readonly span: Span | null;
  readonly step: Step | null;
  readonly is: "here" | "gone" | "rewritten" | "unsure";
  readonly ended: Ended | null;
}
interface Entry {
  readonly file: FileKey;
  readonly listeners: Set<Show>;
  turn: number;
  waiting: boolean;
  checking: boolean;
}
type Plan = { readonly row: PassageRow; readonly data: Outcome };
type Batch = { readonly anchors: readonly AnchorKey[] };
const notSeen = () => new Refusal("not-seen", setSeen.refuses["not-seen"]);

function unchanged(before: SeenRow | undefined, data: Outcome): boolean {
  return !!before && before.checked === data.checked && before.basis === data.basis && before.is === data.is
    && before.span?.from === data.span?.from && before.span?.to === data.span?.to
    && before.ended?.last === data.ended?.last && before.ended?.lost === data.ended?.lost
    && before.step?.of === data.step?.of && before.step?.version === data.step?.version
    && before.step?.place === data.step?.place && before.step?.blocks === data.step?.blocks
    && before.step?.sure === data.step?.sure && before.step?.span?.from === data.step?.span?.from
    && before.step?.span?.to === data.step?.span?.to;
}

export function keepPlaces(
  context: Context, notes: AnchorNoteManager, sharing: ReturnType<typeof shareSteps>,
  provider: () => VersionsNeed | undefined, nameOf: NameOf, judge: (keys: readonly AnchorKey[]) => Promise<readonly Judged[]>,
) {
  const watching = new Map<FileKey, Entry>();
  const pending = new Map<FileKey, Map<AnchorKey, Plan>>();
  const earliest = new Map<FileKey, number>();
  const finishing = new Set<FileKey>();
  let offNotes: Stop | undefined, offRows: Stop | undefined, offArrival: Stop | undefined;
  let arrivals = 0;

  const operation = {
    async look({ anchors }: Batch, eye: Eye): Promise<Plan[]> {
      if (eye.by.agent || !anchors.length) throw notSeen();
      return [...new Set(anchors)].map(anchor => {
        const row = eye.get(passages, anchor);
        if (!row?.file) throw notSeen();
        const planned = pending.get(notes.canonical(row.file, eye))?.get(anchor);
        if (planned) return planned;
        const local = notes.followedStepOf(anchor);
        if (!local?.sure || local.of !== basisOf(row) || !notes.isCurrent(row.file, local.version)) throw notSeen();
        return { row, data: { step: toStoredStep(local), checked: local.version, span: local.span, basis: local.of, is: "here", ended: null } };
      });
    },
    do(tx: Tx, _: Batch, plans: Plan[]) {
      if (tx.by.agent) throw notSeen();
      for (const { row, data } of plans) {
        const live = tx.get(passages, row.key);
        if (!live?.file || row.$.revision !== live.$.revision || !notes.isCurrent(live.file, data.checked)) continue;
        const scope = notes.privacy(live.file, tx.visible);
        if (scope === "unknown" || live.$.private !== (scope === "private")) continue;
        const before = tx.get(seen, row.key);
        if (unchanged(before, data)) continue;
        if (before) tx.change(seen, row.key, data);
        else tx.create(seen, data, { key: row.key });
      }
    },
  };

  const key = (file: FileKey) => "remember:" + file;
  const flush = async (file: FileKey, caller: Speaker, leaving = false) => {
    context.work.forget(key(file));
    if (finishing.delete(file)) {
      const latest = await judge(notes.passagesOf(file).map(row => row.key));
      remember(file, latest, true);
    }
    const batch = pending.get(file);
    if (leaving) earliest.delete(file);
    if (!batch) return;
    if (!leaving) earliest.set(file, context.now() + limits.shareEvery);
    try {
      await caller.call(setSeen, { anchors: [...batch.keys()] });
    } finally {
      if (batch === pending.get(file)) pending.delete(file);
      else if (pending.has(file)) schedule(file, true);
    }
  };
  const schedule = (file: FileKey, saved: boolean) => {
    const delay = (earliest.get(file) ?? 0) - context.now();
    if (delay <= 0 && saved) context.work.once(key(file), "soon", caller => flush(file, caller));
    else context.work.after(delay > 0 ? delay : limits.shareEvery, key(file), caller => flush(file, caller));
  };
  context.hear(leaving, async (_, caller) => {
    for (const entry of watching.values()) if (entry.checking) finishing.add(notes.canonical(entry.file));
    for (const file of new Set([...pending.keys(), ...finishing])) await flush(file, caller, true);
  });

  function remember(file: FileKey, judged: readonly Judged[], final = false) {
    const batch = new Map<AnchorKey, Plan>();
    for (const { row, shown, ended } of judged) {
      const { version, standing } = shown;
      if (!version || standing.is === "looking") continue;
      const before = context.get(seen, row.key), basis = basisOf(row), local = notes.followedStepOf(row.key);
      const step = local?.sure && local.of === basis && local.version === version && standing.is === "here" && standing.proven
        ? toStoredStep(local) : before?.step?.of === basis ? before.step : null;
      const data: Outcome = {
        checked: version, basis, is: standing.is, step, ended, span: standing.is === "here" ? shown.span : null,
      };
      if (!unchanged(before, data)) batch.set(row.key, { row, data });
    }
    const saved = notes.isSaved(file);
    if (saved && !final) sharing.saved(file);
    if (!batch.size) {
      pending.delete(file);
      return;
    }
    const first = !pending.has(file);
    pending.set(file, batch);
    if (!final && (first || saved && context.now() >= (earliest.get(file) ?? 0))) schedule(file, saved);
  }

  function cached(file: FileKey) {
    const result = new Map<AnchorKey, Shown>();
    const scope = notes.privacy(file, context);
    if (scope === "unknown") return result;
    for (const row of notes.passagesOf(file)) {
      const memory = context.get(seen, row.key);
      if (row.$.private !== (scope === "private") || row.$.open.length || !memory?.checked || memory.basis !== basisOf(row)) continue;
      result.set(row.key, {
        standing: { is: "looking" }, at: null, target: null, version: memory.checked,
        span: memory.is === "here" ? memory.span ?? null : null,
        choices: choicesOf(row, context.wrote(passages, row.key, "chosen"), rivalChoices(row), nameOf), was: projectWas(row, nameOf),
        now: memory.is === "gone" ? { is: "gone", version: memory.checked } : { is: "unknown" },
      });
    }
    return result;
  }

  function refresh(entry: Entry) {
    entry.turn++;
    entry.checking = true;
    context.work.once("check:" + entry.file, "soon", async () => {
      await notes.ready;
      if (!entry.listeners.size || context.signal.aborted) return;
      const turn = entry.turn, before = arrivals;
      const answers = await judge(notes.passagesOf(entry.file).map(row => row.key));
      if (!entry.listeners.size || entry.turn !== turn || context.signal.aborted) return;
      entry.checking = false;
      entry.waiting = answers.some(one => one.waiting);
      if (entry.waiting && arrivals !== before) return refresh(entry);
      const shown = new Map(answers.map(one => [one.row.key, one.shown]));
      remember(notes.canonical(entry.file), answers);
      for (const listener of entry.listeners) listener(shown);
    });
  }

  function listen() {
    offArrival?.();
    offArrival = watching.size ? provider()?.onArrival?.(() => {
      arrivals++;
      for (const entry of watching.values()) if (entry.waiting) refresh(entry);
    }) : undefined;
  }
  const stop = () => {
    offNotes?.(); offNotes = undefined;
    offRows?.(); offRows = undefined;
    offArrival?.(); offArrival = undefined;
  };
  context.defer(() => {
    stop();
    watching.clear();
    pending.clear();
    finishing.clear();
    earliest.clear();
  });

  return {
    operation,
    providerChanged() {
      listen();
      for (const entry of watching.values()) refresh(entry);
    },
    forget(keys: readonly AnchorKey[]) {
      const drop = new Set(keys);
      for (const [file, batch] of pending) {
        for (const anchor of drop) batch.delete(anchor);
        if (!batch.size) pending.delete(file);
      }
    },
    watch(file: FileKey, show: Show): Stop {
      let entry = watching.get(file);
      if (!entry) {
        entry = { file, listeners: new Set(), waiting: false, checking: false, turn: 0 };
        watching.set(file, entry);
      }
      entry.listeners.add(show);
      if (!offNotes) {
        offNotes = notes.onChange(files => {
          for (const one of watching.values()) if (!files || files.some(key => notes.same(key, one.file))) refresh(one);
        });
        let first = true;
        offRows = context.live(passages, {}, () => {
          if (first) { first = false; return; }
          for (const one of watching.values()) refresh(one);
        });
        listen();
      }
      const known = cached(file);
      if (known.size) show(known);
      refresh(entry);
      return () => {
        if (!entry.listeners.delete(show) || entry.listeners.size) return;
        watching.delete(file);
        const canon = notes.canonical(file);
        if (![...watching.keys()].some(other => notes.same(file, other))) {
          earliest.delete(canon);
          if (entry.checking) finishing.add(canon);
          if (pending.has(canon) || finishing.has(canon)) context.work.once(key(canon), "now", caller => flush(canon, caller, true));
          sharing.left(file);
        }
        if (!watching.size) stop();
      };
    },
  };
}
