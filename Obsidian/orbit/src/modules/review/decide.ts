import {
  countedText, evaluateReview, reviewLimits, reviewModule, reviews, reviewTextKeyOf, reviewTexts, type ReviewDecision, type ReviewKey,
} from "../../contracts/review.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { localRights } from "../../contracts/access.ts";
import type { Act, Context, Eye, Implementation, Tx } from "../../kernel/index.ts";
import { propertyChange } from "./properties.ts";
import type { Prepared, Reviews } from "./read.ts";
import { standingOf, summaryOf } from "./read.ts";
import { mayDo } from "./rights.ts";
import { seenVersionOf, waitForSave } from "./seen.ts";
import { createReview, entryId, filed, momentOf, notePrivacy, noteTitle, prepare, readVaultFile, refuse, resolveTarget, visibleNote, type TargetInput } from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

function keepText(tx: Tx, file: FileKey, { raw, version, parts }: Prepared["note"], isPrivate: boolean): void {
  const key = reviewTextKeyOf(file, version), taken = tx.fate(reviewTexts, key) === "deleted";
  const hasLive = taken
    ? [...tx.all(reviewTexts)].some(one => one.version === version && one.file === file && one.$.private === isPrivate)
    : tx.get(reviewTexts, key)?.$.private === isPrivate;
  if (hasLive) return;
  const fresh = taken || tx.get(reviewTexts, key) !== undefined;
  tx.create(reviewTexts, { file, version, parts, ...raw.length <= reviewLimits.text && { text: raw } }, { ...!fresh && { key }, ...isPrivate && { private: true } });
}

export function deciding(context: Context, reads: Reviews): Pick<Ops, "approveReview" | "sendBackReview" | "checkReview"> {
  const saved = waitForSave(context);
  const look = async (input: TargetInput & { readonly version?: string | undefined }, eye: Parameters<typeof prepare>[1]) => {
    const seen = await prepare(input, eye, await reads.register(), reads.vault);
    const version = input.version ?? (seen.file && eye.by.person === context.me && seenVersionOf(eye, seen.register, seen.file));
    if (!version) refuse("unseen");
    const current = await reads.prepare(await saved(seen, input, eye, reads.vault), eye);
    if (version !== current.note.version) refuse("changed");
    return current;
  };
  const checkUndo = async (act: Act, eye: Eye) => {
    const register = await reads.register();
    for (const change of act.do) {
      if (change.in !== reviews.id) continue;
      const row = eye.get(reviews, change.id as ReviewKey) ?? eye.deleted(reviews, change.id as ReviewKey);
      if (!row?.file) continue;
      const about = register?.about(row.file, eye);
      if (about?.is === "here" && notePrivacy(about.path, eye, register) === "unknown") refuse("no-note");
    }
  };
  const decide = (tx: Tx, seen: Prepared, kind: ReviewDecision["kind"], reason: string) => {
    if (seen.private && !reads.solo) refuse("private");
    const { file, rows } = filed(tx, seen), { version, versionAt } = seen.note;
    const now = rows.length ? reads.of(tx, seen.register, rows, version, seen.holds) : null;
    const local = localRights(context, tx.by);
    if (reads.solo && !local.solo) refuse("not-yours");
    const team = reads.solo || !now ? undefined : reads.reviewers.team(now.held);
    const actor = { person: tx.by.person, solo: local.solo, maintains: local.maintains, writes: !reads.solo || local.solo, ...tx.by.agent && { agent: tx.by.agent } };
    const author = team?.author ?? team?.asker ?? null, authors = new Set(now?.authors ?? (author !== null ? [author] : [])), can = mayDo(actor, now, author);
    if (!can.includes(kind)) {
      if (!local.solo && (kind === "approve" || kind === "send-back") && now && authors.has(tx.by.person)) refuse("self-review");
      const own = now?.people.find(one => one.person === tx.by.person);
      if (kind === "approve" && (reads.solo ? now?.state === "approved" && now.approvedVersion !== null : own?.is === "approved" && Boolean(own.decision?.version))) refuse("already-approved");
      refuse("not-asked");
    }
    const round = !now ? 1 : reads.solo && now.state === "withdrawn" ? now.round + 1 : now.round;
    if (kind === "send-back" && !reason && (!now || !reads.remarks(tx.visible, seen.register, file, round, now.held).some(one => one.writers.has(tx.by.person)))) refuse("no-reason");
    const known = (now?.held.decisions ?? []).filter(one => one.round === round);
    const open = now ? [...now.holding ? [now.holding] : [], ...now.others, ...now.people.flatMap(one => one.decision ? [one.decision] : [])].map(one => one.id) : [];
    const supersedes = [...new Set([...open, ...known.map(one => one.id)])].slice(-reviewLimits.supersedes);
    let seq = known.length, id = entryId(context.device, tx, kind, `${file}:${round}:${version}:${seq}`);
    const existing = reads.recordFor(tx, rows, "reviewer");
    if (team && !existing) refuse("not-asked");
    while (existing && (tx.wrote(reviews, existing.review, "decisions", id) !== null || known.some(one => one.id === id))) {
      id = entryId(context.device, tx, kind, `${file}:${round}:${version}:${++seq}`);
    }
    const entry: ReviewDecision = {
      id, round, kind, version, versionAt, reason, by: tx.by.person, at: momentOf(tx), supersedes,
    };
    const key = existing?.review ?? createReview(tx, file, { requests: [], decisions: [entry], rule: "flat-one" }, seen.private);
    if (existing) tx.change(reviews, key, { decisions: { add: [entry] } });
    keepText(tx, file, seen.note, seen.private);
    const { state } = evaluateReview(
      { requests: now?.held.requests ?? [], decisions: [...now?.held.decisions ?? [], entry], ...(now ? { seats: now.held.seats, rule: now.held.rule } : {}) },
      version,
      { ...team && { team }, holds: seen.holds },
    );
    return { review: key, file, round, state, version };
  };

  return {
    approveReview: { checkUndo, look, do: (tx, { reason }, seen) => decide(tx, seen, "approve", reason?.trim() ?? "") },
    sendBackReview: {
      checkUndo, look,
      do: (tx, { reason }, seen) => decide(tx, seen, "send-back", (reason ?? "").trim()),
    },
    async checkReview(input, eye) {
      const register = await reads.register(), { vault } = reads, target = resolveTarget(input, eye, register, vault), { path, rows } = target;
      const read = target.fileState === "here" && path ? await readVaultFile(path, eye, register, vault) : null;
      const fileState = target.fileState === "here" && read?.is === "missing" ? "unknown" : target.fileState;
      const currentRaw = read?.is === "ok" ? read.note.raw : null;
      const currentText = currentRaw !== null && currentRaw.length <= reviewLimits.text ? currentRaw : null;
      const shown = read?.is === "ok" ? await reads.versions.fresh(read.note, eye, register) : null;
      const currentVersion = shown?.version ?? null;
      const details = { ...shown?.parts.length && { textVersion: shown.textVersion }, ...shown?.unchecked.length && { unchecked: shown.unchecked } };
      const nothing = { askedBy: null, people: [], turn: [], enough: "one", due: null, rule: "legacy-single-verdict", seats: [], can: [] } as const;
      if (!rows.length) return {
        exists: false, approved: false, review: null, file: target.file, path, title: noteTitle(path, target.file ?? ""), fileState, state: null, round: null,
        currentVersion, ...details, approvedVersion: null, reason: "", note: "", waiting: false, since: null, holding: null, others: [], answered: null, ...nothing, ...input.withText && { answeredText: null, currentText }, revision: null,
      };
      const { now, kept, publishable } = await reads.compare(eye, register, rows, shown), file = target.file ?? now.file;
      const unreadable = rows.some(row => eye.fate(reviews, row.review) === "on-its-way" || row.$.open.some(o => o.is === "unreadable" || o.is === "incomplete"));
      const approved = fileState === "here" && !unreadable && await publishable();
      const answered = now.answered ?? now.approvedVersion;
      const answeredKept = !answered || !shown || !input.withText && answered === currentVersion ? null : await kept(answered);
      const answeredText = answeredKept?.is === "text" ? answeredKept.text : null;
      const properties = answeredText !== null && currentText !== null && answered !== currentVersion ? propertyChange(countedText(answeredText), countedText(currentText)) : null;
      const changedParts = shown && answeredKept?.is === "text" ? shown.parts.filter((part, i) => part.version && part.at === answeredKept.parts[i]?.at && part.version !== answeredKept.parts[i]?.version).map(part => part.at) : [];
      const visible = !!shown && visibleNote(file, eye, register)?.path === path;
      return {
        exists: true, approved: approved && visible, review: now.review, file, path, title: noteTitle(path, now.review), fileState,
        ...visible && details, ...visible && properties?.names.length && { changedProperties: properties.names.slice(0, reviewLimits.parts).map(s => s.slice(0, reviewLimits.path)), onlyProperties: properties.only && !changedParts.length },
        ...visible && changedParts.length && { changedParts },
        state: now.state, round: now.round, currentVersion, approvedVersion: now.approvedVersion, reason: now.reason, note: now.note, waiting: now.waiting, since: now.since,
        holding: now.holding && summaryOf(now.holding), others: now.others.map(summaryOf), answered: now.answered, ...standingOf(now), ...input.withText && { answeredText: visible ? answeredText : null, currentText: visible ? currentText : null, tooLong: answeredKept?.is === "too-long" || currentRaw !== null && currentText === null }, revision: now.revision,
      };
    },
  };
}
