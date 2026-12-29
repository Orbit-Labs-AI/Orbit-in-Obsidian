import type { Comment, CommentKey, Thread } from "../../contracts/comment.ts";
import type { Project } from "../../contracts/project.ts";
import type { TaskProfile } from "../../contracts/task.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";

export interface FormattedTask {
  readonly header: string;
  readonly full: string;
  readonly descriptionLength: number;
}

export interface FormattedThread {
  readonly text: string;
  readonly included: number;
  readonly omittedCount: number;
  readonly omittedChars: number;
}

export interface VisibleTaskSummary {
  readonly profile: TaskProfile;
  readonly description: string;
  readonly visibleParents: readonly { readonly key: string; readonly title: string }[];
  readonly visibleProject: { readonly key: string; readonly name: string; readonly note: string | null } | null;
  readonly visibleWaiting: readonly string[];
  readonly visibleDependents: readonly string[];
  readonly visibleRelated: readonly string[];
  readonly visibleSubtasks: readonly string[];
  readonly visibleFiles: readonly string[];
}

export function formatTaskSummary(input: VisibleTaskSummary): FormattedTask {
  const { profile, description } = input;
  const fields = profile.fields;
  const lines: string[] = [];
  if (fields) {
    lines.push(`Task: ${fields.title} (${profile.task})`);
    const meta: string[] = [`status=${fields.status}`, `priority=${fields.priority}`];
    if (fields.archived) meta.push("archived=true");
    if (fields.private) meta.push("private=true");
    if (profile.facts?.ready) meta.push("ready=true");
    if (profile.facts?.overdue) meta.push("overdue=true");
    if (profile.facts?.acceptance) meta.push(`acceptance=${profile.facts.acceptance}`);
    lines.push(`State: ${meta.join(", ")}`);

    const dates: string[] = [];
    if (fields.start) dates.push(`start=${fields.start}`);
    if (fields.due) dates.push(`due=${fields.due}`);
    if (fields.estimate !== null) dates.push(`estimate=${fields.estimate}d`);
    if (dates.length > 0) lines.push(`Dates: ${dates.join(", ")}`);

    if (profile.tags.rows.length > 0) lines.push(`Tags: ${profile.tags.rows.join(", ")}`);
    if (profile.assignees.rows.length > 0) {
      const names = profile.assignees.rows.map(a => (a.to === "agent" ? `${a.person}/${a.agent}` : a.person));
      lines.push(`Assignees: ${names.join(", ")}`);
    }
    if (profile.people) {
      const ppl: string[] = [`acceptor=${profile.people.acceptor}`, `editing=${profile.people.editing}`];
      if (profile.people.askedBy) ppl.push(`askedBy=${profile.people.askedBy}`);
      lines.push(`People: ${ppl.join(", ")}`);
    }
  } else {
    lines.push(`Task: ${profile.task}`);
  }

  if (input.visibleParents.length > 0) {
    lines.push(`Parents: ${input.visibleParents.map(p => `${p.title} (${p.key})`).join(" > ")}`);
  }
  if (input.visibleProject) {
    const notePart = input.visibleProject.note ? ` [note: ${input.visibleProject.note}]` : "";
    lines.push(`Project: ${input.visibleProject.name} (${input.visibleProject.key})${notePart}`);
  }
  if (input.visibleWaiting.length > 0) lines.push(`Prerequisites: ${input.visibleWaiting.join("; ")}`);
  if (input.visibleRelated.length > 0) lines.push(`Related: ${input.visibleRelated.join("; ")}`);
  if (input.visibleSubtasks.length > 0) lines.push(`Subtasks: ${input.visibleSubtasks.join("; ")}`);
  if (input.visibleDependents.length > 0) lines.push(`Dependents: ${input.visibleDependents.join("; ")}`);
  if (input.visibleFiles.length > 0) lines.push(`Files: ${input.visibleFiles.join(", ")}`);

  const header = lines.join("\n");
  const trimmedDesc = description.trim();
  const full = trimmedDesc ? `${header}\n\nDescription:\n${trimmedDesc}` : header;
  return { header, full, descriptionLength: trimmedDesc.length };
}

export function formatProjectSummary(
  project: Pick<Project, "key" | "name" | "formerNames" | "note" | "files" | "lead" | "members" | "archived">,
  visibleNote: string | null,
  visibleFiles: readonly string[],
  isTeam: boolean,
): string {
  const lines: string[] = [`Project: ${project.name} (${project.key})`];
  if (project.archived) lines.push("State: archived");
  if (project.formerNames.length > 0) lines.push(`Former names: ${project.formerNames.join(", ")}`);
  if (visibleNote) lines.push(`Overview note: ${visibleNote}`);
  if (visibleFiles.length > 0) lines.push(`Files: ${visibleFiles.join(", ")}`);
  if (isTeam) {
    if (project.lead) lines.push(`Lead: ${project.lead}`);
    if (project.members.length > 0) lines.push(`Members: ${project.members.join(", ")}`);
  }
  return lines.join("\n");
}

export function authorLabel(comment: Pick<Comment, "$">): string {
  const by = authorOf(comment.$.made);
  if (!by) return "unknown author";
  return by.agent ? `${by.person}/${by.agent.id}` : by.person;
}

function formatOneComment(comment: Comment, focal: CommentKey | null): string {
  const mark = focal && comment.comment === focal ? " [focus]" : "";
  const reply = comment.after ? ` reply-to:${comment.after}` : "";
  return `[${comment.comment}${mark}] ${authorLabel(comment)} (${writtenAt(comment.$.made) ?? "unknown time"}${reply}):\n${comment.said.text}`;
}

export function sortComments(rows: readonly Comment[]): Comment[] {
  return [...rows].sort((a, b) => {
    const [first, second] = [writtenAt(a.$.made) ?? "", writtenAt(b.$.made) ?? ""];
    if (first !== second) return first < second ? -1 : 1;
    if (a.$.made.n !== b.$.made.n) return a.$.made.n - b.$.made.n;
    if (a.$.made.act !== b.$.made.act) return a.$.made.act < b.$.made.act ? -1 : 1;
    return a.comment < b.comment ? -1 : a.comment > b.comment ? 1 : 0;
  });
}

export function formatThreadBounded(
  thread: Thread,
  orderedComments: readonly Comment[],
  budget: number,
  focal: CommentKey | null,
  targetLabel: string | null,
): FormattedThread {
  const state = thread.resolved ? "resolved" : "open";
  const onPart = targetLabel ? `${targetLabel} (${thread.on})` : thread.on;
  const header = `Thread ${thread.thread} [${state}] on ${onPart}`;
  if (header.length > budget) {
    const totalChars = header.length + orderedComments.reduce((sum, c) => sum + formatOneComment(c, focal).length + 2, 0);
    return { text: "", included: 0, omittedCount: orderedComments.length, omittedChars: totalChars };
  }
  if (orderedComments.length === 0) {
    return { text: header, included: 0, omittedCount: 0, omittedChars: 0 };
  }

  const rendered = orderedComments.map(c => formatOneComment(c, focal));
  const full = [header, ...rendered].join("\n\n");
  if (full.length <= budget) {
    return { text: full, included: orderedComments.length, omittedCount: 0, omittedChars: 0 };
  }

  const chosen = new Set<number>();
  let used = header.length;
  const tryAdd = (index: number): boolean => {
    if (index < 0 || index >= rendered.length || chosen.has(index)) return false;
    const needed = 2 + rendered[index]!.length;
    if (used + needed > budget) return false;
    chosen.add(index);
    used += needed;
    return true;
  };

  if (focal) {
    const focalIdx = orderedComments.findIndex(c => c.comment === focal);
    if (focalIdx >= 0) tryAdd(focalIdx);
  }
  tryAdd(0);
  for (let i = rendered.length - 1; i >= 1; i--) {
    tryAdd(i);
  }

  if (chosen.size === 0) {
    const omittedChars = rendered.reduce((sum, text) => sum + text.length, 0);
    return { text: "", included: 0, omittedCount: orderedComments.length, omittedChars };
  }

  const indices = [...chosen].sort((a, b) => a - b);
  const parts = [header, ...indices.map(i => rendered[i]!)];
  let omittedChars = 0;
  for (let i = 0; i < rendered.length; i++) {
    if (!chosen.has(i)) omittedChars += rendered[i]!.length;
  }
  return {
    text: parts.join("\n\n"),
    included: chosen.size,
    omittedCount: orderedComments.length - chosen.size,
    omittedChars,
  };
}
