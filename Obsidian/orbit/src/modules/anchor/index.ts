import { watchPoint } from "../../shared/points.ts";
import { oldPassages } from "./old.ts";
import { oldPassagesWriter } from "../../contracts/anchor.ts";
import {
  anchorModule, createAnchor, moveAnchor, notSelected, passages, removeAnchor, rivalChoices, scrubSeen, seen, versionHistory,
  type AnchorKey, type Anchors, type Evidence, type FileKey, type PassageNow, type PassageReport,
  type PassageRow, type Place, type Selection, type Version, type VersionsNeed,
} from "../../contracts/anchor.ts";
import { implement, Refusal, type Context, type Eye, type Look, type Moment } from "../../kernel/index.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { creditedBy } from "../../shared/record-credit.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { choicesOf, projectWas } from "../../shared/passage/report.ts";
import type { HistoryAnswer, TrailStart, Wanted } from "../../shared/passage/index.ts";
import { createAnchorEraseCopy } from "./erase-copies.ts";
import { anchorMoves } from "./follow-move.ts";
import { createNoteManager, type NoteState } from "./notes.ts";
import {
  fileOfPlace, normalizeText, pick, projectNow, sameEvidence, shownOf,
  readEvidence, spotSpan, stand, stepOf, textAtSpot, toStanding, trail, validEvidence,
  type EngineStanding, type GoneLast, type HistoryStatus,
} from "./rules.ts";

import { keepPlaces, type Judged } from "./keep.ts";
import { scopeOf, shareSteps } from "./share.ts";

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

    let identity: IdentityReads | undefined;
    context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);
    const nameOf = creditedBy(context, () => identity);
    const sharing = shareSteps(context, notes);
    const keeper = keepPlaces(context, notes, sharing, getHistory, nameOf, async keys => {
      const judged: Judged[] = [];
      await resolveBatch(keys, context, judged);
      return judged;
    });
    const eraseCopy = createAnchorEraseCopy(context, anchors => { notes.forget(anchors); keeper.forget(anchors); });
    const historyWatch = watchPoint(context, versionHistory, code => {
      if (historyProvider === code) return;
      historyProvider = code;
      keeper.providerChanged();
    });

    const moving = anchorMoves();
    const anchorsApi: Anchors = {
      follow: moving.follow,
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
      watch: keeper.watch,
      see(file, rawText, edits) {
        const result = notes.see(file, rawText, edits);
        if (edits?.length) sharing.edited(file);
        return result;
      },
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
      mintedReads.clear();
      notes.dispose();
    });

    const resolveBatch = async (anchorKeys: readonly AnchorKey[], eye: Look & Pick<Eye, "signal">, judged?: Judged[]): Promise<PassageReport[]> => {
      await notes.ready;
      const fileStates = new Map<FileKey, NoteState>();
      const readState = async (file: FileKey): Promise<NoteState> => {
        const canon = notes.canonical(file, eye), existing = fileStates.get(canon);
        if (existing) return existing;
        const state = await notes.current(canon, judged ? undefined : eye);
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
        ended?: Judged["ended"];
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
            item.ended = { last: result.last, lost: result.lost };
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
        const { row, state, standing, target } = item;
        const choices = choicesOf(row, eye.wrote(passages, row.key, "chosen"), rivalChoices(row), nameOf), was = projectWas(row, nameOf);
        const here = state?.is === "here" ? state.snapshot : null;
        const now: PassageNow = here && standing ? projectNow(
          here, standing, target, eye.get(seen, item.anchor), item.historyState, item.lastInfo,
        ) : { is: state && state.is !== "here" ? state.is : "unknown" };
        if (judged) {
          const spot = here && standing ? spotSpan(here.tree, standing) : { at: null, span: null };
          judged.push({
            row, waiting: item.historyState === "not-here-yet", ended: item.ended ?? null,
            shown: { ...spot, standing: standing ? toStanding(standing) : { is: "gone", near: null },
              target, version: here?.version ?? null, choices, was, now },
          });
        }
        return { anchor: item.anchor, file: row.file, was, choices: [...choices], now };
      });
    };

    return {
      operations: {
        followAnchor: moving.write,
        importTeamPassages: oldPassagesWriter.take, importSoloPassages: oldPassagesWriter.take,
        createAnchor(tx, { file, read, anchor }) {
          const scope = scopeOf(notes, file, tx.visible, createAnchor.refuses.private);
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
              if (existing.$.private === scope.private && existing.file && notes.same(existing.file, file, tx.visible) && sameEvidence(existing.read, read)) return { anchor };
              throw new Refusal("taken", createAnchor.refuses.taken);
            }
            if (tx.fate(passages, anchor) !== "unknown") throw new Refusal("taken", createAnchor.refuses.taken);
            tx.create(passages, { file, read }, { key: anchor, private: scope.private });
            return { anchor };
          }
          return { anchor: tx.create(passages, { file, read }, { private: scope.private }) };
        },
        getPassage: async ({ anchors: list }, eye) => ({ passages: await resolveBatch(list, eye) }),
        removeAnchor(tx, { anchor }) {
          const row = tx.need(passages, anchor);
          scopeOf(notes, row.file, tx.visible, removeAnchor.refuses.private, row);
          tx.delete(passages, anchor);
          return { anchor };
        },
        scrubSeen(tx, { anchors }) {
          if (tx.by.agent || tx.by.person !== context.me) throw new Refusal("not-allowed", scrubSeen.refuses["not-allowed"]);
          let removed = 0;
          for (const anchor of anchors) {
            if (!tx.get(seen, anchor)) continue;
            tx.delete(seen, anchor);
            removed++;
          }
          return { removed };
        },
        moveAnchor: {
          async look({ anchor, to }, eye): Promise<MovePlan> {
            const row = eye.get(passages, anchor);
            if (!row) return { kind: "missing" };
            await notes.ready;
            const rowFile = scopeOf(notes, row.file, eye, moveAnchor.refuses.private, row).file;
            if (!to) return { kind: "original", file: rowFile };
            const toFile = fileOfPlace(to.at);
            if (!toFile || !toFile.startsWith("file:")) throw new Refusal("unproven", notSelected.unproven);
            if (!notes.same(toFile, rowFile, eye)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
            scopeOf(notes, toFile, eye, moveAnchor.refuses.private, row);
            const snapshot = await notes.snapshotAt(toFile, to.since, eye);
            if (!snapshot) throw new Refusal("stale", notSelected.stale);
            const picked = pick(snapshot.tree, to);
            if (!picked) throw new Refusal("unproven", notSelected.unproven);
            return { kind: "chosen", file: toFile, evidence: picked };
          },
          do(tx, { anchor }, plan: MovePlan) {
            const live = tx.need(passages, anchor);
            const liveFile = scopeOf(notes, live.file, tx.visible, moveAnchor.refuses.private, live).file;
            if (plan.kind === "original") {
              if (!notes.same(plan.file, liveFile, tx.visible)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              tx.change(passages, anchor, { chosen: null });
              return;
            }
            if (plan.kind === "chosen") {
              if (!notes.same(plan.file, liveFile, tx.visible)) throw new Refusal("other-note", moveAnchor.refuses["other-note"]);
              scopeOf(notes, plan.file, tx.visible, moveAnchor.refuses.private, live);
              tx.change(passages, anchor, { chosen: plan.evidence });
            }
          },
        },
        setSeen: keeper.operation,
        setStep: sharing.operation,
      },
      gives: {
        "anchor.erase-copies": eraseCopy,
        "anchor.old-passages": oldPassages(context),
        "anchor.anchors": anchorsApi,
      },
    };
  });
}

export default createAnchorModule();
