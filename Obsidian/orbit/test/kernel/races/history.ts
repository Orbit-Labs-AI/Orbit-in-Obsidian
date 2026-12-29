import { comments } from "../../../src/contracts/comment.ts";
import { createDecision, decisions } from "../../../src/contracts/decision.ts";
import { decisionDrafts, keepDecisionDraft, listDecisionDrafts } from "../../../src/contracts/decision-drafts.ts";
import type { FileKey } from "../../../src/contracts/document.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { World, type Cut } from "../../kit/world/world.ts";
import type { Kind } from "../../kit/world/carriers.ts";
import { minutes, team, type Desk } from "./team.ts";

export const sweep = 32;
type Fault = "torn publication" | "last text wins" | "other account";
type Action = "task" | "comment" | "draft" | "note";
type Step = { at: number } & (
  | { do: Action | Kind | "partial" | "duplicate" }
  | { do: "decision"; cut: Cut; after: number }
  | { do: "jump"; by: number }
);
type Plan = { seed: number; size: number; steps: Step[] };

export function history(seed: number): Plan {
  const w = new World(seed), size = w.pick([2, 3]), at = () => w.below(size);
  const pair = w.pick([[0, 1], [1, 0]] as const);
  const steps: Step[] = [
    { at: pair[0], do: "note" }, { at: pair[1], do: "note" },
    { at: at(), do: "task" }, { at: at(), do: "comment" },
    { at: at(), do: "draft" }, { at: at(), do: "jump", by: w.pick([-1, 1]) * (1 + w.below(14)) * 86_400_000 },
    { at: at(), do: "decision", cut: w.pick(["killed", "power"]), after: (seed >>> 0) % sweep },
  ];
  const mixed = steps.map(step => ({ step, order: w.random() })).sort((a, b) => a.order - b.order).map(({ step }) => step);
  mixed.splice(1 + w.below(mixed.length), 0, { at: at(), do: w.pick(["git", "sync", "cloud"] as const) });
  mixed.splice(4 + w.below(4), 0, { at: at(), do: "partial" });
  mixed.push({ at: at(), do: "duplicate" });
  return { seed, size, steps: mixed };
}

type Word = { kind: Action | "decision"; text: string; author: Desk; interrupted?: boolean };

function view(desk: Desk) {
  const { me } = desk.orbit;
  return [
    ...Array.from(me.all(tasks), row => ({ kind: "task", text: row.title, person: row.$.made.by?.person, key: row.key })),
    ...Array.from(me.all(comments), row => ({ kind: "comment", text: row.said.text, person: row.$.made.by?.person, key: row.comment, thread: row.thread })),
    ...Array.from(me.all(decisions), row => ({ kind: "decision", text: row.question, person: row.$.made.by?.person, key: row.key })),
  ].sort((a, b) => a.key.localeCompare(b.key));
}

async function verify(desks: Desk[], words: Word[], file: FileKey) {
  const views: string[] = [];
  for (const desk of desks) {
    for (const row of desk.orbit.me.all(decisionDrafts)) {
      const word = words.find(w => w.text === row.question);
      if (word && (word.author !== desk || row.account !== word.author.person || row.$.made.by?.person !== word.author.person)) return "wrong author";
    }
  }
  for (const desk of desks) {
    const { world, orbit, disk } = desk;
    const { drafts } = (await world.finish(orbit.me.call(listDecisionDrafts, {}, { press: orbit.press() }))).out;
    const state = (await desk.register()).about(file, orbit.me);
    if (state.is !== "here" || state.path !== minutes) return "lost note";
    const note = await desk.vault.service.read(state.path);
    const shared = view(desk);
    views.push(JSON.stringify([shared, note]));
    for (const { kind, text, author, interrupted } of words) {
      const own = author === desk;
      if (kind === "draft") {
        if (disk.names().some(path => disk.peek(path)!.includes(text))) return "private word shared";
        if (own && !drafts.some(row => row.question === text)) return "lost draft";
      } else if (kind === "note") {
        if (!note.includes(text)) return "lost note";
        if (!note.includes(`${author.person}: ${text}`)) return "wrong author";
      } else {
        const rows = shared.filter(row => row.text === text);
        if (rows.some(row => row.kind !== kind || row.person !== author.person)) return "wrong author";
        if (!rows.length && !interrupted) return `lost ${kind}`;
        if (!rows.length && own && !drafts.some(row => row.question === text)) return "lost decision";
      }
    }
  }
  return new Set(views).size > 1 ? "different views" : undefined;
}

export async function explore(plan: Plan, fault?: Fault) {
  const { world, desks, meet, file, close, hub } = await team(plan.seed, plan.size, fault === "last text wins");
  const words: Word[] = [];
  let boundary: { cut: Cut; after: number } | undefined;
  let writes = 0, partial = 0, duplicate = 0;
  let delayed: (() => void) | undefined;
  try {
    for (const step of plan.steps) {
      const desk = desks[step.at]!, { orbit, disk, person } = desk;
      if (delayed && ["git", "sync", "cloud", "duplicate"].includes(step.do)) {
        delayed();
        delayed = undefined;
        await world.run();
      }
      switch (step.do) {
        case "jump":
          desk.skew += step.by;
          desk.wake();
          await world.run();
          continue;
        case "git": case "sync": case "cloud":
          await meet(desk, step.do);
          continue;
        case "partial": case "duplicate": {
          const choices = desks.flatMap(from => from === desk ? [] : from.disk.names("log/").filter(path =>
            path.endsWith(".jsonl") && (!disk.peek(path) || step.do === "duplicate")
            && words.some(word => from.disk.peek(path)!.includes(word.text))).map(path => ({ from, path })));
          if (!choices.length) continue;
          const { from, path } = world.pick(choices), content = from.disk.peek(path)!;
          if (step.do === "partial") {
            disk.put(path, content.slice(0, world.below(content.length)));
            delayed = () => desk.disk.put(path, content);
            partial++;
          } else {
            disk.put(path, content);
            await world.run();
            disk.put(path, content);
            duplicate++;
          }
          await world.run();
          continue;
        }
      }
      const text = `word-${step.do}-${step.at}-${plan.seed}-末`;
      const word: Word = { kind: step.do, text, author: desk };
      words.push(word);
      switch (step.do) {
        case "note": {
          const heading = person === "ann" ? "## Ann" : "## Bob";
          const changed = (await desk.vault.service.read(minutes)).replace(heading, `${heading}\n${person}: ${text}`);
          desk.vault.edit(minutes, changed);
          disk.put(minutes, changed);
          await world.run();
          break;
        }
        case "task": {
          const rename = disk.rename.bind(disk);
          if (fault === "torn publication") disk.rename = async (from, to) => {
            if (to.endsWith(".jsonl")) await disk.write(from, disk.peek(from)!.slice(0, 10));
            await rename(from, to);
          };
          await world.finish(orbit.me.call(createTask, { title: text }));
          disk.rename = rename;
          break;
        }
        case "comment":
          await world.finish(desk.comment(file, text));
          break;
        case "draft": {
          const saved = fault === "other account" ? desks.find(other => other.person !== person)! : desk;
          await world.finish(saved.orbit.me.call(keepDecisionDraft, { question: text }, { press: saved.orbit.press() }));
          break;
        }
        case "decision": {
          await world.finish(orbit.me.call(keepDecisionDraft, { question: text }, { press: orbit.press() }));
          const before = desk.fuse.used;
          desk.fuse.left = step.after;
          let sent = false;
          const pending = orbit.me.call(createDecision, { question: text, options: [{ words: "Yes" }, { words: "No" }], voters: ["ann", "bob"] }, { press: orbit.press() });
          const finished = pending.then(() => { sent = true; }, (error: unknown) => ({ error }));
          await world.run();
          writes = desk.fuse.used - before;
          if (desk.fuse.dead) boundary = { cut: step.cut, after: step.after };
          else {
            const rejected = await world.finish(finished);
            if (rejected) throw rejected.error;
          }
          word.interrupted = !sent;
          await desk.restart(step.cut);
          break;
        }
      }
    }
    delayed?.();
    for (const desk of [...desks, ...desks]) await meet(desk, "git");
    const arrived = desks.reduce((n, desk) => n + words.filter(word =>
      word.kind !== "draft" && word.author !== desk && desk.disk.names().some(path => desk.disk.peek(path)!.includes(word.text))).length, 0);
    const leaked = words.some(word => word.kind === "draft" && [...hub.files.values()].some(file => file.includes(word.text)));
    return { failure: leaked ? "private word shared" : await verify(desks, words, file), typed: words.length, arrived, cut: Number(!!boundary), boundary, writes, partial, duplicate };
  } finally {
    await close();
  }
}

export async function shorten(plan: Plan, failure: string, fault?: Fault) {
  let steps = plan.steps;
  for (let index = 0; index < steps.length;) {
    const less = steps.filter((_, i) => i !== index);
    if ((await explore({ ...plan, steps: less }, fault)).failure === failure) {
      steps = less;
      index = 0;
    } else index++;
  }
  return { ...plan, steps };
}
