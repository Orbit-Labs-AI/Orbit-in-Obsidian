import { oldPassages } from "./old.ts";
import { oldPassagesWriter } from "../../contracts/anchor.ts";
import {
  anchorModule, createAnchor, moveAnchor, notSelected, passages, seen, setSeen, setStep, versionHistory,
  type AnchorKey, type Anchors, type Evidence, type FileKey, type PassageNow, type PassageReport,
  type PassageRow, type Place, type Selection, type Shown, type Version, type VersionsNeed,
} from "../../contracts/anchor.ts";
import { implement, Refusal, type Context, type Eye, type Look, type Moment, type Stop } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import type { HistoryAnswer, TrailStart, Wanted } from "../../shared/passage/index.ts";
import { createNoteManager, watchLatest, type NoteState } from "./notes.ts";
import {
  choicesOf, fileOfPlace, nameOf, normalizeText, pick, projectNow, projectWas, sameEvidence, shownOf,
  readEvidence, spotSpan, stand, stepOf, textAtSpot, toStanding, toStoredStep, trail, validEvidence,
  type EngineStanding, type GoneLast, type HistoryStatus,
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
    const historyWatch = watchLatest(context, versionHistory, code => { historyProvider = code; });
    const getHistory = (): VersionsNeed | undefined => options.history?.() ?? historyProvider;

    const MAX_MINTED_READS = 512;
    const mintedReads = new Set<string>();
    const evidenceSignature = (file: FileKey, read: Evidence): string => JSON.stringify([
      notes.canonical(file), read.version, read.place, read.around ?? null,
      read.span ? [read.span.from, read.span.to] : null,
      read.words, read.end, read.length, read.before, read.after, read.headings, read.sum, read.rest,
    ]);
    const rememberRead = (file: FileKey, read: Evidence) => {
      const sig = evidenceSignature(file, read);
      mintedReads.delete(sig);
      mintedReads.add(sig);
      if (mintedReads.size > MAX_MINTED_READS) {
        const oldest = mintedReads.values().next().value;
        if (oldest !== undefined) mintedReads.delete(oldest);
      }
    };

    interface WatchEntry { readonly file: FileKey; readonly show: (all: ReadonlyMap<AnchorKey, Shown>) => void; token: number; active: boolean; }
    const watchers = new Set<WatchEntry>();
    let stopPassagesLive: Stop | undefined, stopSeenLive: Stop | undefined, stopNoteChanges: (() => void) | undefined;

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
          const choices = choicesOf(row, context.wrote(passages, row.key, "chosen"));
          const was = projectWas(row);
          if (state.is !== "here") {
            map.set(row.key, { standing: { is: "gone", near: null }, target: null, choices, at: null, span: null, version: null, was, now: { is: state.is } });
            continue;
          }
          const seenRow = context.get(seen, row.key), { snapshot } = state;
          const { standing, target } = notes.resolvePassage(snapshot, row, seenRow);
          const { at, span } = spotSpan(snapshot.tree, standing);
          const historyState: HistoryStatus | null = standing.is === "gone" && !getHistory() ? "no-source" : null;
          const now = projectNow({ file: snapshot.file, version: snapshot.version, tree: snapshot.tree }, standing, target, seenRow, historyState);
          map.set(row.key, { standing: toStanding(standing), target, choices, at, span, version: snapshot.version, was, now });
        }
        if (entry.active && entry.token === token && !context.signal.aborted) entry.show(map);
      })();
    };

    const refreshMatching = (affectedFiles: readonly FileKey[] | null) => {
      for (const entry of [...watchers]) {
        if (affectedFiles === null || affectedFiles.some(file => notes.same(file, entry.file))) refreshWatcher(entry);
      }
    };

    const ensureWatchStreams = () => {
      if (stopPassagesLive) return;
      stopPassagesLive = context.live(passages, {}, () => refreshMatching(null));
      stopSeenLive = context.live(seen, {}, () => refreshMatching(null));
      stopNoteChanges = notes.onChange(refreshMatching);
    };

    const releaseWatchStreams = () => {
      if (watchers.size > 0) return;
      stopPassagesLive?.(); stopPassagesLive = undefined;
      stopSeenLive?.(); stopSeenLive = undefined;
      stopNoteChanges?.(); stopNoteChanges = undefined;
    };

    const anchorsApi: Anchors = {
      async read(at: Place, since: Version, span?: Selection["span"]): Promise<{ readonly file: FileKey; readonly read: Evidence }> {
        const file = fileOfPlace(at);
        if (!file || !file.startsWith("file:")) throw new Refusal("unproven", notSelected.unproven);
        const snapshot = await notes.snapshotAt(file, since);
        if (!snapshot) throw new Refusal("stale", notSelected.stale);
        const picked = pick(snapshot.tree, { at, since, ...(span !== undefined ? { span } : {}) });
        if (!picked) throw new Refusal("unproven", notSelected.unproven);
        rememberRead(file, picked);
        return { file, read: picked };
      },
      watch(file: FileKey, show: (all: ReadonlyMap<AnchorKey, Shown>) => void): () => void {
        const entry: WatchEntry = { file, show, token: 0, active: true };
        watchers.add(entry);
        ensureWatchStreams();
        refreshWatcher(entry);
        return () => { entry.active = false; entry.token += 1; watchers.delete(entry); releaseWatchStreams(); };
      },
      see: (file, rawText, edits) => notes.see(file, rawText, edits),
      versionOf: rawText => notes.versionOfRaw(rawText),
      async locate(file, version, read) {
        const snapshot = await notes.snapshotAt(file, version);
        if (!snapshot) return null;
        const standing = stand(snapshot.tree, version, {
          read: readEvidence(read), old: null, chosen: null, step: null, seen: null, others: [],
        }, { sameFile: one => notes.same(one, file) });
        return {
          span: standing.is === "here" ? spotSpan(snapshot.tree, standing).span : null,
          changed: standing.is !== "here" || standing.words !== "same",
        };
      },
      report: (list, eye) => resolveBatch(list, eye),
    };

    context.defer(() => {
      historyWatch.dispose();
      for (const entry of watchers) { entry.active = false; entry.token += 1; }
      watchers.clear();
      mintedReads.clear();
      releaseWatchStreams();
      notes.dispose();
    });

    const resolveBatch = async (anchorKeys: readonly AnchorKey[], eye: Eye): Promise<PassageReport[]> => {
      await notes.ready;
      const fileStates = new Map<FileKey, NoteState>();
      const readState = async (file: FileKey): Promise<NoteState> => {
        const canon = notes.canonical(file, eye), existing = fileStates.get(canon);
        if (existing) return existing;
        const state = await notes.current(canon, eye);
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

      const items: Pending[] = [], starts: TrailStart<Place, Version>[] = [], byAnchor = new Map<AnchorKey, Pending>();
      for (const anchor of anchorKeys) {
        const row = eye.get(passages, anchor);
        if (!row || !row.file) {
          items.push({ anchor, row, state: row ? { is: "unknown" } : null, standing: null, target: null, historyState: null, lastInfo: null });
          continue;
        }
        const state = await readState(row.file);
        if (state.is !== "here") {
          items.push({ anchor, row, state, standing: null, target: null, historyState: null, lastInfo: null });
          continue;
        }
        const seenRow = eye.get(seen, anchor), { snapshot } = state;
        const { standing, target } = notes.resolvePassage(snapshot, row, seenRow);
        const pending: Pending = { anchor, row, state, standing, target, historyState: null, lastInfo: null };
        items.push(pending);
        byAnchor.set(anchor, pending);

        if ((standing.is === "gone" || standing.is === "rewritten") && row.$.open.length === 0) {
          const basis = row.chosen ?? row.read;
          if (basis && basis.sum && basis.version !== snapshot.version) {
            if (getHistory()) {
              starts.push({ key: anchor, file: snapshot.file, from: { place: basis.place, around: basis.around ?? null, version: basis.version, span: basis.span ?? null }, to: snapshot.version });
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
            const want = wanted[idx]!, file = want.file;
            const currentState = fileStates.get(notes.canonical(file, eye));
            const currentSnap = currentState?.is === "here" ? currentState.snapshot : null;
            const texts = entry.texts.map(item => {
              const normalized = normalizeText(item.text), cacheKey = `${file}|${item.version}`, existing = versionMeta.get(cacheKey);
              const tree = existing && existing.tree.text === normalized
                ? existing.tree
                : currentSnap && currentSnap.version === item.version && currentSnap.text === normalized ? currentSnap.tree : parse(normalized);
              versionMeta.set(cacheKey, { at: item.at ?? existing?.at ?? null, tree });
              return { version: item.version, tree, more: item.more };
            });
            const tail = texts[texts.length - 1];
            if (currentSnap && want.to === currentSnap.version && tail && !tail.more && !texts.some(one => one.version === currentSnap.version)) {
              const cacheKey = `${file}|${currentSnap.version}`;
              if (!versionMeta.has(cacheKey)) versionMeta.set(cacheKey, { at: null, tree: currentSnap.tree });
              texts.push({ version: currentSnap.version, tree: currentSnap.tree, more: false });
            }
            return { is: "versions" as const, texts };
          });
        });

        for (const [key, result] of results) {
          const item = byAnchor.get(key as AnchorKey);
          if (!item?.row || item.state?.is !== "here") continue;
          const basis = item.row.chosen ?? item.row.read;
          if (!basis) continue;
          if (result.is === "here") {
            const { snapshot } = item.state;
            const trailStep = stepOf(snapshot.tree, snapshot.file, snapshot.version, { ...basis, around: basis.around ?? null, span: basis.span ?? null }, result.at, false);
            const resolved = shownOf({ file: snapshot.file, version: snapshot.version, tree: snapshot.tree }, item.row, trailStep, (a, b) => notes.same(a, b, eye));
            item.standing = resolved.standing.is === "here" ? { ...resolved.standing, proven: false } : resolved.standing;
            item.target = null;
          } else if (result.is === "ended") {
            const meta = versionMeta.get(`${item.state.snapshot.file}|${result.last}`);
            item.lastInfo = { version: result.last, at: meta?.at ?? null, text: meta && result.at ? textAtSpot(meta.tree, result.at) : null };
          } else {
            item.historyState = result.is;
          }
        }
      }

      return items.map(item => {
        if (!item.row) {
          const fate = eye.fate(passages, item.anchor);
          return { anchor: item.anchor, file: null, was: null, choices: [], now: { is: fate === "here" ? "unknown" : fate } };
        }
        const choices = [...choicesOf(item.row, eye.wrote(passages, item.anchor, "chosen"))];
        const was = projectWas(item.row);
        if (item.state?.is !== "here" || !item.standing) {
          return { anchor: item.anchor, file: item.row.file, was, choices, now: { is: item.state && item.state.is !== "here" ? item.state.is : "unknown" } };
        }
        const now: PassageNow = projectNow(
          { file: item.state.snapshot.file, version: item.state.snapshot.version, tree: item.state.snapshot.tree },
          item.standing, item.target, eye.get(seen, item.anchor), item.historyState, item.lastInfo,
        );
        return { anchor: item.anchor, file: item.row.file, was, choices, now };
      });
    };

    const requireShared = (file: FileKey | null | undefined, refusal: (typeof createAnchor.refuses)["private"], eye: Look) => {
      if (!file || notes.privacy(file, eye) !== "shared") throw new Refusal("private", refusal);
      return file;
    };

    return {
      operations: {
        importTeamPassages: oldPassagesWriter.take, importSoloPassages: oldPassagesWriter.take,
        createAnchor(tx, { file, read, anchor }) {
          requireShared(file, createAnchor.refuses.private, tx.visible);
          const placeFile = fileOfPlace(read.place);
          if (!placeFile || !placeFile.startsWith("file:") || !notes.same(placeFile, file, tx.visible)) {
            throw new Refusal("other-note", createAnchor.refuses["other-note"]);
          }
          if (read.around) {
            const aroundFile = fileOfPlace(read.around);
            if (!aroundFile || !aroundFile.startsWith("file:") || !notes.same(aroundFile, file, tx.visible)) {
              throw new Refusal("other-note", createAnchor.refuses["other-note"]);
            }
          }
          if (!validEvidence(read)) {
            throw new Refusal("invalid", { zh: "原文证据与摘要或长度不一致", en: "Passage evidence does not match its digest or length" });
          }
          if (tx.by.agent && !mintedReads.has(evidenceSignature(file, read))) {
            throw new Refusal("invalid", { zh: "原文证据必须来自实际读取的笔记内容", en: "Passage evidence must come from an actual note read" });
          }
          if (anchor !== undefined) {
            const existing = tx.get(passages, anchor);
            if (existing) {
              if (existing.file && notes.same(existing.file, file, tx.visible) && sameEvidence(existing.read, read)) return { anchor };
              throw new Refusal("taken", createAnchor.refuses.taken);
            }
            if (tx.fate(passages, anchor) !== "unknown") throw new Refusal("taken", createAnchor.refuses.taken);
            tx.create(passages, { file, read }, { key: anchor });
            return { anchor };
          }
          return { anchor: tx.create(passages, { file, read }) };
        },
        getPassage: async ({ anchors: list }, eye) => ({ passages: await resolveBatch(list, eye) }),
        moveAnchor: {
          async look({ anchor, to }, eye): Promise<MovePlan> {
            const row = eye.get(passages, anchor);
            if (!row) return { kind: "missing" };
            await notes.ready;
            const rowFile = requireShared(row.file, moveAnchor.refuses.private, eye);
            if (!to) return { kind: "original", file: rowFile };
            const toFile = fileOfPlace(to.at);
            if (!toFile || !toFile.startsWith("file:")) throw new Refusal("unproven", notSelected.unproven);
            if (!notes.same(toFile, rowFile, eye)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
            requireShared(toFile, moveAnchor.refuses.private, eye);
            const snapshot = await notes.snapshotAt(toFile, to.since, eye);
            if (!snapshot) throw new Refusal("stale", notSelected.stale);
            const picked = pick(snapshot.tree, to);
            if (!picked) throw new Refusal("unproven", notSelected.unproven);
            return { kind: "chosen", file: toFile, evidence: picked };
          },
          do(tx, { anchor }, plan: MovePlan) {
            const live = tx.need(passages, anchor);
            const liveFile = requireShared(live.file, moveAnchor.refuses.private, tx.visible);
            if (plan.kind === "original") {
              if (!notes.same(plan.file, liveFile, tx.visible)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              tx.change(passages, anchor, { chosen: null });
              return;
            }
            if (plan.kind === "chosen") {
              if (!notes.same(plan.file, liveFile, tx.visible)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              requireShared(plan.file, moveAnchor.refuses.private, tx.visible);
              tx.change(passages, anchor, { chosen: plan.evidence });
            }
          },
        },
        setSeen: {
          look: async ({ anchor }) => notes.followedStepOf(anchor),
          do(tx, { anchor }, local) {
            if (tx.by.agent || !local) throw new Refusal("not-seen", setSeen.refuses["not-seen"]);
            const row = tx.need(passages, anchor), basis = row.chosen ?? row.read;
            if (!basis || local.of !== nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null })) {
              throw new Refusal("not-seen", setSeen.refuses["not-seen"]);
            }
            const data = { step: toStoredStep(local), checked: local.version, is: "here" as const, ended: null };
            if (tx.get(seen, anchor)) tx.change(seen, anchor, data); else tx.create(seen, data, { key: anchor });
          },
        },
        setStep: {
          async look({ anchor }, eye) {
            await notes.ready;
            const row = eye.get(passages, anchor);
            if (row) requireShared(row.file, setStep.refuses.private, eye);
            return notes.followedStepOf(anchor);
          },
          do(tx, { anchor }, local) {
            const row = tx.need(passages, anchor);
            requireShared(row.file, setStep.refuses.private, tx.visible);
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
        "anchor.old-passages": oldPassages(context),
        "anchor.anchors": anchorsApi,
      },
    };
  });
}

export default createAnchorModule();
