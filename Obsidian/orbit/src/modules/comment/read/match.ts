import {
  passages, seen,
  type AnchorKey, type Anchors, type Choice, type Evidence, type PassageReport, type PassageRow, type PassageWas,
} from "../../../contracts/anchor.ts";
import {
  commentModule, comments, orderByMade, threads,
  type Comment, type CommentKey, type CommentRead, type ItemRule, type Thread, type ThreadFilter, type ThreadKey,
} from "../../../contracts/comment.ts";
import {
  pagePrivacy, registeredFiles,
  type FileKey, type FileRegister, type FileState,
} from "../../../contracts/document.ts";
import type { IdentityReads } from "../../../contracts/identity.ts";
import { tasks, type TaskKey } from "../../../contracts/task.ts";
import type { By, Context, Eye, Key, Look, Open, Rec, Stamp } from "../../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorIdentity } from "../../../shared/author.ts";
import type { PrivacyCheck } from "../privacy.ts";
import { isKnownPerson, myIdsFor, standingOf, unsettled, type CommentIdentity } from "../rules.ts";

export interface Writer {
  readonly name: string;
  readonly person: string | null;
  readonly agent: string | null;
}

export interface ResolvedTarget {
  readonly on: Key;
  readonly title: string;
  readonly path: string | null;
  readonly is: "here" | "deleted" | "on-its-way" | "unknown";
  readonly canReadPassages: boolean;
}

export interface ReadEnv {
  readonly context: Context;
  readonly privacy?: PrivacyCheck | undefined;
  readonly same: (a: Key, b: Key) => boolean;
  readonly myIds?: ((by: By) => Iterable<string>) | undefined;
  readonly identityOption?: CommentIdentity | undefined;
  readonly identity: () => Promise<IdentityReads | undefined>;
  readonly register: () => Promise<FileRegister | undefined>;
  readonly anchors: () => Promise<Anchors | undefined>;
  readonly itemRule: (kind: string) => Promise<ItemRule | undefined>;
  readonly agentName?: ((stamp: Stamp) => string | null) | undefined;
}

export interface AuthorTools {
  readonly me: string;
  readonly workspace: "solo" | "team";
  readonly device: string | null;
  readonly identity: AuthorIdentity | null;
  readonly say: Context["say"];
  readonly nameOf: (id: string) => string;
  readonly agentName?: ((stamp: Stamp) => string | null) | undefined;
}

export function mayReadPrivate(eye: Eye, me: string): boolean {
  const probe = (eye as Eye & { readonly readPrivate?: () => boolean }).readPrivate;
  if (typeof probe === "function") return probe.call(eye);
  return eye.by.person === me && !eye.by.agent;
}

export function scopedLook(eye: Eye, canReadPrivate: boolean, includeDeleted: boolean): CommentRead {
  const scope = canReadPrivate ? undefined : ("shared" as const);
  return {
    get: (of, key) => {
      const row = eye.get(of, key);
      return row && (canReadPrivate || !row.$.private) ? row : undefined;
    },
    all: (of, requested) => eye.all(of, requested ?? scope),
    deletedOf: function* (of) {
      if (!includeDeleted) return;
      for (const row of eye.deletedOf(of)) {
        if (canReadPrivate || !row.$.private) yield row;
      }
    },
    wrote: (of, key, field, member) => {
      const row = eye.get(of, key);
      if (row && !canReadPrivate && row.$.private) return null;
      return eye.wrote(of, key, field, member);
    },
  };
}

export function sliceSafe(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = max > 0 && /[\uD800-\uDBFF]/.test(text[max - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[max] ?? "") ? max - 1 : max;
  return text.slice(0, end);
}

export function noteNameOf(path: string): string {
  const file = path.split("/").at(-1) ?? path;
  return file.endsWith(".md") ? file.slice(0, -3) : file;
}

export function normalizePath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+/, "");
}

export function samePath(a: string, b: string): boolean {
  const left = normalizePath(a), right = normalizePath(b);
  return left === right || left.normalize("NFC") === right.normalize("NFC");
}

export function commentStateOf(row: Comment): "here" | "unreadable" | "on-its-way" {
  if (row.$.open.some(issue => issue.is === "unreadable" && (issue.field === "said" || issue.field.startsWith("said/")))) {
    return "unreadable";
  }
  if (row.$.open.some(issue => issue.is === "incomplete") && !row.said.text) {
    return "on-its-way";
  }
  return "here";
}

export function toAuthorIdentity(reads: IdentityReads | undefined, fallback: CommentIdentity | undefined): AuthorIdentity | null {
  if (reads) return reads;
  if (!fallback?.byline) return null;
  return {
    byline: wrote => {
      const found = fallback.byline!(wrote);
      const sure = "sure" in found && typeof found.sure === "string"
        ? found.sure as ReturnType<IdentityReads["byline"]>["sure"]
        : (found.you || found.person !== null ? "known" : "open");
      return { ...found, sure };
    },
    ...(fallback.mine ? { mine: () => fallback.mine!() } : {}),
  };
}

export function authorToolsFor(eye: Eye, env: ReadEnv, reads: IdentityReads | undefined): AuthorTools {
  const sameOwner = eye.by.person === env.context.me;
  return {
    me: sameOwner ? env.context.me : eye.by.person,
    workspace: env.context.workspace.kind,
    device: sameOwner ? env.context.device : null,
    identity: sameOwner ? toAuthorIdentity(reads, env.identityOption) : (reads ?? null),
    say: env.context.say.bind(env.context),
    nameOf: id => eye.nameOf(id),
    agentName: env.agentName,
  };
}

export function writerOf(stamp: Stamp | null | undefined, tools: AuthorTools): Writer | null {
  const raw = authorOf(stamp);
  if (!raw || !stamp) return null;
  const named = nameAuthor(stamp, {
    me: tools.me,
    workspace: tools.workspace,
    device: tools.device,
    identity: tools.identity,
    nameOf: tools.nameOf,
    agentName: tools.agentName,
  });
  const words = authorLabel(named);
  const label = sliceSafe(tools.say({ zh: words[0], en: words[1] }), 300);
  const line = tools.identity?.byline({
    by: raw,
    device: stamp.device ?? null,
    ...(stamp.old !== undefined ? { old: stamp.old } : {}),
  });
  const resolvedPerson = line ? line.person : (isKnownPerson(raw.person) ? raw.person : null);
  return {
    name: label,
    person: resolvedPerson ? sliceSafe(resolvedPerson, 80) : null,
    agent: raw.agent?.id ? sliceSafe(raw.agent.id, 80) : null,
  };
}

export function participantIdsFor(
  eye: Eye,
  env: ReadEnv,
  reads: IdentityReads | undefined,
): ReadonlySet<string> {
  const sameOwner = eye.by.person === env.context.me;
  const extra = sameOwner
    ? (reads?.mine() ?? env.identityOption?.mine?.() ?? env.myIds?.(eye.by))
    : env.myIds?.(eye.by);
  return myIdsFor(eye.by, extra);
}

export function resolvedAuthorPerson(
  row: Comment,
  reads: IdentityReads | undefined,
  fallback: CommentIdentity | undefined,
): string | null {
  const raw = authorOf(row.$.made);
  if (!raw) return null;
  if (reads) {
    const resolved = reads.author(row.$.made);
    if (isKnownPerson(resolved)) return resolved;
    const line = reads.byline(row.$.made);
    if (isKnownPerson(line.person)) return line.person;
  } else if (fallback) {
    const resolved = fallback.author(row.$.made);
    if (isKnownPerson(resolved)) return resolved;
  }
  return isKnownPerson(raw.person) ? raw.person : null;
}

type ScopedRegister = FileRegister & {
  about(key: FileKey, eye?: Look): FileState;
  keysOf(target: FileKey | string, eye?: Look): readonly FileKey[];
  privacy?(path: string, eye?: Look): "private" | "shared" | "unknown";
};

function registerAbout(register: FileRegister, key: FileKey, eye: Look): FileState {
  return (register as ScopedRegister).about(key, eye);
}

function registerKeysOf(register: FileRegister, target: FileKey | string, eye: Look): readonly FileKey[] {
  return (register as ScopedRegister).keysOf(target, eye);
}

function pathScope(register: FileRegister | undefined, workspace: Context["workspace"], path: string, eye: Look): "private" | "shared" | "unknown" {
  const scoped = register as ScopedRegister | undefined;
  if (scoped && typeof scoped.privacy === "function") return scoped.privacy(path, eye);
  return pagePrivacy(workspace, path);
}

function safeNameOf(eye: Eye, on: Key): string {
  const found = eye.nameOf(on);
  return found && found !== on ? sliceSafe(found, 1_000) : "";
}

function followSharedAlias(eye: Eye, start: Rec<typeof registeredFiles>): Rec<typeof registeredFiles> {
  let current = start;
  const visited = new Set<FileKey>([current.file]);
  while (current.sameAs && !visited.has(current.sameAs)) {
    visited.add(current.sameAs);
    const next = eye.get(registeredFiles, current.sameAs);
    if (!next || next.$.private) break;
    current = next;
  }
  return current;
}

export async function resolveTarget(
  on: Key,
  threadPrivate: boolean,
  eye: Eye,
  env: ReadEnv,
  register: FileRegister | undefined,
): Promise<ResolvedTarget | null> {
  if (!on) return null;
  const canReadPrivate = mayReadPrivate(eye, env.context.me);
  if (threadPrivate && !canReadPrivate) return null;

  if (on.startsWith("file:")) {
    const file = on as FileKey;
    const direct = eye.get(registeredFiles, file);
    if (!canReadPrivate) {
      if (direct?.$.private) return null;
      if (direct) {
        if (pathScope(register, env.context.workspace, direct.path, eye) === "private") return null;
        const canon = followSharedAlias(eye, direct);
        if (pathScope(register, env.context.workspace, canon.path, eye) === "private") return null;
        if (canon.gone) {
          return { on, title: sliceSafe(noteNameOf(canon.path), 1_000), path: sliceSafe(canon.path, 1_100), is: "deleted", canReadPassages: false };
        }
        if (register) {
          const info = registerAbout(register, canon.file, eye);
          if (info.is === "here") {
            if (info.private || pathScope(register, env.context.workspace, info.path, eye) === "private") return null;
            const infoRow = eye.get(registeredFiles, info.key);
            if (infoRow?.$.private) return null;
            return { on, title: sliceSafe(noteNameOf(info.path), 1_000), path: sliceSafe(info.path, 1_100), is: "here", canReadPassages: true };
          }
          if (info.is === "deleted" || info.is === "on-its-way") {
            const p = info.path && pathScope(register, env.context.workspace, info.path, eye) !== "private" ? info.path : canon.path;
            return { on, title: sliceSafe(noteNameOf(p), 1_000), path: sliceSafe(p, 1_100), is: info.is, canReadPassages: false };
          }
          return { on, title: sliceSafe(noteNameOf(canon.path), 1_000), path: sliceSafe(canon.path, 1_100), is: "unknown", canReadPassages: false };
        }
        return { on, title: sliceSafe(noteNameOf(canon.path), 1_000), path: sliceSafe(canon.path, 1_100), is: "here", canReadPassages: true };
      }

      const fate = eye.fate(registeredFiles, file);
      if (fate === "deleted" || fate === "on-its-way") {
        return { on, title: "", path: null, is: fate, canReadPassages: false };
      }
      if (!register && env.privacy && await env.privacy(on, eye) === "private") return null;
      return { on, title: safeNameOf(eye, on), path: null, is: "unknown", canReadPassages: false };
    }

    if (register) {
      const info = registerAbout(register, file, eye);
      if (info.is === "here") {
        return { on, title: sliceSafe(noteNameOf(info.path), 1_000), path: sliceSafe(info.path, 1_100), is: "here", canReadPassages: true };
      }
      if (info.is === "deleted" || info.is === "on-its-way") {
        return {
          on,
          title: info.path ? sliceSafe(noteNameOf(info.path), 1_000) : "",
          path: info.path ? sliceSafe(info.path, 1_100) : null,
          is: info.is,
          canReadPassages: false,
        };
      }
    }
    if (direct) {
      return {
        on,
        title: sliceSafe(noteNameOf(direct.path), 1_000),
        path: sliceSafe(direct.path, 1_100),
        is: direct.gone ? "deleted" : "here",
        canReadPassages: !direct.gone,
      };
    }
    const fate = eye.fate(registeredFiles, file);
    return { on, title: safeNameOf(eye, on), path: null, is: fate === "here" ? "unknown" : fate, canReadPassages: false };
  }

  const colon = on.indexOf(":");
  if (colon <= 0) return null;
  const kind = on.slice(0, colon);
  const rule = await env.itemRule(kind);
  if (rule) {
    const talk = rule.of(on, eye);
    if (talk.is === "missing") return null;
    if (talk.is === "deleted") return { on, title: safeNameOf(eye, on), path: null, is: "deleted", canReadPassages: false };
    if (talk.private && !canReadPrivate) return null;
    return { on, title: safeNameOf(eye, on), path: null, is: "here", canReadPassages: false };
  }

  if (kind === "task") {
    const row = eye.get(tasks, on as TaskKey);
    if (row) {
      if (row.$.private && !canReadPrivate) return null;
      return { on, title: sliceSafe(row.title, 1_000), path: null, is: "here", canReadPassages: false };
    }
    const fate = eye.fate(tasks, on as TaskKey);
    if (fate === "deleted" || fate === "on-its-way") {
      return { on, title: "", path: null, is: fate, canReadPassages: false };
    }
    return null;
  }

  return null;
}

export async function resolveOnKeys(
  wanted: readonly string[],
  eye: Eye,
  env: ReadEnv,
  register: FileRegister | undefined,
): Promise<ReadonlySet<string>> {
  const canReadPrivate = mayReadPrivate(eye, env.context.me);
  const scope = canReadPrivate ? undefined : ("shared" as const);
  const keys = new Set<string>();
  const unresolvedPaths: string[] = [];

  const addFileKeys = (candidate: FileKey) => {
    if (!canReadPrivate) {
      const row = eye.get(registeredFiles, candidate);
      if (row?.$.private) return;
      if (row && pathScope(register, env.context.workspace, row.path, eye) === "private") return;
    }
    keys.add(candidate);
  };

  for (const entry of wanted) {
    if (!entry) continue;
    if (entry.startsWith("file:")) {
      const file = entry as FileKey;
      if (!canReadPrivate && eye.get(registeredFiles, file)?.$.private) continue;
      const found = register ? registerKeysOf(register, file, eye) : [];
      if (found.length) {
        for (const k of found) addFileKeys(k);
      } else {
        addFileKeys(file);
      }
      continue;
    }
    const colon = entry.indexOf(":");
    if (colon > 0 && !entry.includes("/") && !entry.includes("\\")) {
      keys.add(entry);
      continue;
    }
    const clean = normalizePath(entry);
    if (!canReadPrivate && pathScope(register, env.context.workspace, clean, eye) === "private") continue;
    const found = register ? registerKeysOf(register, clean, eye) : [];
    const before = keys.size;
    for (const k of found) addFileKeys(k);
    if (keys.size === before) unresolvedPaths.push(clean);
  }

  if (unresolvedPaths.length > 0) {
    const visibleFiles = [...eye.all(registeredFiles, scope)].filter(row => canReadPrivate || !row.$.private);
    const remaining: string[] = [];
    for (const target of unresolvedPaths) {
      let matched = false;
      for (const row of visibleFiles) {
        if (!canReadPrivate && pathScope(register, env.context.workspace, row.path, eye) === "private") continue;
        if (samePath(row.path, target) || (row.missingAt && samePath(row.missingAt, target))) {
          matched = true;
          const group = register ? registerKeysOf(register, row.file, eye) : [row.file];
          for (const k of group.length ? group : [row.file]) addFileKeys(k);
        }
      }
      if (!matched) remaining.push(target);
    }
    if (remaining.length > 0) {
      for (const row of visibleFiles) {
        if (row.$.made.act === row.$.last.act) continue;
        if (!canReadPrivate && pathScope(register, env.context.workspace, row.path, eye) === "private") continue;
        const initial = await eye.asOf(registeredFiles, row.file, row.$.made.act);
        if (!initial) continue;
        if (remaining.some(target => samePath(initial.path, target))) {
          const group = register ? registerKeysOf(register, row.file, eye) : [row.file];
          for (const k of group.length ? group : [row.file]) addFileKeys(k);
        }
      }
    }
  }

  return keys;
}

export function threadReadable(row: Thread): boolean {
  return Boolean(row.on) && !unsettled(row, ["on"]);
}

export function stateOfThread(row: Thread): "open" | "resolved" | "resolved-unseen" {
  return standingOf(row).is;
}

export function passagePreview(eye: Eye, anchor: AnchorKey, canReadPrivate: boolean): { readonly anchor: AnchorKey; readonly text: string; readonly lost: boolean | null } {
  const row = eye.get(passages, anchor);
  const readable = row && (canReadPrivate || !row.$.private) ? row : undefined;
  const rawText = readable?.chosen?.words ?? readable?.read?.words ?? (readable?.old?.last ?? readable?.old?.first)?.quote ?? "";
  const seenRow = eye.get(seen, anchor);
  const lost = !seenRow?.is ? null : seenRow.is !== "here";
  return { anchor, text: sliceSafe(rawText, 400), lost };
}

export function passageSearchText(eye: Eye, anchor: AnchorKey, canReadPrivate: boolean): string {
  const row = eye.get(passages, anchor);
  if (!row || (!canReadPrivate && row.$.private)) return "";
  const parts: string[] = [];
  if (row.chosen) {
    parts.push(row.chosen.words);
    if (row.chosen.end) parts.push(row.chosen.end);
    for (const h of row.chosen.headings) parts.push(h);
  }
  if (row.read) {
    parts.push(row.read.words);
    if (row.read.end) parts.push(row.read.end);
    for (const h of row.read.headings) parts.push(h);
  }
  if (row.old) {
    const old = row.old.last ?? row.old.first;
    parts.push(old.quote);
    for (const h of old.headings) parts.push(h);
  }
  return parts.join(" ");
}

function projectWas(row: PassageRow): PassageWas | null {
  const pointedBy = authorOf(row.$.made)?.person ?? "";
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

function choicesOf(row: PassageRow, wrote: Stamp | null): readonly Choice[] {
  const first = row.read?.words ?? (row.old?.last ?? row.old?.first)?.quote ?? "";
  const format = (take: string, value: Evidence | null, stamp: Stamp): Choice => {
    const at = writtenAt(stamp);
    return {
      take,
      original: !value,
      by: authorOf(stamp)?.person ?? "",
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
  canReadPrivate: boolean,
): PassageReport[] {
  return anchorKeys.map(anchor => {
    const row = eye.get(passages, anchor);
    if (!row || (!canReadPrivate && row.$.private)) {
      const fate = row ? "unknown" : eye.fate(passages, anchor);
      return { anchor, file: null, was: null, choices: [], now: { is: fate === "here" ? "unknown" : fate } };
    }
    return {
      anchor,
      file: row.file ?? null,
      was: projectWas(row),
      choices: [...choicesOf(row, eye.wrote(passages, anchor, "chosen"))],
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

export function compareThreadActivity(
  a: { readonly thread: Thread; readonly visible: readonly Comment[] },
  b: { readonly thread: Thread; readonly visible: readonly Comment[] },
): number {
  const left = activityStampOf(a.thread, a.visible), right = activityStampOf(b.thread, b.visible);
  const leftAt = left.at ?? "", rightAt = right.at ?? "";
  if (leftAt !== rightAt) return rightAt > leftAt ? 1 : -1;
  if (left.n !== right.n) return right.n - left.n;
  if (left.act !== right.act) return right.act > left.act ? 1 : -1;
  return a.thread.thread < b.thread.thread ? -1 : a.thread.thread > b.thread.thread ? 1 : 0;
}

export function matchesThreadFilter(
  input: ThreadFilter,
  candidate: {
    readonly thread: Thread;
    readonly visible: readonly Comment[];
    readonly target: ResolvedTarget;
    readonly state: "open" | "resolved" | "resolved-unseen";
  },
  eye: Eye,
  env: ReadEnv,
  reads: IdentityReads | undefined,
  myIds: ReadonlySet<string>,
  canReadPrivate: boolean,
  needle: string,
  sinceMs: number | null,
): boolean {
  const wantedState = input.state ?? "open";
  if (wantedState === "open" && candidate.state === "resolved") return false;
  if (wantedState === "resolved" && candidate.state !== "resolved") return false;

  if (input.with === "me") {
    if (!candidate.visible.some(row => {
      const person = resolvedAuthorPerson(row, reads, env.identityOption);
      return person !== null && myIds.has(person);
    })) return false;
  } else if (input.with === "agents") {
    if (!candidate.visible.some(row => Boolean(authorOf(row.$.made)?.agent))) return false;
  }

  if (input.person !== undefined) {
    const wantedPerson = input.person;
    if (env.context.workspace.kind === "solo") {
      if (!myIds.has(wantedPerson)) return false;
    }
    if (!candidate.visible.some(row => {
      const raw = authorOf(row.$.made);
      if (!raw) return false;
      const resolved = resolvedAuthorPerson(row, reads, env.identityOption);
      return raw.person === wantedPerson || resolved === wantedPerson || (myIds.has(wantedPerson) && resolved !== null && myIds.has(resolved));
    })) return false;
  }

  if (sinceMs !== null) {
    if (!candidate.visible.some(row => {
      const at = row.$.made.at;
      if (!at) return false;
      const ms = Date.parse(at);
      return Number.isFinite(ms) && ms >= sinceMs;
    })) return false;
  }

  if (input.lost) {
    if (!candidate.thread.anchors.some(anchor => {
      const row = eye.get(seen, anchor);
      return Boolean(row?.is && row.is !== "here");
    })) return false;
  }

  if (needle) {
    const inTarget = candidate.target.title.toLowerCase().includes(needle)
      || (candidate.target.path?.toLowerCase().includes(needle) ?? false);
    if (!inTarget) {
      const inComments = candidate.visible.some(row => commentStateOf(row) === "here" && row.said.text.toLowerCase().includes(needle));
      if (!inComments) {
        const inPassages = candidate.thread.anchors.some(anchor => passageSearchText(eye, anchor, canReadPrivate).toLowerCase().includes(needle));
        if (!inPassages) return false;
      }
    }
  }

  return true;
}

export function orderedCommentEntries(
  rawThread: Thread,
  visible: readonly Comment[],
  deleted: readonly Comment[],
  eye: Eye,
  canReadPrivate: boolean,
): readonly ({ readonly kind: "visible"; readonly row: Comment } | { readonly kind: "deleted"; readonly row: Comment } | { readonly kind: "stub"; readonly comment: CommentKey; readonly is: "deleted" | "on-its-way" })[] {
  const visibleMap = new Map<CommentKey, Comment>(visible.map(one => [one.comment, one]));
  const deletedMap = new Map<CommentKey, Comment>(deleted.map(one => [one.comment, one]));
  const placed = new Set<CommentKey>();
  const out: ({ readonly kind: "visible"; readonly row: Comment } | { readonly kind: "deleted"; readonly row: Comment } | { readonly kind: "stub"; readonly comment: CommentKey; readonly is: "deleted" | "on-its-way" })[] = [];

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
    if ((!row || (!canReadPrivate && row.$.private)) && eye.fate(comments, rawThread.last) === "on-its-way") {
      placed.add(rawThread.last);
      out.push({ kind: "stub", comment: rawThread.last, is: "on-its-way" });
    }
  }

  return out;
}

export function rivalWordingsOf(row: Comment, tools: AuthorTools): readonly { readonly by: Writer | null; readonly at: string | null; readonly text: string }[] {
  return row.$.open
    .filter((issue): issue is Extract<Open, { readonly is: "other-value" }> => issue.is === "other-value" && issue.field === "said")
    .flatMap(issue => {
      const value = issue.value;
      const text = typeof value === "object" && value !== null && "text" in value && typeof (value as { readonly text?: unknown }).text === "string"
        ? (value as { readonly text: string }).text
        : null;
      return text === null ? [] : [{ by: writerOf(issue.wrote, tools), at: issue.wrote.at ?? null, text }];
    })
    .slice(0, 8);
}

export function reactionsOf(row: Comment, solo: boolean, myIds: ReadonlySet<string>): { readonly person: string; readonly is: "like" | "dislike" }[] {
  const out: { readonly person: string; readonly is: "like" | "dislike" }[] = [];
  for (const [person, reaction] of Object.entries(row.reactions)) {
    if (reaction !== "like" && reaction !== "dislike") continue;
    if (solo && !myIds.has(person)) continue;
    out.push({ person: sliceSafe(person, 80), is: reaction });
  }
  out.sort((a, b) => (a.person < b.person ? -1 : a.person > b.person ? 1 : 0));
  return out.slice(0, 500);
}
