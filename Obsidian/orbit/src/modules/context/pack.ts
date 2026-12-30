import { alphainoModule, chats, getChat, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { getPassage, passages, quoteOf, type AnchorKey, type PassageRow } from "../../contracts/anchor.ts";
import {
  contextLimits, contextRefusals, isWhole, readDiscussion, recordPrivacy,
  type Ask, type Beside, type ContextOmitted, type ContextPacket, type Discussion, type Handle, type InclusionReason, type OmissionReason, type PrivacyClassifier, type Reader, type Takes, type Visibility,
} from "../../contracts/context.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import { documentModule, getFile, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { livePrivacy, type Guard } from "../../contracts/guard.ts";
import { entries, getEntry, holdsOn, type MemoryKey } from "../../contracts/memory.ts";
import { asked } from "../../contracts/mention.ts";
import { getMessage, messageModule, messages, type MessageKey } from "../../contracts/message.ts";
import { getProject, projectModule, type ProjectKey } from "../../contracts/project.ts";
import { getDescription, getTask, parts, taskModule, tasks, type TaskKey, type TaskProfile } from "../../contracts/task.ts";
import { digest, Refusal, type Call, type Context, type Done, type Item, type Key, type Operation, type Options } from "../../kernel/index.ts";
import { askingIn } from "../../shared/agent/question.ts";
import { localDay } from "../../shared/day.ts";
import { read, type Place } from "../../shared/markdown/place.ts";
import { Packet } from "./budget.ts";
import { passageText, recordOf, revisionNow, taskHeader } from "./format.ts";
import { Note, titleOf, type Picked } from "./notes.ts";

const reason = (error: unknown): OmissionReason => {
  if (!(error instanceof Refusal)) throw error;
  switch (error.code) {
    case "missing": case "not-here": case "gone": return "gone";
    case "changed": case "stale": case "unsure": return "changed";
    case "busy": case "no-note": case "on-its-way": return "unavailable";
    case "too-long": return "too-long";
    case "off": case "private": case "not-allowed": case "forbidden": return "not-allowed";
    default: throw error;
  }
};
const related = (address: string, why: "parent" | "around"): Picked => ({ address, why, seen: null, words: null });
const picked = ({ on, why, seen, words }: Handle): Picked => ({
  address: on.to === "place" ? on.place : on.to === "file" ? on.file : on.to === "item" ? on.item : "tool:" + on.tool,
  why, seen, words,
});
const different = (seen: string | null, revision: string) => !!seen && seen !== revision && seen !== digest(revision);
const denied = () => new Refusal("not-allowed", "Not allowed");
interface Privacy {
  classifiers(): readonly Item<Record<never, never>, PrivacyClassifier>[];
  scope(path: string): Visibility;
  guard(): Promise<Guard | undefined>;
}

export function classifier(context: Context, classifiers: Privacy["classifiers"], holds?: <T>(now: () => T, was: T) => void) {
  return async function classify(key: Key, path?: string): Promise<boolean> {
    const teamNote = !!path && context.workspace.kind === "team";
    const rules = classifiers();
    if (path && holds) holds(classifiers, rules);
    if (teamNote && !rules.length) return true;
    for (const item of rules) {
      if (!item.code) {
        try { await item.load(); }
        catch { return true; }
      }
      const verdict = () => {
        try {
          const value = item.code?.classify(key, path) ?? "private";
          return typeof value === "string" ? value : value.catch(() => "private" as const);
        } catch {
          return "private" as const;
        }
      };
      const initial = verdict();
      if (path && holds) {
        if (typeof initial !== "string") return true;
        holds(verdict, initial);
      }
      const visibility = await initial;
      if (visibility === "private" || (teamNote && visibility === "unknown")) return true;
    }
    return false;
  };
}

export interface Moments {
  /** Says at once what a note is at this moment. */
  of(path: string): unknown;
  /** Lets the module anchor look at the note just as this reader gets it, with what isn't saved yet. */
  show(file: FileKey, path: string, as: Reader): Promise<void>;
}
type Checks = ((phase?: "publishing") => boolean)[];
const TURNS = 20;
const BUSY_LIMIT = 1_000;
const BUSY_PAUSE = 25;
const BUSY_MAX_PAUSE = 100;
const current = new WeakMap<ContextPacket, Checks>();
export const isCurrent = (packet: ContextPacket, phase?: "publishing"): boolean => current.get(packet)?.every(check => check(phase)) ?? false;

export async function pack(...given: Given): Promise<ContextPacket> {
  const busy = { spent: 0 };
  for (let turn = 0; turn < TURNS; turn++) {
    const checks: Checks = [], packet = await compose(checks, busy, ...given);
    current.set(packet, checks);
    if (isCurrent(packet)) return packet;
  }
  throw new Refusal("changed", contextRefusals.changed);
}

type Given = readonly [context: Context, as: Reader, ask: Ask, limit: number, privacy: Privacy, notesNow: () => Promise<Moments>, takes?: Takes | undefined, beside?: readonly Item<unknown, Beside>[]];
async function compose(checks: Checks, busy: { spent: number }, ...[context, as, ask, limit, { classifiers, scope, guard }, notesNow, takes = () => () => true, beside = []]: Given): Promise<ContextPacket> {
  if (!asked.check(ask).ok || !isWhole(ask) || !Number.isInteger(limit) || limit < contextLimits.minBudget || limit > contextLimits.maxBudget) {
    throw new Refusal("invalid", contextRefusals.invalid);
  }
  const packet = new Packet(ask, limit), isTaken = takes();
  const holds = <T>(now: () => T, was: T): void => { checks.push(() => now() === was); };
  const mayStays = <I, O, P>(operation: Operation<I, O, P>, input: I): void => {
    const may = () => as.may(operation, input).yes;
    holds(may, may());
  };
  const waitTag = `pack:${ask.request}:${Math.random().toString(36).slice(2)}:`;
  let waits = 0;
  const pause = (ms: number): Promise<void> => new Promise((resolve, reject) => {
    const stop = AbortSignal.any([as.signal, context.signal]);
    if (stop.aborted) return reject(stop.reason);
    const key = waitTag + String(++waits);
    const cancel = () => {
      stop.onabort = null;
      context.work.forget(key);
      reject(stop.reason);
    };
    stop.onabort = cancel;
    try {
      context.work.after(ms, key, () => {
        stop.onabort = null;
        resolve();
      }, context.own);
    } catch (error) {
      stop.onabort = null;
      reject(error);
    }
  });
  const retryBusy = async <T>(first: Promise<T>, again: () => PromiseLike<T>): Promise<T> => {
    let error: unknown;
    try {
      return await first;
    } catch (caught) {
      if (!(caught instanceof Refusal) || caught.code !== "busy") throw caught;
      error = caught;
    }
    const started = context.now();
    let delay = BUSY_PAUSE, waited = 0;
    try {
      for (;;) {
        as.signal.throwIfAborted();
        context.signal.throwIfAborted();
        const elapsed = Math.max(waited, context.now() - started);
        const left = BUSY_LIMIT - (busy.spent + elapsed);
        if (left <= 0) throw error;
        const step = Math.min(delay, left);
        await pause(step);
        as.signal.throwIfAborted();
        context.signal.throwIfAborted();
        waited += step;
        delay = Math.min(delay * 2, BUSY_MAX_PAUSE);
        try {
          return await again();
        } catch (caught) {
          if (!(caught instanceof Refusal) || caught.code !== "busy") throw caught;
          error = caught;
        }
      }
    } finally {
      busy.spent += Math.max(waited, context.now() - started);
    }
  };
  const call: Reader["call"] = <I, O, P>(operation: Operation<I, O, P>, input: I, options?: Options): Call<O, P> => {
    mayStays(operation, input);
    const first = as.call(operation, input, options);
    const done = retryBusy(first.then(), () => as.call(operation, input, options));
    return Object.assign(first, {
      then: <A = Done<O>, B = never>(
        yes?: ((done: Done<O>) => A | PromiseLike<A>) | null,
        no?: ((reason: unknown) => B | PromiseLike<B>) | null,
      ): Promise<A | B> => done.then(yes, no),
    });
  };
  /** Whether each of these is marked as private; one that can't be seen has no answer. */
  const marks = async (keys: readonly (FileKey | TaskKey | ProjectKey)[]): Promise<readonly (boolean | null)[]> => {
    const { out } = await call(recordPrivacy, { keys });
    keys.forEach((key, i) => holds(() => recordOf(as, key)?.$.private ?? null, out[i]!));
    return out;
  };
  const own = ask.asker === context.me && ask.to.person === context.me && as.by.person === context.me
    && (!as.by.agent || as.by.agent.id === ask.to.agent);
  const notes = new Map<FileKey, Note>(), done = new Set<string>();
  const focus = new Map<FileKey, Place>();
  const taskPrivacy = new Map<TaskKey, boolean>();
  const parents: Picked[] = [], around: Picked[] = [], discussions: TaskKey[] = [];

  const classify = classifier(context, classifiers, holds);

  async function privacy(key: FileKey | TaskKey | ProjectKey, path?: string): Promise<boolean> {
    if (key.startsWith("task:") && taskPrivacy.has(key as TaskKey)) return taskPrivacy.get(key as TaskKey)!;
    const [mark] = await marks([key]);
    if (mark == null) throw new Refusal("missing", "Not found");
    if (path && context.workspace.kind === "team") {
      let live = scope(path);
      if (live === "unknown") {
        await livePrivacy(await guard(), path, as.signal);
        live = scope(path);
      }
      holds(() => scope(path), live);
      if (live === "unknown" || mark !== (live === "private")) throw denied();
    }
    return mark || await classify(key, path);
  }

  async function open(file: FileKey): Promise<{ readonly path: string; readonly hidden: boolean }> {
    if (!context.isOn(documentModule)) throw denied();
    const { out } = await call(getFile, { file });
    if (out.is !== "here" || !out.key) throw new Refusal("missing", "Not found");
    const key = out.key, hidden = await privacy(key, out.path);
    holds(() => {
      const row = as.get(registeredFiles, key);
      return row?.gone ? undefined : row?.path;
    }, out.path);
    if (hidden && !own) throw denied();
    return { path: out.path, hidden };
  }

  const destination = ask.answer === "reply" ? undefined : read(picked(ask.about[0]).address as Place)?.file;
  async function stays(file: FileKey, path: string): Promise<Moments> {
    const moments = await notesNow(), before = moments.of(path);
    checks.push(phase => phase === "publishing" && file === destination || moments.of(path) === before);
    return moments;
  }

  async function note(pick: Picked, file: FileKey) {
    const cached = notes.get(file);
    if (cached) return cached.add(packet, pick);
    const { path, hidden } = await open(file);
    if (!/\.md$/i.test(path)) {
      const name = path.split("/").at(-1)!;
      const type = name.includes(".") ? name.split(".").at(-1)!.toLowerCase() : "no extension";
      packet.omit("note", pick.address, "unsupported", "not a note: " + (type.length <= 100 && type || "other"), pick.seen, hidden ? null : name);
      return;
    }
    if (packet.full) return packet.omit("note", pick.address, "too-long");
    await stays(file, path);
    const value = await Note.read(call, file, path, hidden);
    notes.set(file, value);
    value.add(packet, pick, focus.get(file));
  }

  /** What a thread stands on: each passage as it was chosen and as it stands today, with the rights and the privacy of its own note. */
  async function passagesOf({ anchors }: Discussion, why: InclusionReason) {
    const opened = new Map<FileKey, { readonly path: string; readonly hidden: boolean }>(), found = new Map<AnchorKey, { readonly row: PassageRow; readonly file: FileKey }>();
    for (const anchor of anchors) {
      const row = as.get(passages, anchor), file = row?.file;
      holds(() => as.get(passages, anchor)?.$.revision, row?.$.revision);
      try {
        if (!file) throw new Refusal("missing", "Not found");
        if (row.$.private && !own) throw denied();
        if (!opened.has(file)) {
          const at = await open(file), moments = await stays(file, at.path);
          mayStays(getBlocks, { file });
          await retryBusy(moments.show(file, at.path, as), () => moments.show(file, at.path, as));
          opened.set(file, at);
        }
        found.set(anchor, { row, file });
      } catch (error) {
        packet.omit("passage", anchor, reason(error));
      }
    }
    if (!found.size) return;
    try {
      const { out } = await call(getPassage, { anchors: [...found.keys()] });
      for (const { anchor, was, now } of out.passages) {
        const { row, file } = found.get(anchor)!, { path, hidden } = opened.get(file)!, words = row.chosen ?? row.read ?? was;
        if (!words || !quoteOf(words)) continue;
        if (now.is === "here" && now.target && !focus.has(file)) focus.set(file, now.target.at as Place);
        const text = passageText(words, now, anchors.indexOf(anchor) + 1, anchors.length);
        packet.add({
          address: anchor, why, seen: null, kind: "passage", title: titleOf(path), private: hidden || row.$.private,
          revision: digest(text), changed: now.is !== "here" || now.words === "changed",
        }, [text]);
      }
    } catch (error) {
      for (const anchor of found.keys()) packet.omit("passage", anchor, reason(error));
    }
  }

  async function project(pick: Picked, project: ProjectKey) {
    if (!context.isOn(projectModule)) throw denied();
    const { out } = await call(getProject, { project });
    holds(() => recordOf(as, project)?.$.revision as string | undefined, out.revision);
    const hidden = await privacy(project);
    if (hidden && !own) throw denied();
    const team = context.workspace.kind === "team";
    const text = [`Project: ${out.name}`, out.archived && "Archived",
      out.formerNames.length && "Former names: " + out.formerNames.join(", "),
      team && out.lead && "Lead: " + out.lead, team && out.members.length && "Members: " + out.members.join(", ")].filter(Boolean).join("\n");
    packet.add({
      address: project, why: pick.why, seen: pick.seen, title: out.name, kind: "project", private: hidden,
      revision: digest(out.revision), changed: different(pick.seen, out.revision),
    }, [text]);
    if (out.note) around.push(related(out.note, "around"));
    for (const file of out.files) around.push(related(file, "around"));
  }

  async function message({ address, seen, why }: Picked, key: MessageKey) {
    if (!context.isOn(messageModule)) throw denied();
    const row = as.get(messages, key);
    holds(() => as.get(messages, key)?.$.revision, row?.$.revision);
    const { out } = await call(getMessage, { message: key });
    if (!row || row.$.open.length || row.$.made.old || row.asWritten || out.message.automatic || !out.message.from || out.message.from.agent) throw denied();
    const hidden = row.$.private || await classify(key);
    if (hidden && !own) throw denied();
    packet.add({
      address, why, seen, kind: "message", title: out.message.title, private: hidden,
      revision: digest(row.$.revision), changed: different(seen, row.$.revision),
    }, [out.text]);
  }

  async function thread(pick: Picked, row: Discussion) {
    const { address, seen, why } = pick;
    if (row.key !== address && done.has(row.key)) return;
    done.add(row.key);
    holds(() => revisionNow(as, row), row.revision);
    let hidden = row.private || await classify(row.key);
    for (const line of row.lines) hidden ||= line.private || await classify(line.key);
    if (row.on?.startsWith("task:")) hidden ||= await privacy(row.on as TaskKey);
    if (row.on?.startsWith("file:")) hidden = (await open(row.on as FileKey)).hidden || hidden;
    if (hidden && !own) throw denied();
    if (!row.lines.length) throw new Refusal("missing", "Not found");
    const lines = row.lines.filter(isTaken);
    const focusIndex = lines.findIndex(line => line.key === address);
    const picked = new Set<number>();
    const order: number[] = [];
    const pushIndex = (index: number) => {
      if (index < 0 || index >= lines.length || picked.has(index)) return;
      picked.add(index);
      order.push(index);
    };
    pushIndex(focusIndex);
    pushIndex(0);
    for (let i = lines.length - 1; i >= 1; i--) pushIndex(i);
    const batches = order.map(index => ({
      group: 0,
      parts: [{ order: index, text: (index === focusIndex ? "[focus] " : "") + lines[index]!.text }],
    }));
    const at = packet.end;
    await passagesOf(row, why);
    packet.addGroups(
      [{
        citation: {
          address: row.key, why, seen, kind: "thread", title: row.resolved ? "Resolved thread" : "Thread",
          private: hidden, revision: row.revision, changed: !!seen && seen !== row.revision && !row.current.includes(digest(seen)),
        },
      }],
      batches,
      { kind: "thread", address: row.key, seen },
      missing => `${missing} ${missing === 1 ? "reply" : "replies"} missing`,
      batches.length,
      at,
    );
    if (row.on && why !== "around") parents.push(related(row.on, "parent"));
  }

  async function links(profile: TaskProfile) {
    const rows: { key: Key; title?: string; text: string }[] = [];
    for (const part of ["related", "subtasks", "dependents"] as const) {
      for (const { key, title } of profile[part].rows) rows.push({ key: key as Key, title, text: `${part}: ${title} (${key})` });
    }
    for (const r of profile.waiting.rows) {
      if (r.on === "prerequisite") rows.push({ key: r.key, title: r.title, text: `Prerequisite: ${r.title} (${r.key})` });
      else if (r.on === "start") rows.push({ key: r.through ?? profile.task, text: "Starts: " + r.day });
      else if (r.on === "circle") for (const key of r.tasks) rows.push({ key, text: "Cycle: " + key });
    }
    const keys = [...new Set(rows.flatMap(r => r.key.startsWith("task:") ? [r.key as TaskKey] : []))];
    const flags = keys.length ? await marks(keys) : [];
    for (const { key, title } of rows) if (title !== undefined && key.startsWith("task:")) holds(() => as.get(tasks, key as TaskKey)?.title, title);
    const text: string[] = [];
    for (const { key, text: line } of rows) {
      const index = keys.indexOf(key as TaskKey);
      if (index >= 0 && flags[index] !== false || await classify(key)) {
        if (index >= 0) around.push(related(key, "around"));
        else packet.omit("task", profile.task, "not-allowed");
      } else text.push(line);
    }
    return text;
  }

  async function task(pick: Picked, task: TaskKey) {
    if (!context.isOn(taskModule)) throw denied();
    const { out } = await call(getTask, { task });
    holds(() => recordOf(as, task)?.$.revision as string | undefined, out.revision);
    const fields = out.fields;
    if (!fields) throw new Refusal("missing", "Not found");
    const hidden = fields.private || await classify(task);
    taskPrivacy.set(task, hidden);
    if (hidden && !own) throw denied();
    let description = fields.description ?? "";
    if (fields.description === null && fields.descriptionPreview) {
      try {
        const full = (await call(getDescription, { task })).out;
        if (full.revision !== out.revision) throw new Refusal("changed", "Description changed");
        description = full.text;
      } catch (error) {
        packet.omit("task", task, reason(error), "description");
        description = "";
      }
    }
    const primary = pick.why === "here" || pick.why === "chosen";
    const units = [taskHeader(out)];
    if (description) units.push("Description:\n" + description);
    if (primary) {
      units.push(...await links(out));
      const parent = out.parents.at(-1);
      if (parent) parents.push(related(parent.key, "parent"));
      if (out.project) parents.push(related(out.project.key, "parent"));
      discussions.push(task);
      for (const { key } of out.threads.rows) around.push(related(key, "around"));
      for (const { key } of out.files.rows) around.push(related(key, "around"));
      for (const part of parts) if (out[part].more) packet.omit("task", task, "too-long", "more " + part);
      if (out.partial) packet.omit("task", task, "unavailable", "incomplete task profile");
    }
    packet.add({
      address: task, why: pick.why, seen: pick.seen, kind: "task", title: fields.title, private: hidden,
      revision: digest(out.revision), changed: different(pick.seen, out.revision),
    }, units, "\n\n", "task description or relations");
  }

  const memories = new Map<MemoryKey, string | null>();
  async function chosenMemories() {
    const first = ask.about[0], { on } = first;
    const turn = own && !ask.wish.at && ask.answer === "reply" && first.why === "here"
      && on.to === "item" && on.item.startsWith("turn:") && context.isOn(alphainoModule)
      ? as.get(turns, on.item as TurnKey) : undefined;
    const chat = turn?.chat;
    const omitAll = (why: OmissionReason) => {
      for (const entry of memories.keys()) packet.omit("memory", why === "not-allowed" ? "" : entry, why);
    };
    if (!turn?.$.private || turn.after || !chat || turn.wordsDigest !== digest(ask.words)) return omitAll("not-allowed");
    const privateChat = () => as.may(getChat, { chat }).yes && !!as.get(chats, chat)?.$.private
      && as.get(turns, turn.turn)?.$.revision === turn.$.revision;
    if (!privateChat()) return omitAll("not-allowed");
    checks.push(privateChat);
    const provider = beside.find(item => item.module === "memory");
    if (!provider) return omitAll("unavailable");
    const selected = [...(as.get(chats, chat)?.about ?? []), ...turn.about];
    const saved = new Map(selected.flatMap(h => h.why === "chosen" && h.on.to === "item" ? [[h.on.item, h.seen] as const] : []));
    for (const [entry, seen] of memories) {
      const allowed = () => as.may(getEntry, { entry }).yes;
      if (saved.get(entry) === seen && getEntry.input.check({ entry }).ok && allowed()) {
        checks.push(allowed);
        continue;
      }
      packet.omit("memory", "", "not-allowed");
      memories.delete(entry);
    }
    if (!memories.size) return;
    if (packet.full) return omitAll("too-long");
    try {
      const extra = await (provider.code ?? await provider.load()).find(as, ask, [], [...memories.keys()]);
      checks.push(extra.current);
      if (extra.blocked) return omitAll("not-allowed");
      const found = new Map(extra.sources.map(one => [one.address, one]));
      for (const [entry, seen] of memories) {
        const row = as.get(entries, entry), source = found.get(entry);
        if (!row) packet.omit("memory", entry, "gone");
        else if (row.$.open.length || !holdsOn(row, localDay(context.now())) || different(seen, row.$.revision) || source?.changed) packet.omit("memory", entry, "changed", undefined, seen);
        else if (!source) packet.omit("memory", entry, "too-long");
        else {
          const { text, ...citation } = source;
          packet.add({ ...citation, why: "chosen", seen }, [text]);
        }
      }
    } catch (error) {
      omitAll(reason(error));
    }
  }

  async function include(pick: Picked) {
    const { address, seen } = pick;
    if (done.has(address)) return;
    done.add(address);
    let kind: ContextOmitted["kind"] = "unknown";
    try {
      as.signal.throwIfAborted();
      if (address.startsWith("file:")) {
        const written = read(address as Place);
        kind = written?.first ? "passage" : "note";
        if (!written) throw new Refusal("missing", "Not found");
        await note(pick, written.file as FileKey);
      } else if (address.startsWith("task:")) {
        kind = "task";
        await task(pick, address as TaskKey);
      } else if (address.startsWith("project:")) {
        kind = "project";
        await project(pick, address as ProjectKey);
      } else if (address.startsWith("message:") && address === askingIn(ask)) {
        kind = "message";
        await message(pick, address as MessageKey);
      } else if (address.startsWith("comment:") || address.startsWith("thread:")) {
        kind = "thread";
        const { out } = await call(readDiscussion, { on: address as Key<"thread" | "comment"> });
        if (!out[0]) throw new Refusal("missing", "Not found");
        await thread(pick, out[0]);
      } else packet.omit("unknown", address, "unsupported");
    } catch (error) {
      packet.omit(kind, address, reason(error), undefined, seen);
    }
  }

  for (const why of ["here", "chosen"]) for (const h of ask.about) {
    if (h.why !== why) continue;
    if (h.on.to === "item" && h.on.item.startsWith("memory:") && why === "chosen") {
      memories.set(h.on.item as MemoryKey, h.seen);
    } else await include(picked(h));
  }
  const explicit = memories.size > 0;
  if (explicit) await chosenMemories();
  for (const note of notes.values()) note.headings(packet);
  for (const parent of parents) await include(parent);
  if (!explicit && own && !packet.full && beside.length) {
    const near = [...new Set([...packet.addresses, ...ask.names.flatMap(({ target }) => "person" in target ? ["person:" + target.person] : [])])];
    for (const one of beside) {
      const extra = await (one.code ?? await one.load()).find(as, ask, near);
      checks.push(extra.current);
      for (const { text, ...source } of extra.sources) packet.add(source, [text]);
      if (extra.left) packet.omit("memory", "", "too-long", "more memories: " + extra.left);
    }
  }
  for (const note of notes.values()) note.around(packet);
  for (const on of discussions) {
    try {
      const { out } = await call(readDiscussion, { on });
      for (const row of out) {
        if (done.has(row.key)) continue;
        try {
          await thread(related(row.key, "around"), row);
        } catch (error) {
          packet.omit("thread", row.key, reason(error));
        }
      }
    } catch (error) {
      packet.omit("thread", on, reason(error));
    }
  }
  for (const pick of around) await include(pick);
  as.signal.throwIfAborted();
  return packet.finish();
}
