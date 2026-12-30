import { passages, type AnchorKey, type Anchors } from "../../contracts/anchor.ts";
import { commentModule, comments, threads, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import type { ItemRule } from "../../contracts/comment-items.ts";
import type { SourceCheck, SourceStanding } from "../../contracts/context.ts";
import { getBlocks, type NoteMoments } from "../../contracts/docmodel.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { documentModule, getFile, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { livePrivacy, type Guard } from "../../contracts/guard.ts";
import { entries, getEntry, memoryModule, type MemoryKey } from "../../contracts/memory.ts";
import { getMessage, messages, type MessageKey } from "../../contracts/message.ts";
import { getProject, projectModule, projects, type ProjectKey } from "../../contracts/project.ts";
import { getTask, taskModule, tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Context, type Eye, type Fate, type Key } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, read, type Place } from "../../shared/markdown/place.ts";
import { discussions } from "./format.ts";
import { titleOf } from "./notes.ts";

export interface StandingDeps {
  readonly context: Context;
  classify(key: Key, path?: string): Promise<boolean>;
  register(): Promise<FileRegister | undefined>;
  moments(): Promise<NoteMoments | undefined>;
  anchors(): Promise<Anchors | undefined>;
  guard(): Promise<Guard | undefined>;
  identity?(): IdentityReads | undefined;
  messageRule(): Promise<ItemRule | undefined>;
}

type OpenedNote =
  | { readonly is: "ok"; readonly path: string; readonly title: string; readonly version: string; readonly text: string }
  | { readonly is: "done"; readonly standing: SourceStanding };

const baseVersion = (version: string): string => version.split("~")[0]!;
const missing = (fate: Fate): SourceStanding => ({ title: null, state: fate === "deleted" ? "gone" : "not-allowed" });

export async function checkStanding(
  deps: StandingDeps,
  eye: Eye,
  sources: readonly SourceCheck[],
): Promise<SourceStanding[]> {
  const { context, classify } = deps;
  const noteCache = new Map<FileKey, Promise<OpenedNote>>();

  async function openNote(file: FileKey): Promise<OpenedNote> {
    const cached = noteCache.get(file);
    if (cached) return cached;
    const work = (async (): Promise<OpenedNote> => {
      if (!context.isOn(documentModule)) return { is: "done", standing: { title: null, state: "not-allowed" } };
      if (!eye.may(getFile).yes || !eye.may(getBlocks).yes) {
        return { is: "done", standing: { title: null, state: "not-allowed" } };
      }
      const row = eye.get(registeredFiles, file);
      if (!row) return { is: "done", standing: missing(eye.fate(registeredFiles, file)) };
      const reg = await deps.register();
      let about = reg?.about(file, eye);
      if (context.workspace.kind === "team" && about?.is === "unknown" && reg?.privacy(row.path, eye) === "unknown") {
        await livePrivacy(await deps.guard(), row.path, eye.signal);
        about = reg?.about(file, eye);
      }
      const path = (about && about.is !== "unknown" && about.path) || row.path;
      const hidden = row.$.private
        || (about && about.is !== "unknown" && Boolean(about.private))
        || await classify(file, path)
        || (path !== row.path && await classify(file, row.path));
      if ((hidden || !about || about.is === "unknown" || about.is === "on-its-way") && !eye.readPrivate()) {
        return { is: "done", standing: { title: null, state: "not-allowed" } };
      }
      const title = titleOf(path);
      if (about?.is === "deleted" || (!about && row.gone)) return { is: "done", standing: { title, state: "gone" } };
      if (about?.is === "on-its-way") return { is: "done", standing: { title, state: "not-here" } };
      if (about?.is === "unknown") return { is: "done", standing: { title, state: "gone" } };

      const moment = await deps.moments();
      if (moment) {
        try {
          const note = await moment.readAs({ file }, eye);
          if (note.path !== path && await classify(file, note.path) && !eye.readPrivate()) {
            return { is: "done", standing: { title: null, state: "not-allowed" } };
          }
          return { is: "ok", path: note.path, title: titleOf(note.path), version: note.version, text: note.text };
        } catch (error) {
          if (error instanceof Refusal) {
            if (error.code === "no-note" || error.code === "gone") return { is: "done", standing: { title, state: "gone" } };
            if (error.code === "on-its-way" || error.code === "not-here") return { is: "done", standing: { title, state: "not-here" } };
            if (error.code === "off" || error.code === "not-allowed" || error.code === "forbidden" || error.code === "private") {
              return { is: "done", standing: { title: null, state: "not-allowed" } };
            }
            return { is: "done", standing: { title, state: "not-here" } };
          }
          throw error;
        }
      }

      return { is: "done", standing: { title, state: "not-here" } };
    })();
    noteCache.set(file, work);
    return work;
  }

  async function checkFile(address: string, revision: string): Promise<SourceStanding> {
    const written = read(address as Place);
    if (!written) return { title: null, state: "gone" };
    const opened = await openNote(written.file as FileKey);
    if (opened.is === "done") return opened.standing;
    if (baseVersion(opened.version) === baseVersion(revision)) return { title: opened.title, state: "same" };
    if (!written.first) return { title: opened.title, state: "changed" };
    const found = find(parse(opened.text), address as Place, false);
    if (found.state === "same") return { title: opened.title, state: "same" };
    if (found.state === "gone") {
      if (written.first.proof?.runs) return { title: opened.title, state: "changed" };
      return { title: opened.title, state: "gone" };
    }
    return { title: opened.title, state: "changed" };
  }

  async function checkAnchor(address: AnchorKey): Promise<SourceStanding> {
    const row = eye.get(passages, address);
    if (!row) return missing(eye.fate(passages, address));
    const hidden = row.$.private || await classify(address);
    if (hidden && !eye.readPrivate()) return { title: null, state: "not-allowed" };
    if (!row.file) return { title: null, state: "gone" };
    const opened = await openNote(row.file);
    if (opened.is === "done") return opened.standing;
    const evidence = row.chosen ?? row.read;
    if (!evidence) return { title: opened.title, state: "gone" };
    const engine = await deps.anchors();
    if (engine) {
      const { version } = engine.see(row.file, opened.text);
      const located = await engine.locate(row.file, version, evidence);
      if (located?.span) return { title: opened.title, state: located.changed ? "changed" : "same" };
      const found = find(parse(opened.text), evidence.place as Place, false);
      if (found.state === "gone") return { title: opened.title, state: "gone" };
      return { title: opened.title, state: "changed" };
    }
    const found = find(parse(opened.text), evidence.place as Place, false);
    if (found.state === "same") return { title: opened.title, state: "same" };
    if (found.state === "gone") return { title: opened.title, state: "gone" };
    return { title: opened.title, state: "changed" };
  }

  async function checkMemory(entry: MemoryKey, revision: string): Promise<SourceStanding> {
    if (!context.isOn(memoryModule) || !eye.may(getEntry).yes) return { title: null, state: "not-allowed" };
    const row = eye.get(entries, entry);
    if (!row) return missing(eye.fate(entries, entry));
    const hidden = row.$.private || await classify(entry);
    if (hidden && !eye.readPrivate()) return { title: null, state: "not-allowed" };
    const same = !row.$.open.length && (revision === row.$.revision || revision === digest(row.$.revision));
    return { title: row.text, state: same ? "same" : "changed" };
  }

  async function checkTask(task: TaskKey, revision: string): Promise<SourceStanding> {
    if (!context.isOn(taskModule)) return { title: null, state: "not-allowed" };
    if (!eye.may(getTask).yes) return { title: null, state: "not-allowed" };
    const row = eye.get(tasks, task);
    if (!row) return missing(eye.fate(tasks, task));
    const hidden = row.$.private || await classify(task);
    if (hidden && !eye.readPrivate()) return { title: null, state: "not-allowed" };
    const same = revision === row.$.revision || revision === digest(row.$.revision);
    return { title: row.title, state: same ? "same" : "changed" };
  }

  async function checkProject(project: ProjectKey, revision: string): Promise<SourceStanding> {
    if (!context.isOn(projectModule)) return { title: null, state: "not-allowed" };
    if (!eye.may(getProject).yes) return { title: null, state: "not-allowed" };
    const row = eye.get(projects, project);
    if (!row) return missing(eye.fate(projects, project));
    const hidden = row.$.private || await classify(project);
    if (hidden && !eye.readPrivate()) return { title: null, state: "not-allowed" };
    const same = revision === row.$.revision || revision === digest(row.$.revision);
    return { title: row.name, state: same ? "same" : "changed" };
  }

  async function checkMessage(message: MessageKey, revision: string): Promise<SourceStanding> {
    const denied = { title: null, state: "not-allowed" } as const;
    if (!eye.may(getMessage).yes) return denied;
    const rule = await deps.messageRule();
    const talk = rule?.of(message, eye);
    if (talk?.is === "deleted") return { title: null, state: "gone" };
    if (talk?.is !== "open" || (talk.private || await classify(message)) && !eye.readPrivate()) return denied;
    const row = eye.get(messages, message);
    if (!row) return denied;
    const same = !row.$.open.length && (revision === row.$.revision || revision === digest(row.$.revision));
    return { title: row.title, state: same ? "same" : "changed" };
  }

  async function checkDiscussion(address: Key<"thread" | "comment">, revision: string): Promise<SourceStanding> {
    if (!context.isOn(commentModule)) return { title: null, state: "not-allowed" };
    const [row] = discussions(context, eye, address, deps.identity?.());
    if (!row) {
      return missing(address.startsWith("thread:")
        ? eye.fate(threads, address as ThreadKey)
        : eye.fate(comments, address as CommentKey));
    }
    let hidden = row.private || await classify(row.key);
    for (const line of row.lines) hidden ||= line.private || await classify(line.key);
    if (hidden && !eye.readPrivate()) return { title: null, state: "not-allowed" };
    if (row.on?.startsWith("task:")) {
      const parent = await checkTask(row.on as TaskKey, "");
      if (parent.state === "not-allowed") return { title: null, state: "not-allowed" };
    } else if (row.on?.startsWith("file:")) {
      const parent = await openNote(row.on as FileKey);
      if (parent.is === "done" && parent.standing.state === "not-allowed") return { title: null, state: "not-allowed" };
    }
    const same = revision === row.revision || row.current.includes(revision) || row.current.includes(digest(revision));
    return { title: row.resolved ? "Resolved thread" : "Thread", state: same ? "same" : "changed" };
  }

  const results: SourceStanding[] = [];
  for (const { address, revision } of sources) {
    eye.signal.throwIfAborted();
    if (address.startsWith("file:")) results.push(await checkFile(address, revision));
    else if (address.startsWith("anchor:")) results.push(await checkAnchor(address as AnchorKey));
    else if (address.startsWith("memory:")) results.push(await checkMemory(address as MemoryKey, revision));
    else if (address.startsWith("task:")) results.push(await checkTask(address as TaskKey, revision));
    else if (address.startsWith("project:")) results.push(await checkProject(address as ProjectKey, revision));
    else if (address.startsWith("message:")) results.push(await checkMessage(address as MessageKey, revision));
    else if (address.startsWith("thread:") || address.startsWith("comment:")) {
      results.push(await checkDiscussion(address as Key<"thread" | "comment">, revision));
    } else results.push({ title: null, state: "gone" });
  }
  return results;
}
