import {
  passages, seen,
  type AnchorKey, type Choice, type Evidence, type PassageReport, type PassageRow, type PassageWas,
} from "../../../contracts/anchor.ts";
import {
  commentModule, comments, orderByMade,
  type Comment, type CommentKey, type Thread, type ThreadFilter, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { Context, Eye, Open, Stamp } from "../../../kernel/index.ts";
import { authorOf, writtenAt } from "../../../shared/author.ts";
import { creditsProof } from "../../../shared/record-credit.ts";
import { standingOf, unsettled } from "../rules.ts";
import { commentStateOf, sliceSafe, writerOf, type AuthorTools, type PrivateGate, type Writer } from "./scope.ts";
import type { ResolvedTarget } from "./targets.ts";

export { formerPaths, type ReadEnv } from "./targets.ts";

function rivalSaidText(issue: Open): string | null {
  if (issue.is !== "other-value" || issue.field !== "said") return null;
  const value = issue.value;
  if (typeof value !== "object" || value === null || !("text" in value)) return null;
  const text = (value as { readonly text?: unknown }).text;
  return typeof text === "string" ? text : null;
}

export function threadReadable(row: Thread): boolean {
  return Boolean(row.on) && !unsettled(row, ["on"]);
}

export function stateOfThread(row: Thread): "open" | "resolved" | "resolved-unseen" {
  return standingOf(row).is;
}

export function passagePreview(eye: Eye, anchor: AnchorKey, gate: PrivateGate): { readonly anchor: AnchorKey; readonly text: string; readonly lost: boolean | null } {
  const row = eye.get(passages, anchor);
  if (!gate.canRead(row)) return { anchor, text: "", lost: null };
  const rawText = row!.chosen?.words ?? row!.read?.words ?? (row!.old?.last ?? row!.old?.first)?.quote ?? "";
  const seenRow = eye.get(seen, anchor);
  const lost = !seenRow?.is ? null : seenRow.is !== "here";
  return { anchor, text: sliceSafe(rawText, 400), lost };
}

function passageSearchText(eye: Eye, anchor: AnchorKey, gate: PrivateGate): string {
  const row = eye.get(passages, anchor);
  if (!gate.canRead(row)) return "";
  const parts: string[] = [];
  if (row!.chosen) {
    parts.push(row!.chosen.words);
    if (row!.chosen.end) parts.push(row!.chosen.end);
    parts.push(...row!.chosen.headings);
  }
  if (row!.read) {
    parts.push(row!.read.words);
    if (row!.read.end) parts.push(row!.read.end);
    parts.push(...row!.read.headings);
  }
  if (row!.old) {
    const old = row!.old.last ?? row!.old.first;
    parts.push(old.quote, ...old.headings);
  }
  return parts.join(" ");
}

type NameOf = (stamp: Stamp) => string | null;

function projectWas(row: PassageRow, nameOf: NameOf): PassageWas | null {
  const pointedBy = nameOf(row.$.made) ?? "";
  const at = writtenAt(row.$.made);
  const time = at !== null ? { at } : {};
  if (row.read) {
    return {
      version: row.read.version,
      text: row.read.words,
      end: row.read.end,
      length: row.read.length,
      headings: [...row.read.headings],
      pointedBy,
      ...time,
    };
  }
  const old = row.old?.last ?? row.old?.first;
  if (!old) return null;
  return {
    version: old.text.slice(0, 80),
    text: old.quote,
    end: "",
    length: old.length,
    headings: [...old.headings],
    pointedBy,
    ...time,
  };
}

function choicesOf(row: PassageRow, wrote: Stamp | null, nameOf: NameOf): readonly Choice[] {
  const first = row.read?.words ?? (row.old?.last ?? row.old?.first)?.quote ?? "";
  const format = (take: string, value: Evidence | null, stamp: Stamp): Choice => {
    const at = writtenAt(stamp);
    return {
      take,
      original: !value,
      by: nameOf(stamp) ?? "",
      ...(at !== null ? { at } : {}),
      text: sliceSafe(value?.words ?? first, 400),
    };
  };
  const rivals = row.$.open.flatMap(one =>
    one.is === "other-value" && one.field === "chosen"
      ? [format(one.wrote.act, (one.value as unknown as Evidence | null) ?? null, one.wrote)]
      : [],
  );
  return [...(wrote ? [format("shown", row.chosen ?? null, wrote)] : []), ...rivals].slice(0, 20);
}

export function fallbackPassageReports(
  anchorKeys: readonly AnchorKey[],
  whereIs: ResolvedTarget["is"],
  eye: Eye,
  gate: PrivateGate,
  nameOf: NameOf,
): PassageReport[] {
  return anchorKeys.map(anchor => {
    const row = eye.get(passages, anchor);
    if (!gate.canRead(row)) {
      const fate = row ? "unknown" : eye.fate(passages, anchor);
      return { anchor, file: null, was: null, choices: [], now: { is: fate === "here" ? "unknown" : fate } };
    }
    return {
      anchor,
      file: row!.file ?? null,
      was: projectWas(row!, nameOf),
      choices: [...choicesOf(row!, eye.wrote(passages, anchor, "chosen"), nameOf)],
      now: { is: whereIs === "here" ? "unknown" : whereIs },
    };
  });
}

export function commentPreviewText(row: Comment, say: Context["say"]): string {
  const is = commentStateOf(row);
  if (is === "unreadable") return sliceSafe(say(commentModule.labels.unreadable), 400);
  if (is === "on-its-way") return sliceSafe(say(commentModule.labels["on-its-way"]), 400);
  return sliceSafe(row.said.text, 400);
}

export function activityStampOf(thread: Thread, visible: readonly Comment[]): Stamp {
  return visible.at(-1)?.$.made ?? thread.$.made;
}

export function stampMsOf(stamp: Stamp): number {
  if (!stamp.at) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(stamp.at);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function compareThreadOrder(
  a: { readonly thread: ThreadKey; readonly stamp: Stamp; readonly atMs: number },
  b: { readonly thread: ThreadKey; readonly stamp: Stamp; readonly atMs: number },
): number {
  if (a.atMs !== b.atMs) return b.atMs - a.atMs;
  if (a.stamp.n !== b.stamp.n) return b.stamp.n - a.stamp.n;
  if (a.stamp.act !== b.stamp.act) return b.stamp.act > a.stamp.act ? 1 : -1;
  return a.thread < b.thread ? -1 : a.thread > b.thread ? 1 : 0;
}

export function matchesCheapFilter(
  input: ThreadFilter,
  thread: Thread,
  visible: readonly Comment[],
  state: "open" | "resolved" | "resolved-unseen",
  eye: Eye,
  tools: AuthorTools,
  myIds: ReadonlySet<string>,
  sinceMs: number | null,
  gate: PrivateGate,
): boolean {
  const wantedState = input.state ?? "open";
  if (wantedState === "open" && state === "resolved") return false;
  if (wantedState === "resolved" && state !== "resolved") return false;

  if (input.lost) {
    if (!thread.anchors.some(anchor => {
      const pRow = eye.get(passages, anchor);
      if (pRow?.$.private && !gate.check()) return false;
      const row = eye.get(seen, anchor);
      return Boolean(row?.is && row.is !== "here");
    })) return false;
  }

  if (sinceMs !== null) {
    if (!visible.some(row => {
      const at = row.$.made.at;
      if (!at) return false;
      const ms = Date.parse(at);
      return Number.isFinite(ms) && ms >= sinceMs;
    })) return false;
  }

  const provenRow = (row: Comment): boolean => {
    const proof = tools.proofOf([row.$.made, row.$.last], row.$.private);
    return !proof || creditsProof(proof);
  };

  if (input.with === "me") {
    if (!visible.some(row => {
      if (!provenRow(row)) return false;
      const person = tools.personOf(row.$.made);
      return person !== null && myIds.has(person);
    })) return false;
  } else if (input.with === "agents") {
    if (!visible.some(row => provenRow(row) && Boolean(authorOf(row.$.made)?.agent))) return false;
  }

  if (input.person !== undefined) {
    const wantedPerson = input.person;
    if (tools.workspace === "solo" && !myIds.has(wantedPerson)) return false;
    if (!visible.some(row => {
      if (!provenRow(row)) return false;
      const resolved = tools.personOf(row.$.made);
      return resolved === wantedPerson || (myIds.has(wantedPerson) && resolved !== null && myIds.has(resolved));
    })) return false;
  }

  return true;
}

export function matchesWordsFilter(
  needle: string,
  thread: Thread,
  visible: readonly Comment[],
  target: ResolvedTarget,
  eye: Eye,
  gate: PrivateGate,
): boolean {
  if (!needle) return true;
  if (target.title.toLowerCase().includes(needle)) return true;
  if (target.path?.toLowerCase().includes(needle)) return true;
  for (const row of visible) {
    if (commentStateOf(row) !== "here") continue;
    if (row.said.text.toLowerCase().includes(needle)) return true;
    for (const issue of row.$.open) {
      const text = rivalSaidText(issue);
      if (text !== null && text.toLowerCase().includes(needle)) return true;
    }
  }
  return thread.anchors.some(anchor => passageSearchText(eye, anchor, gate).toLowerCase().includes(needle));
}

export type OrderedCommentEntry =
  | { readonly kind: "visible"; readonly row: Comment }
  | { readonly kind: "deleted"; readonly row: Comment }
  | { readonly kind: "stub"; readonly comment: CommentKey; readonly is: "deleted" | "on-its-way" };

export function orderedCommentEntries(
  rawThread: Thread,
  visible: readonly Comment[],
  deleted: readonly Comment[],
  eye: Eye,
  gate: PrivateGate,
): readonly OrderedCommentEntry[] {
  const visibleMap = new Map<CommentKey, Comment>(visible.map(one => [one.comment, one]));
  const deletedMap = new Map<CommentKey, Comment>(deleted.map(one => [one.comment, one]));
  const placed = new Set<CommentKey>();
  const out: OrderedCommentEntry[] = [];

  for (const item of [...visible, ...deleted].sort(orderByMade)) {
    const isVisible = visibleMap.has(item.comment);
    if (isVisible && item.after && !visibleMap.has(item.after) && !deletedMap.has(item.after) && !placed.has(item.after)) {
      placed.add(item.after);
      const fate = eye.fate(comments, item.after);
      out.push({ kind: "stub", comment: item.after, is: fate === "deleted" ? "deleted" : "on-its-way" });
    }
    if (placed.has(item.comment)) continue;
    placed.add(item.comment);
    out.push(isVisible ? { kind: "visible", row: item } : { kind: "deleted", row: item });
  }

  if (rawThread.last && !placed.has(rawThread.last)) {
    const row = eye.get(comments, rawThread.last);
    const hiddenPrivate = Boolean(row?.$.private && !gate.check());
    if (!row && !hiddenPrivate) {
      const fate = eye.fate(comments, rawThread.last);
      if (fate === "on-its-way" || fate === "unknown") {
        placed.add(rawThread.last);
        out.push({ kind: "stub", comment: rawThread.last, is: "on-its-way" });
      }
    }
  }

  return out;
}

export function rivalWordingsOf(row: Comment, tools: AuthorTools): readonly { readonly by: Writer | null; readonly at: string | null; readonly text: string }[] {
  const out: { readonly by: Writer | null; readonly at: string | null; readonly text: string }[] = [];
  for (const issue of row.$.open) {
    const text = rivalSaidText(issue);
    if (text === null || !("wrote" in issue)) continue;
    out.push({ by: writerOf(issue.wrote, tools), at: issue.wrote.at ?? null, text });
    if (out.length >= 8) break;
  }
  return out;
}

export function reactionsOf(
  row: Comment,
  solo: boolean,
  myIds: ReadonlySet<string>,
  proven?: (person: string) => boolean,
): { readonly person: string; readonly is: "like" | "dislike" }[] {
  const out: { readonly person: string; readonly is: "like" | "dislike" }[] = [];
  for (const [person, reaction] of Object.entries(row.reactions)) {
    if (reaction !== "like" && reaction !== "dislike") continue;
    if (solo && !myIds.has(person)) continue;
    if (proven && !proven(person)) continue;
    out.push({ person: sliceSafe(person, 80), is: reaction });
  }
  out.sort((a, b) => (a.person < b.person ? -1 : a.person > b.person ? 1 : 0));
  return out.slice(0, 500);
}
