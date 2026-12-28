import {
  anchorModule,
  createAnchor,
  moveAnchor,
  notSelected,
  passages,
  seen,
  setSeen,
  setStep,
  versionHistory,
  type AnchorKey,
  type Anchors,
  type Evidence,
  type FileKey,
  type PassageNow,
  type PassageReport,
  type PassageRow,
  type Place,
  type Selection,
  type Shown,
  type Version,
  type VersionsNeed,
} from "../../contracts/anchor.ts";
import { implement, Refusal, type Context, type Eye, type Moment, type Stop } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import type { HistoryAnswer, TrailStart, Wanted } from "../../shared/passage/index.ts";
import { createNoteManager, type NoteState } from "./notes.ts";
import {
  choicesOf,
  fileOfPlace,
  nameOf,
  normalizeText,
  pick,
  projectNow,
  projectWas,
  sameEvidence,
  shownOf,
  spotSpan,
  stepOf,
  textAtSpot,
  toStanding,
  toStoredStep,
  trail,
  validEvidence,
  type EngineStanding,
  type GoneLast,
  type HistoryStatus,
} from "./rules.ts";

export interface AnchorOptions {
  readonly history?: () => VersionsNeed | undefined;
}

type MovePlan =
  | { readonly kind: "missing" }
  | { readonly kind: "original"; readonly file: FileKey }
  | { readonly kind: "chosen"; readonly file: FileKey; readonly evidence: Evidence };

export function createAnchorModule(options: AnchorOptions = {}) {
  return implement(anchorModule, (context: Context) => {
    const notes = createNoteManager(context);

    let historyProvider: VersionsNeed | undefined;
    let historyGen = 0;
    const stopHistory = context.items(versionHistory, items => {
      const turn = ++historyGen;
      const item = items[0];
      if (!item) {
        historyProvider = undefined;
        return;
      }
      if (item.code) {
        historyProvider = item.code;
        return;
      }
      historyProvider = undefined;
      void item.load().then(
        code => {
          if (turn === historyGen && !context.signal.aborted) historyProvider = code;
        },
        () => {},
      );
    });

    const getHistory = (): VersionsNeed | undefined => options.history?.() ?? historyProvider;

    interface WatchEntry {
      readonly file: FileKey;
      readonly show: (all: ReadonlyMap<AnchorKey, Shown>) => void;
      token: number;
      active: boolean;
    }

    const watchers = new Set<WatchEntry>();
    let stopPassagesLive: Stop | undefined;
    let stopSeenLive: Stop | undefined;
    let stopNoteChanges: (() => void) | undefined;

    const refreshWatcher = (entry: WatchEntry) => {
      if (!entry.active || context.signal.aborted) return;
      const token = ++entry.token;
      void (async () => {
        await notes.ready;
        if (!entry.active || entry.token !== token || context.signal.aborted) return;
        const state = await notes.current(entry.file);
        if (!entry.active || entry.token !== token || context.signal.aborted) return;
        const map = new Map<AnchorKey, Shown>();
        for (const row of context.all(passages)) {
          if (!row.file || !notes.same(row.file, entry.file)) continue;
          const wrote = context.wrote(passages, row.key, "chosen");
          const choices = choicesOf(row, wrote);
          const was = projectWas(row);
          if (state.is !== "here") {
            map.set(row.key, {
              standing: { is: "gone", near: null },
              target: null,
              choices,
              at: null,
              span: null,
              version: null,
              was,
              now: { is: state.is },
            });
            continue;
          }
          const seenRow = context.get(seen, row.key);
          const seenStep = notes.effectiveSeenStep(row, seenRow);
          const { snapshot } = state;
          const { standing, target } = shownOf(
            { file: snapshot.file, version: snapshot.version, tree: snapshot.tree },
            row,
            seenStep,
            (a, b) => notes.same(a, b),
          );
          const { at, span } = spotSpan(snapshot.tree, standing);
          const historyState: HistoryStatus | null = standing.is === "gone" && !getHistory() ? "no-source" : null;
          const now = projectNow(
            { file: snapshot.file, version: snapshot.version, tree: snapshot.tree },
            standing,
            target,
            seenRow,
            historyState,
          );
          map.set(row.key, {
            standing: toStanding(standing),
            target,
            choices,
            at,
            span,
            version: snapshot.version,
            was,
            now,
          });
        }
        if (!entry.active || entry.token !== token || context.signal.aborted) return;
        entry.show(map);
      })();
    };

    const refreshMatching = (affectedFiles: readonly FileKey[] | null) => {
      for (const entry of [...watchers]) {
        if (affectedFiles === null || affectedFiles.some(file => notes.same(file, entry.file))) {
          refreshWatcher(entry);
        }
      }
    };

    const ensureWatchStreams = () => {
      if (stopPassagesLive) return;
      stopPassagesLive = context.live(passages, {}, () => {
        refreshMatching(null);
      });
      stopSeenLive = context.live(seen, {}, () => {
        refreshMatching(null);
      });
      stopNoteChanges = notes.onChange(affected => {
        refreshMatching(affected);
      });
    };

    const releaseWatchStreams = () => {
      if (watchers.size > 0) return;
      stopPassagesLive?.();
      stopPassagesLive = undefined;
      stopSeenLive?.();
      stopSeenLive = undefined;
      stopNoteChanges?.();
      stopNoteChanges = undefined;
    };

    const anchorsApi: Anchors = {
      async read(at: Place, since: Version, span?: Selection["span"]): Promise<{ readonly file: FileKey; readonly read: Evidence }> {
        const file = fileOfPlace(at);
        if (!file || !file.startsWith("file:")) {
          throw new Refusal("unproven", notSelected.unproven);
        }
        const snapshot = await notes.snapshotAt(file, since);
        if (!snapshot) {
          throw new Refusal("stale", notSelected.stale);
        }
        const picked = pick(snapshot.tree, { at, since, ...(span !== undefined ? { span } : {}) });
        if (!picked) {
          throw new Refusal("unproven", notSelected.unproven);
        }
        return { file, read: picked };
      },
      watch(file: FileKey, show: (all: ReadonlyMap<AnchorKey, Shown>) => void): () => void {
        const entry: WatchEntry = { file, show, token: 0, active: true };
        watchers.add(entry);
        ensureWatchStreams();
        refreshWatcher(entry);
        return () => {
          entry.active = false;
          entry.token += 1;
          watchers.delete(entry);
          releaseWatchStreams();
        };
      },
      see(file: FileKey, rawText: string, edits) {
        return notes.see(file, rawText, edits);
      },
      versionOf(rawText: string): Version {
        return notes.versionOfRaw(rawText);
      },
    };

    context.defer(() => {
      historyGen += 1;
      stopHistory();
      for (const entry of watchers) {
        entry.active = false;
        entry.token += 1;
      }
      watchers.clear();
      releaseWatchStreams();
      notes.dispose();
    });

    const resolveBatch = async (anchorKeys: readonly AnchorKey[], eye: Eye): Promise<PassageReport[]> => {
      await notes.ready;

      const fileStates = new Map<FileKey, NoteState>();
      const readState = async (file: FileKey): Promise<NoteState> => {
        const canon = notes.canonical(file);
        const existing = fileStates.get(canon);
        if (existing) return existing;
        const state = await notes.current(canon);
        fileStates.set(canon, state);
        return state;
      };

      interface Pending {
        readonly anchor: AnchorKey;
        readonly row: PassageRow | undefined;
        readonly state: NoteState | null;
        standing: EngineStanding | null;
        target: ReturnType<typeof shownOf>["target"];
        historyState: HistoryStatus | null;
        lastInfo: GoneLast | null;
      }

      const items: Pending[] = [];
      const starts: TrailStart<Place, Version>[] = [];
      const byAnchor = new Map<AnchorKey, Pending>();

      for (const anchor of anchorKeys) {
        const row = eye.get(passages, anchor);
        if (!row) {
          items.push({ anchor, row: undefined, state: null, standing: null, target: null, historyState: null, lastInfo: null });
          continue;
        }
        if (!row.file) {
          items.push({ anchor, row, state: { is: "unknown" }, standing: null, target: null, historyState: null, lastInfo: null });
          continue;
        }
        const state = await readState(row.file);
        if (state.is !== "here") {
          items.push({ anchor, row, state, standing: null, target: null, historyState: null, lastInfo: null });
          continue;
        }
        const seenRow = eye.get(seen, anchor);
        const seenStep = notes.effectiveSeenStep(row, seenRow);
        const { snapshot } = state;
        const { standing, target } = shownOf(
          { file: snapshot.file, version: snapshot.version, tree: snapshot.tree },
          row,
          seenStep,
          (a, b) => notes.same(a, b),
        );
        const pending: Pending = {
          anchor,
          row,
          state,
          standing,
          target,
          historyState: null,
          lastInfo: null,
        };
        items.push(pending);
        byAnchor.set(anchor, pending);

        if ((standing.is === "gone" || standing.is === "rewritten") && row.$.open.length === 0) {
          const basis = row.chosen ?? row.read;
          if (basis && basis.sum && basis.version !== snapshot.version) {
            if (getHistory()) {
              starts.push({
                key: anchor,
                file: snapshot.file,
                from: {
                  place: basis.place,
                  around: basis.around ?? null,
                  version: basis.version,
                  span: basis.span ?? null,
                },
                to: snapshot.version,
              });
            } else if (standing.is === "gone") {
              pending.historyState = "no-source";
            }
          }
        }
      }

      const provider = getHistory();
      if (starts.length > 0 && provider) {
        const versionMeta = new Map<string, { readonly at: Moment | null; readonly tree: MarkdownTree }>();
        const results = await trail(starts, async (wanted: readonly Wanted<Version>[]): Promise<readonly HistoryAnswer<MarkdownTree, Version>[]> => {
          const given = await provider.getVersions(wanted, eye.signal);
          return given.map((entry, idx) => {
            if (entry.is !== "versions") return entry;
            const want = wanted[idx]!;
            const file = want.file;
            const currentState = fileStates.get(notes.canonical(file));
            const currentSnap = currentState && currentState.is === "here" ? currentState.snapshot : null;
            const texts = entry.texts.map(item => {
              const normalized = normalizeText(item.text);
              const cacheKey = `${file}|${item.version}`;
              const existing = versionMeta.get(cacheKey);
              const tree = existing && existing.tree.text === normalized
                ? existing.tree
                : currentSnap && currentSnap.version === item.version && currentSnap.text === normalized
                  ? currentSnap.tree
                  : parse(normalized);
              versionMeta.set(cacheKey, { at: item.at ?? existing?.at ?? null, tree });
              return { version: item.version, tree, more: item.more };
            });
            const tail = texts[texts.length - 1];
            if (
              currentSnap
              && want.to === currentSnap.version
              && tail
              && !tail.more
              && !texts.some(one => one.version === currentSnap.version)
            ) {
              const cacheKey = `${file}|${currentSnap.version}`;
              if (!versionMeta.has(cacheKey)) versionMeta.set(cacheKey, { at: null, tree: currentSnap.tree });
              texts.push({ version: currentSnap.version, tree: currentSnap.tree, more: false });
            }
            return { is: "versions" as const, texts };
          });
        });

        for (const [key, result] of results) {
          const item = byAnchor.get(key as AnchorKey);
          if (!item || !item.row || !item.state || item.state.is !== "here") continue;
          const basis = item.row.chosen ?? item.row.read;
          if (!basis) continue;
          if (result.is === "here") {
            const { snapshot } = item.state;
            const basisEngine = { ...basis, around: basis.around ?? null, span: basis.span ?? null };
            const trailStep = stepOf(snapshot.tree, snapshot.file, snapshot.version, basisEngine, result.at, false);
            const resolved = shownOf(
              { file: snapshot.file, version: snapshot.version, tree: snapshot.tree },
              item.row,
              trailStep,
              (a, b) => notes.same(a, b),
            );
            item.standing = resolved.standing.is === "here"
              ? { ...resolved.standing, proven: false }
              : resolved.standing;
            item.target = null;
          } else if (result.is === "ended") {
            const meta = versionMeta.get(`${item.state.snapshot.file}|${result.last}`);
            item.lastInfo = {
              version: result.last,
              at: meta?.at ?? null,
              text: meta && result.at ? textAtSpot(meta.tree, result.at) : null,
            };
          } else {
            item.historyState = result.is;
          }
        }
      }

      return items.map(item => {
        if (!item.row) {
          const fate = eye.fate(passages, item.anchor);
          const stateIs: "deleted" | "on-its-way" | "unknown" = fate === "here" ? "unknown" : fate;
          return {
            anchor: item.anchor,
            file: null,
            was: null,
            choices: [],
            now: { is: stateIs },
          };
        }
        const wrote = eye.wrote(passages, item.anchor, "chosen");
        const choices = [...choicesOf(item.row, wrote)];
        const was = projectWas(item.row);
        if (!item.state || item.state.is !== "here" || !item.standing) {
          const stateIs: "deleted" | "on-its-way" | "unknown" = item.state && item.state.is !== "here" ? item.state.is : "unknown";
          return {
            anchor: item.anchor,
            file: item.row.file,
            was,
            choices,
            now: { is: stateIs },
          };
        }
        const seenRow = eye.get(seen, item.anchor);
        const now: PassageNow = projectNow(
          { file: item.state.snapshot.file, version: item.state.snapshot.version, tree: item.state.snapshot.tree },
          item.standing,
          item.target,
          seenRow,
          item.historyState,
          item.lastInfo,
        );
        return {
          anchor: item.anchor,
          file: item.row.file,
          was,
          choices,
          now,
        };
      });
    };

    return {
      operations: {
        createAnchor(tx, { file, read, anchor }) {
          if (notes.privacy(file) !== "shared") {
            throw new Refusal("private", createAnchor.refuses.private);
          }
          const placeFile = fileOfPlace(read.place);
          if (!placeFile || !placeFile.startsWith("file:") || !notes.same(placeFile, file)) {
            throw new Refusal("other-note", createAnchor.refuses["other-note"]);
          }
          if (read.around) {
            const aroundFile = fileOfPlace(read.around);
            if (!aroundFile || !aroundFile.startsWith("file:") || !notes.same(aroundFile, file)) {
              throw new Refusal("other-note", createAnchor.refuses["other-note"]);
            }
          }
          if (!validEvidence(read)) {
            throw new Refusal("invalid", { zh: "原文证据与摘要或长度不一致", en: "Passage evidence does not match its digest or length" });
          }
          if (anchor !== undefined) {
            const existing = tx.get(passages, anchor);
            if (existing) {
              if (existing.file && notes.same(existing.file, file) && sameEvidence(existing.read, read)) {
                return { anchor };
              }
              throw new Refusal("taken", createAnchor.refuses.taken);
            }
            if (tx.fate(passages, anchor) !== "unknown") {
              throw new Refusal("taken", createAnchor.refuses.taken);
            }
            tx.create(passages, { file, read }, { key: anchor });
            return { anchor };
          }
          const created = tx.create(passages, { file, read });
          return { anchor: created };
        },
        async getPassage({ anchors: list }, eye) {
          return { passages: await resolveBatch(list, eye) };
        },
        moveAnchor: {
          async look({ anchor, to }, eye): Promise<MovePlan> {
            const row = eye.get(passages, anchor);
            if (!row) return { kind: "missing" };
            await notes.ready;
            if (!row.file || notes.privacy(row.file) !== "shared") {
              throw new Refusal("private", moveAnchor.refuses.private);
            }
            if (!to) return { kind: "original", file: row.file };
            const toFile = fileOfPlace(to.at);
            if (!toFile || !toFile.startsWith("file:")) {
              throw new Refusal("unproven", notSelected.unproven);
            }
            if (!notes.same(toFile, row.file)) {
              throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
            }
            if (notes.privacy(toFile) !== "shared") {
              throw new Refusal("private", moveAnchor.refuses.private);
            }
            const snapshot = await notes.snapshotAt(toFile, to.since);
            if (!snapshot) {
              throw new Refusal("stale", notSelected.stale);
            }
            const picked = pick(snapshot.tree, to);
            if (!picked) {
              throw new Refusal("unproven", notSelected.unproven);
            }
            return { kind: "chosen", file: toFile, evidence: picked };
          },
          do(tx, { anchor }, plan: MovePlan) {
            const live = tx.need(passages, anchor);
            if (!live.file || notes.privacy(live.file) !== "shared") {
              throw new Refusal("private", moveAnchor.refuses.private);
            }
            if (plan.kind === "original") {
              if (!notes.same(plan.file, live.file)) {
                throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              }
              tx.change(passages, anchor, { chosen: null });
              return;
            }
            if (plan.kind === "chosen") {
              if (!notes.same(plan.file, live.file)) {
                throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              }
              if (notes.privacy(plan.file) !== "shared") {
                throw new Refusal("private", moveAnchor.refuses.private);
              }
              tx.change(passages, anchor, { chosen: plan.evidence });
            }
          },
        },
        setSeen: {
          async look({ anchor }) {
            return notes.followedStepOf(anchor);
          },
          do(tx, { anchor }, local) {
            if (tx.by.agent || !local) throw new Refusal("not-seen", setSeen.refuses["not-seen"]);
            const row = tx.need(passages, anchor);
            const basis = row.chosen ?? row.read;
            if (!basis || local.of !== nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null })) {
              throw new Refusal("not-seen", setSeen.refuses["not-seen"]);
            }
            const stored = toStoredStep(local);
            const existing = tx.get(seen, anchor);
            if (existing) {
              tx.change(seen, anchor, { step: stored, checked: local.version, is: "here", ended: null });
            } else {
              tx.create(seen, { step: stored, checked: local.version, is: "here", ended: null }, { key: anchor });
            }
          },
        },
        setStep: {
          async look({ anchor }, eye) {
            await notes.ready;
            const row = eye.get(passages, anchor);
            if (row && (!row.file || notes.privacy(row.file) !== "shared")) {
              throw new Refusal("private", setStep.refuses.private);
            }
            return notes.followedStepOf(anchor);
          },
          do(tx, { anchor }, local) {
            const row = tx.need(passages, anchor);
            if (!row.file || notes.privacy(row.file) !== "shared") {
              throw new Refusal("private", setStep.refuses.private);
            }
            if (tx.by.agent || !local || !local.sure) throw new Refusal("not-seen", setStep.refuses["not-seen"]);
            const basis = row.chosen ?? row.read;
            if (!basis || local.of !== nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null })) {
              throw new Refusal("not-seen", setStep.refuses["not-seen"]);
            }
            const stored = toStoredStep(local);
            if (row.step && JSON.stringify(row.step) === JSON.stringify(stored)) return;
            tx.change(passages, anchor, { step: stored });
          },
        },
      },
      gives: {
        "anchor.anchors": anchorsApi,
      },
    };
  });
}

export default createAnchorModule();
