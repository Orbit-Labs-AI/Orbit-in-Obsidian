import { passages, type AnchorKey, type Anchors } from "../../contracts/anchor.ts";
import { commentModule, comments, threads, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import type { SourceCheck, SourceStanding } from "../../contracts/context.ts";
import { getBlocks, type NoteMoments } from "../../contracts/docmodel.ts";
import { documentModule, getFile, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { getProject, projectModule, projects, type ProjectKey } from "../../contracts/project.ts";
import { getTask, taskModule, tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, files, Refusal, type Context, type Eye, type Key, type Speaker } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, read, type Place } from "../../shared/markdown/place.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { hash } from "../../shared/markdown/units.ts";
import { discussions } from "./format.ts";
import { titleOf } from "./notes.ts";

export interface StandingDeps {
  readonly context: Context;
  readonly caller: Speaker;
  classify(key: Key, path?: string): Promise<boolean>;
  register(): Promise<FileRegister | undefined>;
  moments(): Promise<NoteMoments | undefined>;
  anchors(): Promise<Anchors | undefined>;
}

type OpenedNote =
  | { readonly is: "ok"; readonly path: string; readonly title: string; readonly version: string; readonly text: string }
  | { readonly is: "done"; readonly standing: SourceStanding };

const asSpeaker = (eye: Eye): Speaker | null => "may" in eye && typeof (eye as Partial<Speaker>).may === "function" ? eye as Eye & Speaker : null;
const baseVersion = (version: string): string => version.split("~")[0]!;

export async function checkStanding(
  deps: StandingDeps,
  eye: Eye,
  sources: readonly SourceCheck[],
): Promise<SourceStanding[]> {
  const { context, caller, classify } = deps;
  const speaker = asSpeaker(eye);
  const own = eye.by.person === context.me;
  const noteCache = new Map<FileKey, Promise<OpenedNote>>();
  const signal = AbortSignal.any([context.signal, eye.signal]);
  const readCaller: Speaker = { ...caller, signal };

  const missingOrDenied = (existsInContext: boolean, deletedInEye: boolean): SourceStanding =>
    deletedInEye ? { title: null, state: "gone" } : existsInContext ? { title: null, state: "not-allowed" } : { title: null, state: "gone" };

  async function openNote(file: FileKey): Promise<OpenedNote> {
    const cached = noteCache.get(file);
    if (cached) return cached;
    const work = (async (): Promise<OpenedNote> => {
      if (!context.isOn(documentModule)) return { is: "done", standing: { title: null, state: "not-allowed" } };
      if (speaker && (!speaker.may(getFile, { file }).yes || !speaker.may(getBlocks, { file }).yes)) {
        return { is: "done", standing: { title: null, state: "not-allowed" } };
      }
      const row = eye.get(registeredFiles, file);
      if (!row) {
        return {
          is: "done",
          standing: missingOrDenied(context.get(registeredFiles, file) !== undefined, eye.fate(registeredFiles, file) === "deleted"),
        };
      }
      const reg = await deps.register();
      const about = reg?.about(file, eye);
      const path = (about && about.is !== "unknown" && about.path) || row.path;
      const hidden = row.$.private
        || (about && about.is !== "unknown" && Boolean(about.private))
        || await classify(file, path)
        || (path !== row.path && await classify(file, row.path));
      if (hidden && !own) return { is: "done", standing: { title: null, state: "not-allowed" } };
      const title = titleOf(path);
      if (about?.is === "deleted" || (!about && row.gone)) return { is: "done", standing: { title, state: "gone" } };
      if (about?.is === "on-its-way") return { is: "done", standing: { title, state: "not-here" } };
      if (about?.is === "unknown") return { is: "done", standing: { title, state: "gone" } };

      const moment = await deps.moments();
      if (moment) {
        try {
          const note = await moment.read({ file }, readCaller);
          if (!own && note.path !== path && await classify(file, note.path)) {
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

      if (context.has(files)) {
        const vault = context.use(files);
        if (!vault.get(path)) return { is: "done", standing: { title, state: "gone" } };
        const text = new FileText(await vault.read(path)).text;
        return { is: "ok", path, title, version: hash(text, 10), text };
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
    if (!row) return missingOrDenied(context.get(passages, address) !== undefined, eye.fate(passages, address) === "deleted");
    const hidden = row.$.private || await classify(address);
    if (hidden && !own) return { title: null, state: "not-allowed" };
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

  async function checkTask(task: TaskKey, revision: string): Promise<SourceStanding> {
    if (!context.isOn(taskModule)) return { title: null, state: "not-allowed" };
    if (speaker && !speaker.may(getTask, { task }).yes) return { title: null, state: "not-allowed" };
    const row = eye.get(tasks, task);
    if (!row) return missingOrDenied(context.get(tasks, task) !== undefined, eye.fate(tasks, task) === "deleted");
    const hidden = row.$.private || await classify(task);
    if (hidden && !own) return { title: null, state: "not-allowed" };
    const same = revision === row.$.revision || revision === digest(row.$.revision);
    return { title: row.title, state: same ? "same" : "changed" };
  }

  async function checkProject(project: ProjectKey, revision: string): Promise<SourceStanding> {
    if (!context.isOn(projectModule)) return { title: null, state: "not-allowed" };
    if (speaker && !speaker.may(getProject, { project }).yes) return { title: null, state: "not-allowed" };
    const row = eye.get(projects, project);
    if (!row) return missingOrDenied(context.get(projects, project) !== undefined, eye.fate(projects, project) === "deleted");
    const hidden = row.$.private || await classify(project);
    if (hidden && !own) return { title: null, state: "not-allowed" };
    const same = revision === row.$.revision || revision === digest(row.$.revision);
    return { title: row.name, state: same ? "same" : "changed" };
  }

  async function checkDiscussion(address: Key<"thread" | "comment">, revision: string): Promise<SourceStanding> {
    if (!context.isOn(commentModule)) return { title: null, state: "not-allowed" };
    const [row] = discussions(context, eye, address);
    if (!row) {
      if (address.startsWith("thread:")) {
        return missingOrDenied(context.get(threads, address as ThreadKey) !== undefined, eye.fate(threads, address as ThreadKey) === "deleted");
      }
      return missingOrDenied(context.get(comments, address as CommentKey) !== undefined, eye.fate(comments, address as CommentKey) === "deleted");
    }
    let hidden = row.private || await classify(row.key);
    for (const line of row.lines) hidden ||= line.private || await classify(line.key);
    if (row.on?.startsWith("task:")) {
      const parent = await checkTask(row.on as TaskKey, "");
      if (parent.state === "not-allowed") return { title: null, state: "not-allowed" };
    } else if (row.on?.startsWith("file:")) {
      const parent = await openNote(row.on as FileKey);
      if (parent.is === "done" && parent.standing.state === "not-allowed") return { title: null, state: "not-allowed" };
    }
    if (hidden && !own) return { title: null, state: "not-allowed" };
    const same = revision === row.revision || row.current.includes(revision) || row.current.includes(digest(revision));
    return { title: row.resolved ? "Resolved thread" : "Thread", state: same ? "same" : "changed" };
  }

  const results: SourceStanding[] = [];
  for (const { address, revision } of sources) {
    eye.signal.throwIfAborted();
    if (address.startsWith("file:")) results.push(await checkFile(address, revision));
    else if (address.startsWith("anchor:")) results.push(await checkAnchor(address as AnchorKey));
    else if (address.startsWith("task:")) results.push(await checkTask(address as TaskKey, revision));
    else if (address.startsWith("project:")) results.push(await checkProject(address as ProjectKey, revision));
    else if (address.startsWith("thread:") || address.startsWith("comment:")) {
      results.push(await checkDiscussion(address as Key<"thread" | "comment">, revision));
    } else results.push({ title: null, state: "gone" });
  }
  return results;
}
