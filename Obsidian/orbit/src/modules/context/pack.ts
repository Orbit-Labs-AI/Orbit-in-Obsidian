import {
  commentModule, comments, threads,
  type Comment, type CommentKey, type Thread, type ThreadKey,
} from "../../contracts/comment.ts";
import {
  contextRefusals, isWhole,
  type Ask, type ContextOmitted, type ContextPacket, type ContextSource, type ContextSourceKind,
  type Handle, type InclusionReason, type OmissionReason, type PrivacyClassifier, type Visibility,
} from "../../contracts/context.ts";
import {
  documentModule, files, getFile, registeredFiles,
  type FileKey,
} from "../../contracts/document.ts";
import { getProject, projectModule, projects, type ProjectKey } from "../../contracts/project.ts";
import {
  getDescription, getTask, taskModule, tasks,
  type TaskKey, type TaskProfile,
} from "../../contracts/task.ts";
import {
  digest, Refusal,
  type Context, type Eye, type Key, type Speaker,
} from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, hashOf, placeOf, read, spotOf, type Place, type Spot } from "../../shared/markdown/place.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import {
  authorLabel,
  formatProjectSummary, formatTaskSummary, formatThreadBounded, sortComments,
} from "./format.ts";
import {
  canonicalPlace, collectAroundBlocks, extractPassageText, fileKeyOfPlace, fitLeadingBlocks,
  formatHeadings, formatTableSpot, headingsAbove, isTableSpot, noteTitleOf, passageMatchesWords,
  revisionOfSpot,
} from "./notes.ts";

interface LoadedNote {
  readonly file: FileKey;
  readonly path: string;
  readonly title: string;
  readonly text: string;
  readonly version: string;
  readonly tree: MarkdownTree;
  readonly private: boolean;
}

type NoteResult =
  | { readonly ok: true; readonly note: LoadedNote }
  | { readonly ok: false; readonly why: "gone" | "not-allowed"; readonly title: string | null; readonly detail: string };

interface Deferred {
  run(): Promise<void>;
}

const NOT_ALLOWED_DETAIL = "not allowed";

function keyKind(value: string): string {
  const idx = value.indexOf(":");
  return idx > 0 ? value.slice(0, idx) : "";
}

function asRefusalCode(error: unknown): string | null {
  return error instanceof Refusal ? error.code : null;
}

export async function buildContextPacket(
  context: Context,
  caller: Speaker,
  eye: Eye,
  ask: Ask,
  limit: number,
  classifiers: () => readonly PrivacyClassifier[],
): Promise<ContextPacket> {
  if (!isWhole(ask)) {
    throw new Refusal("invalid", contextRefusals.invalid);
  }
  if (ask.words.length > limit) {
    throw new Refusal("too-long", contextRefusals["too-long"]);
  }

  const maySeePrivate = eye.by.person === context.me && ask.to.person === context.me;
  const vaultFiles = context.has(files) ? context.use(files) : undefined;
  const noteCache = new Map<FileKey, NoteResult>();

  const sources: ContextSource[] = [];
  const omitted: ContextOmitted[] = [];
  const includedAddresses = new Set<string>();
  const includedPassageFiles = new Set<FileKey>();
  const omittedKeys = new Set<string>();
  const parentQueue: Deferred[] = [];
  const aroundQueue: Deferred[] = [];
  let used = ask.words.length;

  const remaining = (): number => Math.max(0, limit - used);

  const pushOmitted = (entry: {
    readonly kind: ContextSourceKind | "unknown";
    readonly address: string;
    readonly title: string | null;
    readonly why: OmissionReason;
    readonly seen: string | null;
    readonly private: boolean;
    readonly detail: string;
  }): void => {
    const safe: ContextOmitted = entry.why === "not-allowed"
      ? {
          kind: entry.kind,
          address: entry.address,
          title: null,
          why: "not-allowed",
          seen: entry.seen,
          private: false,
          detail: NOT_ALLOWED_DETAIL,
        }
      : entry;
    const dedup = `${safe.address}\0${safe.why}\0${safe.detail}`;
    if (omittedKeys.has(dedup)) return;
    omittedKeys.add(dedup);
    omitted.push(safe);
  };

  const pushSource = (entry: Omit<ContextSource, "id" | "chars">): boolean => {
    if (includedAddresses.has(entry.address)) return false;
    if (entry.text.length === 0 || entry.text.length > remaining()) return false;
    includedAddresses.add(entry.address);
    const id = `S${sources.length + 1}`;
    sources.push({ ...entry, id, chars: entry.text.length });
    used += entry.text.length;
    return true;
  };

  const classifyPrivacy = async (target: Key, recordPrivate: boolean, path?: string): Promise<boolean> => {
    if (recordPrivate) return true;
    const list = classifiers();
    let sawShared = false;
    let sawUnknown = false;
    for (const provider of list) {
      let verdict: Visibility;
      try {
        verdict = await provider.classify(target, path);
      } catch {
        verdict = "unknown";
      }
      if (verdict === "private") return true;
      if (verdict === "unknown") sawUnknown = true;
      else if (verdict === "shared") sawShared = true;
    }
    if (sawUnknown) return context.workspace.kind === "team";
    if (sawShared) return false;
    return context.workspace.kind === "team";
  };

  const loadNote = async (fileKey: FileKey): Promise<NoteResult> => {
    const cached = noteCache.get(fileKey);
    if (cached) return cached;

    const finish = (res: NoteResult): NoteResult => {
      noteCache.set(fileKey, res);
      return res;
    };

    if (!context.isOn(documentModule)) {
      return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
    }

    const regRow = eye.get(registeredFiles, fileKey);
    let answer;
    try {
      answer = (await caller.call(getFile, { file: fileKey }, { signal: eye.signal })).out;
    } catch (error) {
      const code = asRefusalCode(error);
      if (code === "not-allowed" || code === "forbidden" || code === "off") {
        return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
      }
      return finish({ ok: false, why: "gone", title: null, detail: "file could not be resolved" });
    }

    if (answer.is !== "here") {
      if (!regRow && eye.fate(registeredFiles, fileKey) === "unknown" && answer.is !== "unknown") {
        return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
      }
      const title = regRow?.path ? noteTitleOf(regRow.path) : null;
      const detail = answer.is === "deleted" ? "file deleted"
        : answer.is === "on-its-way" ? "file not on this device yet"
        : "file unknown";
      return finish({ ok: false, why: "gone", title, detail });
    }

    if (!regRow) {
      return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
    }

    const isPrivate = await classifyPrivacy(fileKey, regRow.$.private, answer.path);
    if (isPrivate && !maySeePrivate) {
      return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
    }

    if (!vaultFiles) {
      return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
    }

    let raw: string;
    try {
      raw = await vaultFiles.read(answer.path);
    } catch (error) {
      const code = asRefusalCode(error);
      if (code === "not-allowed" || code === "forbidden") {
        return finish({ ok: false, why: "not-allowed", title: null, detail: NOT_ALLOWED_DETAIL });
      }
      return finish({ ok: false, why: "gone", title: noteTitleOf(answer.path), detail: "file missing on disk" });
    }

    const tree = parse(raw);
    const version = digest(raw);
    return finish({
      ok: true,
      note: {
        file: fileKey,
        path: answer.path,
        title: noteTitleOf(answer.path),
        text: raw,
        version,
        tree,
        private: isPrivate,
      },
    });
  };

  const addWholeNote = async (
    fileKey: FileKey,
    why: InclusionReason,
    seen: string | null,
    expectedWords: string | null,
  ): Promise<void> => {
    if (includedAddresses.has(fileKey)) return;
    const loaded = await loadNote(fileKey);
    if (!loaded.ok) {
      pushOmitted({
        kind: "note",
        address: fileKey,
        title: loaded.title,
        why: loaded.why,
        seen,
        private: false,
        detail: loaded.detail,
      });
      return;
    }
    const { note } = loaded;
    const changed = (seen !== null && seen !== note.version)
      || (expectedWords !== null && note.text !== expectedWords);
    const budget = remaining();

    if (note.text.length <= budget) {
      pushSource({
        kind: "note",
        address: fileKey,
        revision: note.version,
        seen,
        changed,
        private: note.private,
        why,
        title: note.title,
        text: note.text,
      });
      return;
    }

    const partial = fitLeadingBlocks(note.tree, budget);
    if (partial.included > 0) {
      pushSource({
        kind: "note",
        address: fileKey,
        revision: note.version,
        seen,
        changed,
        private: note.private,
        why,
        title: note.title,
        text: partial.text,
      });
      if (partial.omittedBlocks > 0) {
        pushOmitted({
          kind: "note",
          address: fileKey,
          title: note.title,
          why: "too-long",
          seen,
          private: note.private,
          detail: `omitted remaining ${partial.omittedBlocks} blocks (${partial.omittedChars} chars) due to budget`,
        });
      }
      return;
    }

    pushOmitted({
      kind: "note",
      address: fileKey,
      title: note.title,
      why: "too-long",
      seen,
      private: note.private,
      detail: `note needs ${note.text.length} chars, only ${budget} left`,
    });
  };

  const addPlace = async (
    place: string,
    why: InclusionReason,
    seen: string | null,
    expectedWords: string | null,
  ): Promise<void> => {
    const fileKey = fileKeyOfPlace(place);
    if (!fileKey) {
      pushOmitted({
        kind: "passage",
        address: place,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: "invalid place address",
      });
      return;
    }

    const loaded = await loadNote(fileKey);
    if (!loaded.ok) {
      pushOmitted({
        kind: "passage",
        address: place,
        title: loaded.title,
        why: loaded.why,
        seen,
        private: false,
        detail: loaded.detail,
      });
      return;
    }

    const { note } = loaded;
    const written = read(place as Place);
    if (written && !written.first) {
      await addWholeNote(fileKey, why, seen, expectedWords);
      return;
    }

    const sameVersion = seen !== null && (seen === note.version || seen.startsWith(`${note.version}:`));
    let found = find(note.tree, place as Place, sameVersion);
    if (found.state === "gone" && !sameVersion && written?.first && !written.first.proof && !written.first.id) {
      found = find(note.tree, place as Place, true);
    }

    if (found.state === "gone") {
      pushOmitted({
        kind: "passage",
        address: place,
        title: note.title,
        why: "gone",
        seen,
        private: note.private,
        detail: "passage no longer exists in note",
      });
      return;
    }

    if (found.state === "unsure") {
      pushOmitted({
        kind: "passage",
        address: place,
        title: note.title,
        why: "changed",
        seen,
        private: note.private,
        detail: `passage changed ambiguously (${found.candidates.length} candidates)`,
      });
      return;
    }

    const spot: Spot = found.at;
    const spotHash = hashOf(note.tree, spot);
    const rev = revisionOfSpot(note.tree, note.version, spot);
    const addr = canonicalPlace(note.tree, fileKey, spot);
    const changed = found.state === "changed"
      || (seen !== null && seen !== rev && seen !== note.version && seen !== spotHash)
      || (expectedWords !== null && !passageMatchesWords(note.tree, spot, expectedWords));

    includedPassageFiles.add(fileKey);

    const budget = remaining();
    if (isTableSpot(note.tree, spot)) {
      const sliced = formatTableSpot(note.tree, spot, budget);
      if (!sliced || sliced.text.length === 0) {
        pushOmitted({
          kind: "table",
          address: addr,
          title: `${note.title} — Table`,
          why: "too-long",
          seen,
          private: note.private,
          detail: `table exceeds remaining budget (${budget} chars left)`,
        });
      } else {
        pushSource({
          kind: "table",
          address: addr,
          revision: rev,
          seen,
          changed,
          private: note.private,
          why,
          title: `${note.title} — Table`,
          text: sliced.text,
        });
        if (sliced.omittedRows > 0) {
          pushOmitted({
            kind: "table",
            address: addr,
            title: `${note.title} — Table`,
            why: "too-long",
            seen,
            private: note.private,
            detail: `omitted ${sliced.omittedRows} table rows (${sliced.omittedChars} chars) due to budget`,
          });
        }
      }
    } else {
      const passageText = extractPassageText(note.tree, spot);
      if (passageText.length <= budget) {
        pushSource({
          kind: "passage",
          address: addr,
          revision: rev,
          seen,
          changed,
          private: note.private,
          why,
          title: `${note.title} — Passage`,
          text: passageText,
        });
      } else {
        pushOmitted({
          kind: "passage",
          address: addr,
          title: `${note.title} — Passage`,
          why: "too-long",
          seen,
          private: note.private,
          detail: `passage needs ${passageText.length} chars, only ${budget} left`,
        });
      }
    }

    const above = headingsAbove(note.tree, spot);
    if (above.length > 0) {
      parentQueue.push({
        run: async () => {
          const headingsText = formatHeadings(note.tree, above);
          const headingAddr = `${placeOf(note.tree, fileKey, spotOf([above.at(-1)!]))}#headings`;
          if (includedAddresses.has(headingAddr)) return;
          if (headingsText.length <= remaining()) {
            pushSource({
              kind: "headings",
              address: headingAddr,
              revision: note.version,
              seen: null,
              changed: false,
              private: note.private,
              why: "parent",
              title: `${note.title} — Headings`,
              text: headingsText,
            });
          } else {
            pushOmitted({
              kind: "headings",
              address: headingAddr,
              title: `${note.title} — Headings`,
              why: "too-long",
              seen: null,
              private: note.private,
              detail: `headings need ${headingsText.length} chars, only ${remaining()} left`,
            });
          }
        },
      });
    }

    aroundQueue.push({
      run: async () => {
        const avail = remaining();
        const around = collectAroundBlocks(note.tree, spot, avail);
        if (around.before && around.before.spot) {
          const beforeAddr = canonicalPlace(note.tree, fileKey, around.before.spot);
          pushSource({
            kind: "around",
            address: beforeAddr,
            revision: revisionOfSpot(note.tree, note.version, around.before.spot),
            seen: null,
            changed: false,
            private: note.private,
            why: "around",
            title: `${note.title} — Before passage`,
            text: around.before.text,
          });
        }
        if (around.after && around.after.spot) {
          const afterAddr = canonicalPlace(note.tree, fileKey, around.after.spot);
          pushSource({
            kind: "around",
            address: afterAddr,
            revision: revisionOfSpot(note.tree, note.version, around.after.spot),
            seen: null,
            changed: false,
            private: note.private,
            why: "around",
            title: `${note.title} — After passage`,
            text: around.after.text,
          });
        }
        if (around.omittedBlocks > 0) {
          pushOmitted({
            kind: "around",
            address: fileKey,
            title: note.title,
            why: "too-long",
            seen: null,
            private: note.private,
            detail: `omitted remaining ${around.omittedBlocks} surrounding blocks (${around.omittedChars} chars) due to budget`,
          });
        }
      },
    });
  };

  const addProject = async (
    projectKey: ProjectKey,
    why: InclusionReason,
    seen: string | null,
    expandNote: boolean,
  ): Promise<void> => {
    if (includedAddresses.has(projectKey)) return;
    if (!context.isOn(projectModule)) {
      pushOmitted({
        kind: "project",
        address: projectKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const row = eye.get(projects, projectKey);
    if (!row) {
      pushOmitted({
        kind: "project",
        address: projectKey,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: "project not found",
      });
      return;
    }

    const isPrivate = await classifyPrivacy(projectKey, row.$.private);
    if (isPrivate && !maySeePrivate) {
      pushOmitted({
        kind: "project",
        address: projectKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    let fetched;
    try {
      fetched = (await caller.call(getProject, { project: projectKey }, { signal: eye.signal })).out;
    } catch (error) {
      const code = asRefusalCode(error);
      pushOmitted({
        kind: "project",
        address: projectKey,
        title: code === "missing" ? row.name : null,
        why: code === "missing" ? "gone" : "not-allowed",
        seen,
        private: false,
        detail: code === "missing" ? "project not found" : NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const visibleNote = fetched.note && eye.get(registeredFiles, fetched.note) ? fetched.note : null;
    const visibleFiles = fetched.files.filter(f => eye.get(registeredFiles, f) !== undefined);
    const text = formatProjectSummary(fetched, visibleNote, visibleFiles, context.workspace.kind === "team");
    const changed = seen !== null && seen !== fetched.revision;
    const title = `Project: ${fetched.name}`;

    if (text.length <= remaining()) {
      pushSource({
        kind: "project",
        address: projectKey,
        revision: fetched.revision,
        seen,
        changed,
        private: isPrivate,
        why,
        title,
        text,
      });
    } else {
      pushOmitted({
        kind: "project",
        address: projectKey,
        title,
        why: "too-long",
        seen,
        private: isPrivate,
        detail: `project needs ${text.length} chars, only ${remaining()} left`,
      });
    }

    if (expandNote && visibleNote) {
      aroundQueue.push({
        run: async () => {
          if (!includedAddresses.has(visibleNote) && !includedPassageFiles.has(visibleNote)) {
            await addWholeNote(visibleNote, "around", null, null);
          }
        },
      });
    }
  };

  const threadRevision = (thread: Thread, ordered: readonly Comment[]): string => {
    const commentsHash = digest(JSON.stringify(ordered.map(c => [c.comment, c.$.revision])));
    return `${thread.$.revision}:${commentsHash}`;
  };

  const addThread = async (
    threadKey: ThreadKey,
    why: InclusionReason,
    seen: string | null,
    focal: CommentKey | null,
    includeTargetParent: boolean,
  ): Promise<void> => {
    if (includedAddresses.has(threadKey)) return;
    if (!context.isOn(commentModule)) {
      pushOmitted({
        kind: "thread",
        address: threadKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const thread = eye.get(threads, threadKey);
    if (!thread) {
      pushOmitted({
        kind: "thread",
        address: threadKey,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: "thread not found",
      });
      return;
    }

    const ordered = sortComments([...eye.all(comments)].filter(c => c.thread === threadKey));
    const anyPrivateRecord = thread.$.private || ordered.some(c => c.$.private);
    let targetPrivate = false;
    let targetLabel: string | null = null;

    if (thread.on.startsWith("file:")) {
      const regRow = eye.get(registeredFiles, thread.on as FileKey);
      if (regRow) {
        targetPrivate = await classifyPrivacy(thread.on, regRow.$.private, regRow.path);
        targetLabel = noteTitleOf(regRow.path);
      } else {
        targetPrivate = await classifyPrivacy(thread.on, false);
      }
    } else if (thread.on.startsWith("task:")) {
      const tRow = eye.get(tasks, thread.on as TaskKey);
      if (tRow) {
        targetPrivate = await classifyPrivacy(thread.on, tRow.$.private);
        targetLabel = tRow.title;
      } else {
        targetPrivate = await classifyPrivacy(thread.on, false);
      }
    }

    const isPrivate = (await classifyPrivacy(threadKey, anyPrivateRecord)) || targetPrivate;
    if (isPrivate && !maySeePrivate) {
      pushOmitted({
        kind: "thread",
        address: threadKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const rev = threadRevision(thread, ordered);
    const focalRow = focal ? ordered.find(c => c.comment === focal) : undefined;
    const anyEditedAfterThread = ordered.some(c => c.$.last.n > thread.$.last.n);
    const matchesThreadRev = seen === thread.$.revision && !anyEditedAfterThread;
    const matchesFocalRev = focalRow !== undefined && seen === focalRow.$.revision && !anyEditedAfterThread && thread.last === focalRow.comment;
    const changed = seen !== null && seen !== rev && !matchesThreadRev && !matchesFocalRev;

    const title = targetLabel ? `Thread on ${targetLabel}` : `Thread ${threadKey}`;
    const budget = remaining();
    const formatted = formatThreadBounded(thread, ordered, budget, focal, targetLabel);

    if (formatted.text.length > 0) {
      pushSource({
        kind: "thread",
        address: threadKey,
        revision: rev,
        seen,
        changed,
        private: isPrivate,
        why,
        title,
        text: formatted.text,
      });
      if (formatted.omittedCount > 0) {
        pushOmitted({
          kind: "thread",
          address: threadKey,
          title,
          why: "too-long",
          seen,
          private: isPrivate,
          detail: `omitted ${formatted.omittedCount} comments (${formatted.omittedChars} chars) due to budget`,
        });
      }
    } else {
      pushOmitted({
        kind: "thread",
        address: threadKey,
        title,
        why: "too-long",
        seen,
        private: isPrivate,
        detail: `thread needs ${formatted.omittedChars} chars, only ${budget} left`,
      });
    }

    if (includeTargetParent) {
      parentQueue.push({
        run: async () => {
          if (thread.on.startsWith("file:")) {
            const targetFile = thread.on as FileKey;
            if (!includedAddresses.has(targetFile) && !includedPassageFiles.has(targetFile)) {
              await addWholeNote(targetFile, "parent", null, null);
            }
            if (thread.anchor && !includedPassageFiles.has(targetFile)) {
              pushOmitted({
                kind: "passage",
                address: thread.anchor,
                title: targetLabel,
                why: "gone",
                seen: null,
                private: isPrivate,
                detail: "anchor passage lookup module is not available yet",
              });
            }
          } else if (thread.on.startsWith("task:")) {
            const targetTask = thread.on as TaskKey;
            if (!includedAddresses.has(targetTask)) {
              await addTask(targetTask, "parent", null, false);
            }
          }
        },
      });
    }
  };

  const addComment = async (commentKey: CommentKey, why: InclusionReason, seen: string | null): Promise<void> => {
    if (!context.isOn(commentModule)) {
      pushOmitted({
        kind: "thread",
        address: commentKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const row = eye.get(comments, commentKey);
    if (!row) {
      pushOmitted({
        kind: "thread",
        address: commentKey,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: "comment not found",
      });
      return;
    }

    if (row.thread) {
      await addThread(row.thread, why, seen, commentKey, true);
      return;
    }

    const isPrivate = await classifyPrivacy(commentKey, row.$.private);
    if (isPrivate && !maySeePrivate) {
      pushOmitted({
        kind: "thread",
        address: commentKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const changed = seen !== null && seen !== row.$.revision;
    const text = `[${row.comment}] ${authorLabel(row)} (${writtenAt(row.$.made) ?? "unknown time"}):\n${row.said.text}`;
    if (text.length <= remaining()) {
      pushSource({
        kind: "thread",
        address: commentKey,
        revision: row.$.revision,
        seen,
        changed,
        private: isPrivate,
        why,
        title: `Comment ${commentKey}`,
        text,
      });
    } else {
      pushOmitted({
        kind: "thread",
        address: commentKey,
        title: `Comment ${commentKey}`,
        why: "too-long",
        seen,
        private: isPrivate,
        detail: `comment needs ${text.length} chars, only ${remaining()} left`,
      });
    }
  };

  const filterVisibleTaskProfile = (profile: TaskProfile) => {
    const visibleParents = profile.parents.filter(p => eye.get(tasks, p.key) !== undefined);
    const visibleProject = profile.project && eye.get(projects, profile.project.key)
      ? {
          key: profile.project.key,
          name: profile.project.name,
          note: profile.project.note && eye.get(registeredFiles, profile.project.note) ? profile.project.note : null,
        }
      : null;

    const visibleWaiting: string[] = [];
    const visiblePrereqKeys: TaskKey[] = [];
    for (const w of profile.waiting.rows) {
      if (w.on === "prerequisite") {
        if (w.key.startsWith("task:")) {
          if (eye.get(tasks, w.key as TaskKey)) {
            visibleWaiting.push(`${w.title} (${w.key})`);
            visiblePrereqKeys.push(w.key as TaskKey);
          }
        } else {
          visibleWaiting.push(`${w.title} (${w.key})`);
        }
      } else if (w.on === "start") {
        visibleWaiting.push(`starts ${w.day}`);
      } else if (w.on === "circle") {
        visibleWaiting.push(`cycle (${w.tasks.filter(k => eye.get(tasks, k) !== undefined).join(", ")})`);
      }
    }

    const visibleRelated: string[] = [];
    const visibleRelatedTaskKeys: TaskKey[] = [];
    for (const r of profile.related.rows) {
      if (r.key.startsWith("task:")) {
        if (eye.get(tasks, r.key as TaskKey)) {
          visibleRelated.push(`${r.title} (${r.key}, ${r.state})`);
          visibleRelatedTaskKeys.push(r.key as TaskKey);
        }
      } else {
        visibleRelated.push(`${r.title} (${r.key}, ${r.state})`);
      }
    }

    const visibleSubtasks: string[] = [];
    const visibleSubtaskKeys: TaskKey[] = [];
    for (const s of profile.subtasks.rows) {
      if (eye.get(tasks, s.key)) {
        visibleSubtasks.push(`${s.title} (${s.key}, ${s.status})`);
        visibleSubtaskKeys.push(s.key);
      }
    }

    const visibleDependents: string[] = [];
    const visibleDependentKeys: TaskKey[] = [];
    for (const d of profile.dependents.rows) {
      if (eye.get(tasks, d.key)) {
        visibleDependents.push(`${d.title} (${d.key}, ${d.status})`);
        visibleDependentKeys.push(d.key);
      }
    }

    const visibleFiles: string[] = [];
    const visibleFileKeys: FileKey[] = [];
    for (const f of profile.files.rows) {
      const fRow = eye.get(registeredFiles, f.key);
      if (fRow) {
        visibleFiles.push(`${f.name} (${f.key})`);
        visibleFileKeys.push(f.key);
      }
    }

    return {
      visibleParents,
      visibleProject,
      visibleWaiting,
      visiblePrereqKeys,
      visibleRelated,
      visibleRelatedTaskKeys,
      visibleSubtasks,
      visibleSubtaskKeys,
      visibleDependents,
      visibleDependentKeys,
      visibleFiles,
      visibleFileKeys,
    };
  };

  const addTask = async (
    taskKey: TaskKey,
    why: InclusionReason,
    seen: string | null,
    expandRelations: boolean,
  ): Promise<void> => {
    if (includedAddresses.has(taskKey)) return;
    if (!context.isOn(taskModule)) {
      pushOmitted({
        kind: "task",
        address: taskKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    const row = eye.get(tasks, taskKey);
    if (!row) {
      pushOmitted({
        kind: "task",
        address: taskKey,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: "task not found",
      });
      return;
    }

    const isPrivate = await classifyPrivacy(taskKey, row.$.private);
    if (isPrivate && !maySeePrivate) {
      pushOmitted({
        kind: "task",
        address: taskKey,
        title: null,
        why: "not-allowed",
        seen,
        private: false,
        detail: NOT_ALLOWED_DETAIL,
      });
      return;
    }

    let profile: TaskProfile;
    try {
      profile = (await caller.call(getTask, { task: taskKey }, { signal: eye.signal })).out;
    } catch (error) {
      const code = asRefusalCode(error);
      pushOmitted({
        kind: "task",
        address: taskKey,
        title: code === "missing" ? row.title : null,
        why: code === "missing" ? "gone" : "not-allowed",
        seen,
        private: false,
        detail: code === "missing" ? "task not found" : NOT_ALLOWED_DETAIL,
      });
      return;
    }

    let fullDescription = profile.fields?.description.text ?? "";
    if (profile.fields?.description.more) {
      try {
        const desc = (await caller.call(getDescription, { task: taskKey }, { signal: eye.signal })).out;
        fullDescription = desc.text;
      } catch {
      }
    }

    const rawFiltered = filterVisibleTaskProfile(profile);
    const allowedFiles: string[] = [];
    const allowedFileKeys: FileKey[] = [];
    for (let i = 0; i < rawFiltered.visibleFileKeys.length; i++) {
      const fk = rawFiltered.visibleFileKeys[i]!;
      const fRow = eye.get(registeredFiles, fk);
      if (!fRow) continue;
      const fPriv = await classifyPrivacy(fk, fRow.$.private, fRow.path);
      if (fPriv && !maySeePrivate) continue;
      allowedFiles.push(rawFiltered.visibleFiles[i]!);
      allowedFileKeys.push(fk);
    }
    let allowedProject = rawFiltered.visibleProject;
    if (allowedProject?.note) {
      const nRow = eye.get(registeredFiles, allowedProject.note as FileKey);
      if (!nRow || ((await classifyPrivacy(allowedProject.note as FileKey, nRow.$.private, nRow.path)) && !maySeePrivate)) {
        allowedProject = { ...allowedProject, note: null };
      }
    }
    const filtered = {
      ...rawFiltered,
      visibleProject: allowedProject,
      visibleFiles: allowedFiles,
      visibleFileKeys: allowedFileKeys,
    };
    const formatted = formatTaskSummary({
      profile,
      description: fullDescription,
      visibleParents: filtered.visibleParents,
      visibleProject: filtered.visibleProject,
      visibleWaiting: filtered.visibleWaiting,
      visibleDependents: filtered.visibleDependents,
      visibleRelated: filtered.visibleRelated,
      visibleSubtasks: filtered.visibleSubtasks,
      visibleFiles: filtered.visibleFiles,
    });

    const changed = seen !== null && seen !== profile.revision;
    const title = `Task: ${profile.fields?.title ?? row.title}`;
    const budget = remaining();

    if (formatted.full.length <= budget) {
      pushSource({
        kind: "task",
        address: taskKey,
        revision: profile.revision,
        seen,
        changed,
        private: isPrivate,
        why,
        title,
        text: formatted.full,
      });
    } else if (formatted.header.length <= budget) {
      pushSource({
        kind: "task",
        address: taskKey,
        revision: profile.revision,
        seen,
        changed,
        private: isPrivate,
        why,
        title,
        text: formatted.header,
      });
      if (formatted.descriptionLength > 0) {
        pushOmitted({
          kind: "task",
          address: taskKey,
          title,
          why: "too-long",
          seen,
          private: isPrivate,
          detail: `task description (${formatted.descriptionLength} chars) omitted due to budget`,
        });
      }
    } else {
      pushOmitted({
        kind: "task",
        address: taskKey,
        title,
        why: "too-long",
        seen,
        private: isPrivate,
        detail: `task needs ${formatted.full.length} chars, only ${budget} left`,
      });
    }

    if (!expandRelations) return;

    const directParent = filtered.visibleParents.at(-1);
    if (directParent) {
      parentQueue.push({
        run: async () => {
          await addTask(directParent.key, "parent", null, false);
        },
      });
    }

    if (filtered.visibleProject) {
      const projectKey = filtered.visibleProject.key;
      parentQueue.push({
        run: async () => {
          await addProject(projectKey, "parent", null, false);
        },
      });
    }

    if (context.isOn(commentModule)) {
      const taskThreadKeys = new Set<ThreadKey>(profile.threads.rows.map(r => r.key));
      for (const t of eye.all(threads)) {
        if (t.on === taskKey) taskThreadKeys.add(t.thread);
      }
      const orderedThreads = [...taskThreadKeys]
        .map(k => eye.get(threads, k))
        .filter((t): t is Thread => t !== undefined)
        .sort((a, b) => {
          const aOpen = a.resolved ? 1 : 0;
          const bOpen = b.resolved ? 1 : 0;
          if (aOpen !== bOpen) return aOpen - bOpen;
          return b.$.last.n - a.$.last.n;
        });

      for (const thread of orderedThreads) {
        aroundQueue.push({
          run: async () => {
            await addThread(thread.thread, "around", null, null, false);
          },
        });
      }
    }

    const neighborTasks: TaskKey[] = [
      ...filtered.visiblePrereqKeys,
      ...filtered.visibleRelatedTaskKeys,
      ...filtered.visibleSubtaskKeys,
      ...filtered.visibleDependentKeys,
    ];
    for (const relTask of neighborTasks) {
      aroundQueue.push({
        run: async () => {
          await addTask(relTask, "around", null, false);
        },
      });
    }

    for (const attachedFile of filtered.visibleFileKeys) {
      aroundQueue.push({
        run: async () => {
          if (!includedAddresses.has(attachedFile) && !includedPassageFiles.has(attachedFile)) {
            await addWholeNote(attachedFile, "around", null, null);
          }
        },
      });
    }
  };

  const handlePrimary = async (handle: Handle): Promise<void> => {
    const { on, seen, words, why } = handle;
    if (on.to === "file") {
      await addWholeNote(on.file, why, seen, words);
      return;
    }
    if (on.to === "place") {
      await addPlace(on.place, why, seen, words);
      return;
    }
    if (on.to === "item") {
      const kind = keyKind(on.item);
      if (kind === "task") {
        await addTask(on.item as TaskKey, why, seen, true);
        return;
      }
      if (kind === "project") {
        await addProject(on.item as ProjectKey, why, seen, true);
        return;
      }
      if (kind === "thread") {
        await addThread(on.item as ThreadKey, why, seen, null, true);
        return;
      }
      if (kind === "comment") {
        await addComment(on.item as CommentKey, why, seen);
        return;
      }
      if (kind === "file") {
        await addWholeNote(on.item as FileKey, why, seen, words);
        return;
      }
      pushOmitted({
        kind: "unknown",
        address: on.item,
        title: null,
        why: "gone",
        seen,
        private: false,
        detail: `unsupported item kind "${kind || "unknown"}"`,
      });
      return;
    }
    pushOmitted({
      kind: "unknown",
      address: `tool:${on.tool}`,
      title: null,
      why: "not-allowed",
      seen,
      private: false,
      detail: NOT_ALLOWED_DETAIL,
    });
  };

  const primaryHere = ask.about.filter(h => h.why === "here");
  const primaryChosen = ask.about.filter(h => h.why === "chosen");

  for (const handle of primaryHere) await handlePrimary(handle);
  for (const handle of primaryChosen) await handlePrimary(handle);
  for (const step of parentQueue) await step.run();
  for (const step of aroundQueue) await step.run();

  return {
    request: ask.request,
    words: ask.words,
    limit,
    used,
    hasPrivate: sources.some(s => s.private),
    sources,
    omitted,
  };
}
