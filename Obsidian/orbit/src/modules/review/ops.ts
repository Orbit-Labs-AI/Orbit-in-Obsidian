import {
  evaluateReview, reviewKeyOf, reviewModule, reviews, versionOf,
  type Review, type ReviewDecision, type ReviewKey, type ReviewRequest, type ReviewRow, type ReviewState,
} from "../../contracts/review.ts";
import { ensureFile, pagePrivacy, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, files, type Context, type Eye, type Files, type Implementation, type Tx } from "../../kernel/index.ts";
import { screens, toast, type Words } from "../../ui/index.ts";

const offered = {
  text: ["Agent 想让你查看这篇待审阅的笔记", "Your agent wants to show you this note for review"],
  show: ["打开笔记", "Open note"],
} as const satisfies Record<string, Words>;
import {
  canonicalFileKey, cleanPath, describeDecision, evaluateMerged, findReviewsForFile, mergeReviews,
  noteTitle, readApprovedSnapshot, readCurrentNote, refuse, resolveTarget, type ReadNote, type TargetInput,
} from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];
interface WriteSeen { readonly register: FileRegister | undefined; readonly targetFile: FileKey | null; readonly targetReview: ReviewKey | null; readonly note: ReadNote }

const stateRank: Record<ReviewState, number> = { waiting: 0, revised: 1, changed: 2, "sent-back": 3, approved: 4 };
const entryId = (device: string, tx: Tx, tag: string, seed: string) => digest(JSON.stringify([device, tx.by.person, tx.by.agent?.id ?? null, tx.now, tag, seed])).slice(0, 24);
const isoNow = (tx: Tx) => new Date(tx.now).toISOString();

function ensureRegistered(tx: Tx, seen: WriteSeen): FileKey {
  return seen.targetFile ? canonicalFileKey(seen.register, seen.targetFile) : canonicalFileKey(seen.register, tx.do(ensureFile, { path: seen.note.path }).file);
}

function loadExisting(tx: Tx, fileKey: FileKey, seen: WriteSeen) {
  const rows = findReviewsForFile(tx, seen.register, fileKey);
  if (seen.targetReview && !rows.some(r => r.review === seen.targetReview)) {
    const direct = tx.get(reviews, seen.targetReview);
    if (direct) rows.unshift(direct);
  }
  return mergeReviews(rows);
}

async function prepareWrite(input: TargetInput, eye: Eye, getRegister: () => Promise<FileRegister | undefined>, vault: Files, requireReview = false): Promise<WriteSeen> {
  const register = await getRegister(), resolved = resolveTarget(input, eye, register, vault);
  if (requireReview && !resolved.merged) refuse("no-review");
  if (resolved.fileState === "deleted") refuse("deleted");
  if (resolved.fileState === "on-its-way") refuse("on-its-way");
  if (!resolved.path) refuse("no-note");
  const note = await readCurrentNote(vault, resolved.path);
  return { register, targetFile: resolved.fileKey, targetReview: resolved.merged?.primary.review ?? resolved.reviewKey, note };
}

export function operations(context: Context, getRegister: () => Promise<FileRegister | undefined>): Ops {
  const vault = () => context.use(files);

  const decide = (tx: Tx, seen: WriteSeen, kind: "approve" | "send-back", reason: string) => {
    const fileKey = ensureRegistered(tx, seen), existing = loadExisting(tx, fileKey, seen);
    const key = existing?.primary.review ?? reviewKeyOf(fileKey), ev = existing ? evaluateMerged(existing, seen.note.version) : null;
    const advance = ev && (kind === "approve" ? ev.state === "changed" : ev.state === "changed" || ev.state === "approved");
    const round = !ev ? 1 : advance ? ev.round + 1 : ev.round;
    const supersedes = !ev || advance ? [] : [...(ev.holding ? [ev.holding.id] : []), ...ev.others.map(one => one.id)];
    const entry: ReviewDecision = {
      id: entryId(context.device, tx, kind, `${key}:${round}:${seen.note.version}:${existing?.decisions.length ?? 0}`),
      round, kind, version: seen.note.version, versionAt: seen.note.versionAt, reason, by: tx.by.person, at: isoNow(tx), supersedes,
    };
    const snap = kind === "approve" ? { snapshot: seen.note.raw, snapshotVersion: seen.note.version } : {};
    if (existing) tx.change(reviews, key, { decisions: { add: [entry] }, ...snap });
    else tx.create(reviews, { file: fileKey, requests: [], decisions: [entry], snapshotVersion: "", ...snap }, { key });
    return { review: key, file: fileKey, round, state: (kind === "approve" ? "approved" : "sent-back") as ReviewState, version: seen.note.version };
  };

  const stepRound = (tx: Tx, seen: WriteSeen, kind: "revise" | "reopen", noteText: string) => {
    const fileKey = ensureRegistered(tx, seen), existing = loadExisting(tx, fileKey, seen);
    if (!existing) refuse("no-review");
    const ev = evaluateMerged(existing, seen.note.version);
    if (kind === "revise" && ev.state !== "sent-back") refuse("not-sent-back");
    if (kind === "reopen" && ev.state !== "approved" && ev.state !== "changed") refuse("not-approved");
    const round = ev.round + 1;
    const entry: ReviewRequest = {
      id: entryId(context.device, tx, kind, `${existing.primary.review}:${round}:${seen.note.version}`),
      round, kind, version: seen.note.version, versionAt: seen.note.versionAt,
      note: noteText, by: tx.by.person, agent: kind === "reopen" ? null : tx.by.agent?.id ?? null, at: isoNow(tx),
    };
    tx.change(reviews, existing.primary.review, { requests: { add: [entry] } });
    return { review: existing.primary.review, file: fileKey, round, state: (kind === "revise" ? "revised" : "waiting") as ReviewState, version: seen.note.version };
  };

  return {
    submitReview: {
      look: (input, eye) => prepareWrite(input, eye, getRegister, vault()),
      do(tx, { note: noteText }, seen) {
        const fileKey = ensureRegistered(tx, seen), existing = loadExisting(tx, fileKey, seen);
        const key = existing?.primary.review ?? reviewKeyOf(fileKey), ev = existing ? evaluateMerged(existing, seen.note.version) : null;
        if (ev?.state === "approved") refuse("already-approved");
        const cleanNote = noteText?.trim() ?? "";
        if (ev && (ev.state === "waiting" || ev.state === "revised") && ev.latestRequest?.version === seen.note.version && cleanNote === ev.note) {
          return { review: key, file: fileKey, round: ev.round, state: ev.state, version: seen.note.version };
        }
        const round = !ev ? 1 : (ev.state === "changed" || ev.state === "sent-back") ? ev.round + 1 : ev.round;
        const entry: ReviewRequest = {
          id: entryId(context.device, tx, "submit", `${key}:${round}:${seen.note.version}:${existing?.requests.length ?? 0}`),
          round, kind: "submit", version: seen.note.version, versionAt: seen.note.versionAt,
          note: cleanNote, by: tx.by.person, agent: tx.by.agent?.id ?? null, at: isoNow(tx),
        };
        if (existing) tx.change(reviews, key, { requests: { add: [entry] } });
        else tx.create(reviews, { file: fileKey, requests: [entry], decisions: [], snapshotVersion: "" }, { key });
        const next = evaluateReview({ requests: [...(existing?.requests ?? []), entry], decisions: existing?.decisions ?? [] }, seen.note.version);
        return { review: key, file: fileKey, round: next.round, state: next.state, version: seen.note.version };
      },
    },
    approveReview: {
      async look(input, eye) {
        const seen = await prepareWrite(input, eye, getRegister, vault());
        if (input.version && input.version !== seen.note.version) refuse("changed");
        return seen;
      },
      do: (tx, { reason }, seen) => decide(tx, seen, "approve", reason?.trim() ?? ""),
    },
    sendBackReview: {
      async look(input, eye) {
        if (!input.reason.trim()) refuse("no-reason");
        const seen = await prepareWrite(input, eye, getRegister, vault());
        if (input.version && input.version !== seen.note.version) refuse("changed");
        return seen;
      },
      do(tx, { reason }, seen) {
        const clean = reason.trim();
        if (!clean) refuse("no-reason");
        return decide(tx, seen, "send-back", clean);
      },
    },
    reviseReview: {
      look: (input, eye) => prepareWrite(input, eye, getRegister, vault(), true),
      do: (tx, { note }, seen) => stepRound(tx, seen, "revise", note?.trim() ?? ""),
    },
    async openReview(input, { by }) {
      const path = cleanPath(input.path);
      if (!input.path || input.path !== path || !path.toLowerCase().endsWith(".md") || pagePrivacy(context.workspace, path) !== "shared") refuse("no-note");
      const info = vault().get(path);
      if (!info) refuse("no-note");
      if (info.folder) refuse("folder");
      const ui = context.use(screens), open = () => ui.notes.show(info.path);
      if (!by.agent) { await open(); return { shown: "here" }; }
      toast(ui.here, { key: "review.open", text: offered.text, action: { label: offered.show, onPress: open }, lasting: true });
      return { shown: "offered" };
    },
    reopenReview: {
      look: (input, eye) => prepareWrite(input, eye, getRegister, vault(), true),
      do: (tx, _input, seen) => stepRound(tx, seen, "reopen", ""),
    },
    async checkReview(input, eye) {
      const register = await getRegister(), v = vault(), resolved = resolveTarget(input, eye, register, v);
      let currentText: string | null = null, currentVersion: string | null = null;
      if (resolved.fileState === "here" && resolved.path) {
        const info = v.get(resolved.path);
        if (info && !info.folder) { currentText = await v.read(resolved.path); currentVersion = versionOf(currentText); }
      }
      if (!resolved.merged) {
        return {
          exists: false, approved: false, review: null, file: resolved.fileKey, path: resolved.path,
          title: noteTitle(resolved.path, resolved.fileKey ?? ""), fileState: resolved.fileState, state: null, round: null,
          currentVersion, approvedVersion: null, reason: "", note: "", waiting: false, since: null, holding: null, others: [],
          ...(input.withText ? { approvedText: null, currentText } : {}), revision: null,
        };
      }
      const ev = evaluateMerged(resolved.merged, currentVersion);
      const approvedText = input.withText ? await readApprovedSnapshot(eye, resolved.merged.rows, ev.approvedVersion) : undefined;
      return {
        exists: true, approved: resolved.fileState === "here" && ev.state === "approved",
        review: resolved.merged.primary.review, file: resolved.fileKey ?? resolved.merged.primary.file ?? null, path: resolved.path,
        title: noteTitle(resolved.path, resolved.merged.primary.review), fileState: resolved.fileState, state: ev.state, round: ev.round,
        currentVersion, approvedVersion: ev.approvedVersion, reason: ev.reason, note: ev.note,
        waiting: resolved.fileState === "here" && ev.waiting, since: ev.since,
        holding: ev.holding ? describeDecision(ev.holding) : null, others: ev.others.map(describeDecision),
        ...(input.withText ? { approvedText: approvedText ?? null, currentText } : {}), revision: resolved.merged.primary.$.revision,
      };
    },
    async listReviews({ states, waitingOnly, search, limit = 100, after }, eye) {
      const register = await getRegister(), v = vault(), grouped = new Map<string, Review[]>();
      for (const row of eye.all(reviews)) {
        const canonical = row.file ? canonicalFileKey(register, row.file) : row.review;
        const bucket = grouped.get(canonical);
        if (bucket) bucket.push(row); else grouped.set(canonical, [row]);
      }
      const query = search?.trim().toLowerCase() ?? "", rows: ReviewRow[] = [];
      for (const group of grouped.values()) {
        const fileKey = group[0]!.file ? canonicalFileKey(register, group[0]!.file) : null;
        if (!fileKey) continue;
        const preferred = reviewKeyOf(fileKey);
        group.sort((a, b) => a.review === preferred ? -1 : b.review === preferred ? 1 : a.review.localeCompare(b.review));
        const merged = mergeReviews(group)!, about = register?.about(fileKey), fileState = about?.is ?? "unknown";
        const path = about && about.is !== "unknown" ? about.path : null, baseEv = evaluateMerged(merged, null);
        let currentVersion: string | null = null;
        if (fileState === "here" && path && (baseEv.approvedVersion || baseEv.others.length > 0)) {
          const info = v.get(path);
          if (info && !info.folder) currentVersion = versionOf(await v.read(path));
        }
        const ev = currentVersion ? evaluateMerged(merged, currentVersion) : baseEv, waiting = fileState === "here" && ev.waiting;
        if ((waitingOnly && !waiting) || (states && !states.includes(ev.state))) continue;
        const title = noteTitle(path, merged.primary.review);
        if (query && ![title, path ?? "", ev.reason, ev.note].some(s => s.toLowerCase().includes(query))) continue;
        rows.push({
          review: merged.primary.review, file: fileKey, path, title, fileState, state: ev.state, round: ev.round,
          version: currentVersion, approvedVersion: ev.approvedVersion, reason: ev.reason, note: ev.note,
          waiting, since: ev.since, others: ev.others.map(describeDecision), revision: merged.primary.$.revision,
        });
      }
      rows.sort((a, b) => stateRank[a.state] - stateRank[b.state] || (b.since ?? "").localeCompare(a.since ?? "") || a.title.localeCompare(b.title) || a.review.localeCompare(b.review));
      const start = after ? rows.findIndex(one => one.review === after) + 1 : 0;
      const page = rows.slice(start, start + limit);
      return { reviews: page, more: start + limit < rows.length ? page.at(-1)!.review : null };
    },
  };
}
