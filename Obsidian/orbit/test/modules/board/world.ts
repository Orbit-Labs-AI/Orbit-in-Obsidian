import { readFileSync } from "node:fs"
import type { Project } from "../../../src/contracts/project.ts"
import type { Task } from "../../../src/contracts/task.ts"
import type { Look } from "../../../src/kernel/index.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Asking } from "../../../src/modules/board/tasks.ts"
import { proofStandIn } from "../../../src/shared/record-proof.ts"

export interface Raw {
  readonly id: string; readonly title: string; readonly status: string; readonly kind?: string; readonly priority?: string; readonly project?: string; readonly parent?: string
  readonly start?: string; readonly due?: string; readonly completed?: string; readonly owner?: string; readonly blockedBy?: readonly string[]; readonly labels?: readonly string[]
}
export interface Data {
  readonly today: string; readonly workspace: { readonly me: string; readonly solo?: boolean }; readonly tasks: readonly Raw[]
  readonly people: readonly { readonly id: string; readonly name: string }[]; readonly agents: readonly { readonly id: string; readonly name: string; readonly of: string }[]; readonly projects: readonly { readonly id: string; readonly name: string }[]
}
const files = { ugly: "../../ui/gallery/ugly.json", solo: "./solo.json", broken: "./broken.json" }
export const data = (name: keyof typeof files): Data => JSON.parse(readFileSync(new URL(files[name], import.meta.url), "utf8")) as Data

const stamp = (person: string, at: string) => ({ act: "act", n: 1, at, by: { person }, device: "mac" })
export function recordOf(raw: Raw, { agents, workspace }: Pick<Data, "agents" | "workspace">, more: Partial<Task> = {}): Task {
  const agent = agents.find(one => one.id === raw.owner)
  return {
    key: `task:${raw.id}`, title: raw.title, description: { length: 0 }, names: {}, status: raw.status, accepted: raw.status === "done" ? true : null, priority: raw.priority ?? "none", tags: raw.labels ?? [],
    parent: raw.parent ? `task:${raw.parent}` : null, project: raw.project ? `project:${raw.project}` : null, beforeMove: null, rank: "V" + raw.id.replace(/\W/g, "") + "H", prerequisites: (raw.blockedBy ?? []).map(id => `task:${id}`),
    related: [], files: [], home: null, start: raw.start ?? null, due: raw.due ?? null, estimate: null,
    assignees: !raw.owner ? [] : agent ? [{ to: "agent", person: agent.of, agent: agent.id }] : [{ to: "person", person: raw.owner }],
    askedBy: workspace.me, acceptor: null, editing: null, editors: [], archived: false,
    $: { revision: `r:${raw.id}`, made: stamp(workspace.me, "2026-10-01T00:00:00Z"), last: stamp(workspace.me, "2026-10-01T00:00:00Z"), open: [], private: false }, ...more,
  } as unknown as Task
}
export const projectsOf = ({ projects }: Data) => projects.map(({ id, name }) => ({ key: `project:${id}`, name, archived: false }) as unknown as Project)

export function reading(from: Data, me = from.workspace.me, change: (rows: Task[]) => readonly Task[] = rows => rows) {
  const states = new Set(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]), seen = new Set<string>()
  const usable = from.tasks.filter(one => (one.kind ?? "task") === "task" && states.has(one.status) && !seen.has(one.id) && seen.add(one.id))
  const ends = new Map(usable.map(one => [`task:${one.id}`, one.completed]))
  const look = { get: (_of: unknown, key: string) => ({ key }), fate: () => "here", wrote: (_of: unknown, key: string, field: string) => stamp(me, field === "status" ? `${ends.get(key) ?? "2026-10-01"}T08:00:00Z` : "2026-10-01T00:00:00Z") } as unknown as Look
  const asking: Asking = { look, me, device: "mac", workspace: from.workspace.solo ? "solo" : "team", today: from.today, identity: { proof: proofStandIn("proven") } }
  const rows = change(usable.map(one => recordOf(one, from))), tasks = new Tasks(rows, asking), known = knownIn(tasks.items, me, asking.workspace)
  const names = new Map([...from.people, ...from.agents].map(one => [one.id, one.name]))
  const source = sourceOf({ say: name => name.en, person: one => names.get(valueOf(one)) ?? valueOf(one), projects: projectsOf(from), known }, asking)
  return { rows, asking, tasks, items: tasks.items, source, known }
}
