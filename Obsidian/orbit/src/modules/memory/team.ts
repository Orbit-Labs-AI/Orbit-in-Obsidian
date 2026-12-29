import type { MayChange } from "../../contracts/access.ts";
import { commentModule, comments, threads } from "../../contracts/comment.ts";
import { decisionModule, decisions } from "../../contracts/decision.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import {
  createEntry, endCopy, entries, lendEntries, memoryRefusals, sharedRights, shareEntry, unshareEntry, type Memory, type MemoryKey, type Source,
} from "../../contracts/memory.ts";
import { projectModule, projects } from "../../contracts/project.ts";
import { taskModule, tasks } from "../../contracts/task.ts";
import { digest, type By, type Context, type Eye, type Key, type Look, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { fileOfPlace } from "../../shared/passage/rules.ts";
import { refuse } from "./about.ts";
import { checkVersions, missing } from "./entries.ts";

export function canForget(row: Memory, person: string, maintains: boolean) {
  return row.$.private || sharedRights.forget.some(role =>
    role === "author" ? row.$.made.by?.person === person : role === "about" ? row.about.includes("person:" + person) : maintains);
}

export const mayChangeEntry: MayChange<typeof entries> = (change, by) => {
  const denied = { yes: false, code: "not-allowed", says: memoryRefusals["not-author"] } as const;
  if (change.is === "create") return change.set.lent ? denied : { yes: true };
  if (change.is === "change") {
    if (change.field === "lent" && change.new && (!change.before.$.private || by.agent || by.restores)) return denied;
    return { yes: true };
  }
  return canForget(change.before, by.person, by.maintains) ? { yes: true } : denied;
};

type Turn = Eye & Speaker & { readonly key: string };
type Move = Of<typeof shareEntry.input> | Of<typeof unshareEntry.input>;

export function teamEntries(context: Context) {
  let index: FileRegister | undefined;
  context.defer(context.items(fileRegister, ([first]) => { index = first?.code; }));
  const canShare = (eye: Look, at: string): boolean => {
    if (/^https?:\/\//i.test(at)) return true;
    if (at.startsWith("memory:")) return eye.get(entries, at as MemoryKey)?.$.private === false;
    if (at.startsWith("file:")) {
      const here = index?.about(fileOfPlace(at), eye);
      return here?.is === "here" && index?.privacy(here.path, eye) === "shared";
    }
    if (at.startsWith("task:")) return context.isOn(taskModule) && eye.get(tasks, at as Key<"task">)?.$.private === false;
    if (at.startsWith("decision:")) return context.isOn(decisionModule) && eye.get(decisions, at as Key<"decision">)?.$.private === false;
    if (at.startsWith("project:")) return context.isOn(projectModule) && eye.get(projects, at as Key<"project">)?.$.private === false;
    if (at.startsWith("comment:") && context.isOn(commentModule)) {
      const one = eye.get(comments, at as Key<"comment">);
      const thread = one?.thread && eye.get(threads, one.thread);
      return !!thread && !thread.$.private && !one?.$.private && !thread.on.startsWith("comment:") && canShare(eye, thread.on);
    }
    return false;
  };
  const publicSources = (eye: Look, sources: readonly Source[]) => sources.filter(one => canShare(eye, one.at));
  function owner(by: By) {
    if (by.person !== context.me || by.agent) refuse("own-act");
  }
  const moving = new Map<MemoryKey, { source: Memory; copy: MemoryKey; unchanged: boolean }>();
  async function move(input: Move, turn: Turn) {
    owner(turn.by);
    const { entry } = input, share = "text" in input;
    const row = turn.get(entries, entry);
    if (!row) throw missing();
    if (row.$.private !== share) return refuse("not-moved");
    if (!share && row.$.made.by?.person !== context.me) return refuse("not-author");
    checkVersions(row);
    const key = digest(JSON.stringify([turn.key, entry, row.$.revision, share]));
    const details = share ? input.details : (await turn.text(entries, entry, "details")).text;
    const result = await turn.call(createEntry, {
      text: share ? input.text : row.text, about: share ? input.about : row.about, shared: share, always: row.always,
      sources: share ? publicSources(turn, row.sources) : row.sources,
      ...(details !== undefined && { details }), ...(row.since && { since: row.since }), ...(row.until && { until: row.until }),
    }, { key: "copy-" + key });
    const copy = turn.get(entries, result.out.entry);
    if (!copy || result.out.already || copy.$.private === share || moving.has(entry)) return refuse("not-moved");
    const proof = { source: row, copy: copy.key, unchanged: true };
    const stop = context.live(entries, { where: one => one.key === copy.key }, ([current]) => {
      if (current?.$.revision !== copy.$.revision) proof.unchanged = false;
    });
    moving.set(entry, proof);
    try {
      await turn.call(endCopy, { entry, copy: copy.key }, { key: "end-" + key, expect: row.$.revision });
    } finally { moving.delete(entry); stop(); }
    return { entry: copy.key };
  }
  return {
    publicSources,
    operations: {
      shareEntry: { run: move },
      unshareEntry: { run: move },
      endCopy(tx: Tx, { entry, copy }: Of<typeof endCopy.input>) {
        owner(tx.by);
        const ready = moving.get(entry);
        if (!ready || ready.copy !== copy || !ready.unchanged || tx.visible.get(entries, entry)?.$.revision !== ready.source.$.revision) refuse("not-moved");
        tx.delete(entries, entry);
      },
      lendEntries(tx: Tx, { entries: which, lent }: Of<typeof lendEntries.input>) {
        owner(tx.by);
        for (const key of new Set(which)) {
          const row = tx.visible.get(entries, key);
          if (!row?.$.private) throw missing();
          if (row.lent !== lent) tx.change(entries, key, { lent });
        }
      },
    },
  };
}
