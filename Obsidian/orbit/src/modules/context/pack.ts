import {
  contextLimits, contextRefusals, isWhole, readDiscussion, recordPrivacy,
  type Ask, type ContextOmitted, type ContextPacket, type Discussion, type Handle, type OmissionReason, type Takes,
} from "../../contracts/context.ts";
import { documentModule, getFile, type FileKey } from "../../contracts/document.ts";
import { asked } from "../../contracts/mention.ts";
import { getProject, projectModule, type ProjectKey } from "../../contracts/project.ts";
import { getDescription, getTask, parts, taskModule, tasks, type TaskKey, type TaskProfile } from "../../contracts/task.ts";
import { digest, Refusal, type Context, type Key, type Speaker } from "../../kernel/index.ts";
import { read, type Place } from "../../shared/markdown/place.ts";
import { Packet } from "./budget.ts";
import { recordOf, revisionNow, taskHeader } from "./format.ts";
import { Note, type Picked } from "./notes.ts";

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
type Classify = (key: Key, path?: string) => Promise<boolean>;

export interface Moments { of(path: string): unknown }
/** What can be asked at once about what was read: what a note is at this moment, and how often rights have changed. */
export interface Sights { notes(): Promise<Moments>; rights(): number }
type Checks = (() => boolean)[];
const TURNS = 20;
const current = new WeakMap<ContextPacket, Checks>();
export const isCurrent = (packet: ContextPacket): boolean => current.get(packet)?.every(check => check()) ?? false;

export async function pack(...given: Given): Promise<ContextPacket> {
  for (let turn = 0; turn < TURNS; turn++) {
    const checks: Checks = [], packet = await compose(checks, ...given);
    current.set(packet, checks);
    if (isCurrent(packet)) return packet;
  }
  throw new Refusal("changed", contextRefusals.changed);
}

type Given = readonly [context: Context, as: Speaker, ask: Ask, limit: number, classify: Classify, sights: Sights, takes?: Takes];
async function compose(checks: Checks, ...[context, as, ask, limit, classify, sights, takes = () => () => true]: Given): Promise<ContextPacket> {
  if (!asked.check(ask).ok || !isWhole(ask) || !Number.isInteger(limit) || limit < contextLimits.minBudget || limit > contextLimits.maxBudget) {
    throw new Refusal("invalid", contextRefusals.invalid);
  }
  const packet = new Packet(ask, limit), isTaken = takes();
  const holds = <T>(now: () => T, was: T): void => { checks.push(() => now() === was); };
  const call: Speaker["call"] = (operation, input, options) => {
    const may = () => as.may(operation, input).yes;
    holds(may, may());
    return as.call(operation, input, options);
  };
  holds(sights.rights, sights.rights());
  const own = ask.asker === context.me && ask.to.person === context.me && as.by.person === context.me
    && (!as.by.agent || as.by.agent.id === ask.to.agent);
  const notes = new Map<FileKey, Note>(), done = new Set<string>();
  const taskPrivacy = new Map<TaskKey, boolean>();
  const parents: Picked[] = [], around: Picked[] = [], discussions: TaskKey[] = [];

  async function privacy(key: FileKey | TaskKey | ProjectKey, path?: string): Promise<boolean> {
    if (key.startsWith("task:") && taskPrivacy.has(key as TaskKey)) return taskPrivacy.get(key as TaskKey)!;
    const { out } = await call(recordPrivacy, { keys: [key] });
    holds(() => recordOf(context, key)?.$.private ?? null, out[0]);
    if (out[0] == null) throw new Refusal("missing", "Not found");
    return out[0] || await classify(key, path);
  }

  async function note(pick: Picked, file: FileKey) {
    const cached = notes.get(file);
    if (cached) return cached.add(packet, pick);
    if (!context.isOn(documentModule)) throw denied();
    const registered = () => recordOf(context, file)?.$.revision;
    holds(registered, registered());
    const { out } = await call(getFile, { file });
    if (out.is !== "here") throw new Refusal("missing", "Not found");
    const privateNote = await privacy(out.key, out.path);
    if (privateNote && !own) throw denied();
    if (!/\.md$/i.test(out.path)) {
      const name = out.path.split("/").at(-1)!;
      const type = name.includes(".") ? name.split(".").at(-1)!.toLowerCase() : "no extension";
      packet.omit("note", pick.address, "unsupported", "not a note: " + (type.length <= 100 && type || "other"), pick.seen, privateNote ? null : name);
      return;
    }
    if (packet.full) return packet.omit("note", pick.address, "too-long");
    const moments = await sights.notes();
    holds(() => moments.of(out.path), moments.of(out.path));
    const value = await Note.read(call, file, out.path, privateNote);
    notes.set(file, value);
    value.add(packet, pick);
  }

  async function project(pick: Picked, project: ProjectKey) {
    if (!context.isOn(projectModule)) throw denied();
    const { out } = await call(getProject, { project });
    holds(() => recordOf(context, project)?.$.revision as string | undefined, out.revision);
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

  async function thread(pick: Picked, row: Discussion) {
    const { address, seen, why } = pick;
    if (row.key !== address && done.has(row.key)) return;
    done.add(row.key);
    holds(() => revisionNow(context, row), row.revision);
    let hidden = row.private || await classify(row.key);
    for (const line of row.lines) hidden ||= line.private || await classify(line.key);
    if (row.on?.startsWith("task:")) hidden ||= await privacy(row.on as TaskKey);
    if (row.on?.startsWith("file:")) {
      const { out } = await call(getFile, { file: row.on as FileKey });
      if (out.is !== "here") throw new Refusal("missing", "Not found");
      hidden ||= await privacy(out.key, out.path);
    }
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
    );
    if (row.anchored) packet.omit("passage", row.key, "unavailable", "anchor lookup unavailable");
    else if (row.on && why !== "around") parents.push(related(row.on, "parent"));
  }

  async function links(profile: TaskProfile) {
    const rows: { key: Key; text: string }[] = [];
    for (const part of ["related", "subtasks", "dependents"] as const) {
      for (const r of profile[part].rows) rows.push({ key: r.key as Key, text: `${part}: ${r.title} (${r.key})` });
    }
    for (const r of profile.waiting.rows) {
      if (r.on === "prerequisite") rows.push({ key: r.key, text: `Prerequisite: ${r.title} (${r.key})` });
      else if (r.on === "start") rows.push({ key: r.through ?? profile.task, text: "Starts: " + r.day });
      else if (r.on === "circle") for (const key of r.tasks) rows.push({ key, text: "Cycle: " + key });
    }
    const keys = [...new Set(rows.flatMap(r => r.key.startsWith("task:") ? [r.key as TaskKey] : []))];
    const flags = keys.length ? (await call(recordPrivacy, { keys })).out : [];
    for (const [i, key] of keys.entries()) holds(() => recordOf(context, key)?.$.private ?? null, flags[i] ?? null);
    for (const part of ["related", "subtasks", "dependents"] as const) for (const { key, title } of profile[part].rows) if (key.startsWith("task:")) holds(() => context.get(tasks, key as TaskKey)?.title, title);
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
    holds(() => recordOf(context, task)?.$.revision as string | undefined, out.revision);
    const fields = out.fields;
    if (!fields) throw new Refusal("missing", "Not found");
    const hidden = fields.private || await classify(task);
    taskPrivacy.set(task, hidden);
    if (hidden && !own) throw denied();
    let description = fields.description.text;
    if (fields.description.more) {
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

  for (const why of ["here", "chosen"]) for (const h of ask.about) if (h.why === why) await include(picked(h));
  for (const note of notes.values()) note.headings(packet);
  for (const parent of parents) await include(parent);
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
