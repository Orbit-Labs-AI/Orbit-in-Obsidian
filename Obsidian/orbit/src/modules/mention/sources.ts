import type { FileKey, FileRegister } from "../../contracts/document.ts";
import {
  canonical, listTargets, mentionSources, type MentionEntry, type MentionKind, type MentionSource, type Target,
} from "../../contracts/mention.ts";
import type { Context, Eye, Of } from "../../kernel/index.ts";
import { projectModule, projects } from "../../contracts/project.ts";
import { taskModule, tasks } from "../../contracts/task.ts";
import { tools, toolModule } from "../../contracts/tool.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { read as readPlace, type Place } from "../../shared/markdown/place.ts";
import { shorten } from "../../shared/old.ts";
import { goesOn, noteOf, type Notes } from "./notes.ts";
import { agentsFor, type AgentRow } from "./list.ts";
import { EVERYONE, fold, type Names } from "./names.ts";

type TargetInput = Of<typeof listTargets.input>;
type TargetOutput = Of<typeof listTargets.output>;
type ListedEntry = TargetOutput["entries"][number];

interface SourceSlot {
  readonly id: string;
  readonly kinds: readonly MentionKind[];
  readonly order: number;
  readonly code: MentionSource | undefined;
  load(): Promise<MentionSource>;
}

const ALL_KINDS: readonly MentionKind[] = ["agent", "person", "group", "everyone", "file", "place", "item", "tool"];
const TEAM_ONLY: readonly MentionKind[] = ["person", "group", "everyone"];
const MAX_PEOPLE = 30;

const isTarget = (value: MentionEntry["target"]): value is Target =>
  value.to !== "file" || "file" in value;

function matchRank(names: readonly string[], query: string): number {
  if (!query) return 0;
  const q = fold(query);
  if (!q) return 3;
  let best = 3;
  for (const name of names) {
    if (!goesOn(name, query)) continue;
    const folded = fold(name);
    if (folded === q) return 0;
    if (folded.startsWith(q)) best = Math.min(best, 1);
    else if (folded.includes(q)) best = Math.min(best, 2);
  }
  return best;
}

const entry = (target: Target, name: string, where: string | null, also: readonly string[] = []): MentionEntry => ({
  target, kind: target.to, name, where, also, cannot: null, into: false, outside: null,
});

function teamEntries(names: Names, want: ReadonlySet<MentionKind>, query: string, everyone: string): MentionEntry[] {
  if (!names.team) return [];
  const ranked = names.known.flatMap(({ address, names: labels, was }) => {
    if ((address.to !== "person" && address.to !== "group") || !want.has(address.to)) return [];
    const name = labels.find(label => !isOpaqueId(label));
    if (!name) return [];
    const all = [...labels, ...was ?? []], rank = matchRank(all, query);
    return rank < 3 ? [{ rank, row: entry(address, name, null, all) }] : [];
  });
  ranked.sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name));
  const rows = ranked.map(({ row }) => row);
  if (want.has("everyone") && matchRank(EVERYONE, query) < 3) rows.push(entry({ to: "everyone" }, everyone, null, EVERYONE));
  return rows;
}

export function skills(context: Context): MentionSource {
  let installed: readonly MentionEntry[] = [];
  context.defer(context.modules(parts => {
    const skills = parts.flatMap(({ of, state }) => of.skill && of.name && state !== "failed" && context.isOn(of)
      ? [entry({ to: "tool", tool: "skill:" + of.id }, context.say(of.name), context.say({ zh: "技能", en: "Skill" }), [of.id, of.name.zh, of.name.en])]
      : []);
    installed = context.isOn(toolModule)
      ? [...Object.keys(tools).map(tool => entry({ to: "tool", tool }, tool, context.say({ zh: "工具", en: "Tool" }), [tool])), ...skills]
      : skills;
  }));
  return { find: ({ inside, query }) => inside.length || !query ? [] : installed.filter(one => matchRank(one.also, query) < 3) };
}

export async function itemEntries(context: Context, eye: Eye | undefined, query: string, signal: AbortSignal) {
  const read = eye ?? context, rows: MentionEntry[] = [];
  if (!query.trim()) return rows;
  const take = (name: string) => matchRank([name], query) < 3 && !isOpaqueId(name);
  let n = 0;
  if (context.isOn(taskModule)) for (const task of read.all(tasks)) {
    if (signal.aborted || rows.length === 10) break;
    if (!task.archived && take(task.title)) rows.push(entry({ to: "item", item: task.key }, task.title, context.say({ zh: "任务", en: "Task" })));
    if (++n % 200 === 0) await context.work.breathe();
  }
  if (context.isOn(projectModule)) for (const project of read.all(projects)) {
    if (signal.aborted || rows.length === 15) break;
    if (!project.archived && take(project.name)) rows.push(entry({ to: "item", item: project.key }, project.name, context.say({ zh: "项目", en: "Project" })));
    if (++n % 200 === 0) await context.work.breathe();
  }
  return rows;
}

interface Catalogue {
  items?(eye: Eye | undefined, query: string, signal: AbortSignal): Promise<readonly MentionEntry[]>;
  agents(): readonly AgentRow[];
  names(): Names;
  notes(): Notes | null;
  register(): FileRegister | undefined;
  everyone(): string;
}

export class SourceBook {
  readonly #read: Catalogue;
  readonly #tools = new Map<string, { source: string; outside: string | null }>();
  #slots: readonly SourceSlot[] = [];

  constructor(context: Context, deps: Catalogue) {
    this.#read = deps;
    context.defer(context.items(mentionSources, items => {
      const slots = items.map(item => ({ id: item.id, kinds: item.data.kinds, order: item.data.order ?? 0, code: item.code, load: item.load }));
      for (const [tool, { source }] of this.#tools) {
        if (!slots.some(slot => slot.id === source && slot.kinds.includes("tool") && slot.code === this.#slots.find(old => old.id === source)?.code)) this.#tools.delete(tool);
      }
      this.#slots = slots.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    }));
  }

  outside(tool: string): string | null | undefined {
    return this.#tools.get(tool)?.outside;
  }

  async listTargets(input: TargetInput, eye: Eye): Promise<TargetOutput> {
    const { query = "", limit = 100, inside } = input;
    const rows = await this.#find(query, input.kinds, null, false, eye.signal, eye, inside);
    const entries: ListedEntry[] = [];
    for (const { target, name, where, kind, cannot, into, outside } of rows) {
      if (!isTarget(target)) continue;
      entries.push({ target, kind, name: shorten(name, 300), where: where === null ? null : shorten(where, 400), cannot, into, outside });
      if (entries.length >= limit) break;
    }
    return { entries };
  }

  menuEntries(query: string, at: string | null, sends: boolean, signal: AbortSignal, inside?: readonly MentionEntry[]): Promise<readonly MentionEntry[]> {
    return this.#find(query, ["person", "group", "everyone", "item", "tool"], at, sends, signal, undefined, undefined, inside);
  }

  async #find(query: string, kinds: readonly MentionKind[] | undefined, at: string | null, sends: boolean, signal: AbortSignal,
    eye?: Eye, within?: TargetInput["inside"], inside: readonly MentionEntry[] = []): Promise<readonly MentionEntry[]> {
    const names = this.#read.names(), want = new Set(kinds?.length ? kinds : ALL_KINDS);
    if (!names.team) for (const kind of TEAM_ONLY) want.delete(kind);
    if (!want.size || signal.aborted) return [];
    const rows: MentionEntry[] = [];
    if (!inside.length && !within) {
      if (want.has("agent")) for (const row of agentsFor(this.#read.agents(), query)) {
        rows.push({ ...entry(row.agent, row.name, row.owner ?? row.device ?? null), cannot: row.can ? null : "unavailable" });
      }
      rows.push(...teamEntries(names, want, query, this.#read.everyone()));
      if (want.has("item") && this.#read.items) rows.push(...await this.#read.items(eye, query, signal));
      if (eye && want.has("file")) {
        const reg = this.#read.register();
        if (reg) for (const note of this.#read.notes()?.find(query) ?? []) {
          const file = reg.keyOf(note.path, eye);
          if (file && reg.privacy(note.path, eye) === "shared") rows.push({ ...entry({ to: "file", file }, note.name, note.folder || null), into: true });
        }
      }
    } else if (within && eye) {
      const file = within.to === "file" ? within.file : readPlace(within.place as Place)?.file as FileKey | undefined;
      const reg = this.#read.register(), info = file && reg?.about(file, eye);
      if (!reg || !file || !info || info.is !== "here" || reg.privacy(info.path, eye) !== "shared") return [];
      const note = noteOf(info.path), notes = this.#read.notes();
      inside = [entry(within, note.name, note.folder || null)];
      if (notes && want.has("place")) {
        await notes.headings(note, "");
        if (signal.aborted || reg.keyOf(note.path, eye) !== file || reg.privacy(note.path, eye) !== "shared") return [];
        const paragraphs = notes.paragraphs(note, undefined, file, within.to === "file" ? query : "", "zh");
        const found = within.to === "file" ? paragraphs : paragraphs.find(one => one.place === within.place)?.parts ?? [];
        for (const part of found) if (fold(part.title).includes(fold(query))) {
          rows.push({ ...entry({ to: "place", place: part.place }, part.title, note.name), into: part.parts.length > 0 });
        }
      }
    }

    const slots = this.#slots.filter(slot => slot.kinds.some(kind => want.has(kind)));
    const results = await Promise.all(slots.map(async slot => {
      const code = slot.code ?? await slot.load();
      if (signal.aborted) return [];
      const found = await code.find({ query, inside, at, sends, signal });
      if (signal.aborted || !this.#slots.some(one => one.id === slot.id && (!one.code || one.code === code))) return [];
      return found.filter(one => slot.kinds.includes(one.kind) && want.has(one.kind) && one.kind === one.target.to
        && !isOpaqueId(one.name) && matchRank([one.name, ...one.also], query) < 3
        && (one.outside === null || one.kind === "tool" && one.outside.trim().length > 0 && one.outside.length <= 200));
    }));
    if (signal.aborted) return [];
    const seen = new Set<string>(), tools = new Map<string, number>();
    for (const group of results) for (const { target } of group) if (target.to === "tool") tools.set(target.tool, (tools.get(target.tool) ?? 0) + 1);
    for (const [i, group] of results.entries()) for (const one of group) {
      const { target, outside } = one;
      if (target.to === "tool") {
        if (tools.get(target.tool) !== 1) { this.#tools.delete(target.tool); continue; }
        this.#tools.set(target.tool, { source: slots[i]!.id, outside });
      }
      if (target.to === "agent" && !names.team && target.person !== names.here?.person) continue;
      rows.push(one);
    }
    let people = 0;
    return rows.filter(one => {
      const key = canonical(one.target);
      if (seen.has(key) || one.kind === "person" && ++people > MAX_PEOPLE) return false;
      seen.add(key);
      return true;
    });
  }
}
