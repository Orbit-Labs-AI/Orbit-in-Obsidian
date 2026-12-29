import { taskKind, todayParts, type BoardField, type Field, type FilterContext, type Name, type RowSource, type TodayPart, type Value } from "../../contracts/board.ts"
import type { Seen } from "../../contracts/detail.ts"
import type { Project, ProjectKey } from "../../contracts/project.ts"
import { nameOfAssignee, priorities, statuses, tasks as taskRecords, type Assignee, type DeletedPlace, type Status, type Task, type TaskKey, type TieSources, type Waiting } from "../../contracts/task.ts"
import type { Look } from "../../kernel/index.ts"
import { addDays } from "../../shared/day.ts"
import { accepted, acceptorOf, concerns, heldOf, identities, type Acceptance } from "../../shared/held.ts"
import { closed, TaskIndex } from "../../shared/tasks.ts"
import { partsOfToday } from "./today.ts"

export interface Item {
  readonly key: TaskKey
  readonly title: string
  readonly row: Task
  readonly status: Status | "archived"
  readonly parent: TaskKey | null
  readonly path: readonly { readonly key: TaskKey; readonly title: string }[]
  readonly project: ProjectKey | null
  readonly due: string | null
  readonly finished: string | null
  readonly waiting: readonly Waiting[]
  readonly waits: boolean
  readonly ready: boolean
  readonly overdue: boolean
  readonly acceptance: Acceptance
  readonly acceptor: string | null
  readonly assignees: readonly Assignee[]
  readonly who: readonly string[]
  readonly concerns: readonly string[]
  readonly today: TodayPart | null
  readonly circle: readonly TaskKey[]
  readonly goneAbove: string | null
}

export interface Asking {
  readonly look: Look
  readonly me: string
  readonly device: string
  readonly workspace: "solo" | "team"
  readonly today: string
  readonly ties?: TieSources
  readonly deleted?: ReadonlyMap<string, DeletedPlace>
}

export class Tasks {
  readonly items: readonly Item[]
  readonly index: TaskIndex<Task, DeletedPlace>
  readonly byKey: ReadonlyMap<string, Item>

  constructor(rows: readonly Task[], { look, me, device, workspace, today, deleted, ties }: Asking, before?: Tasks) {
    if (ties?.register) rows = rows.filter(row => ties.present(row))
    const index = this.index = new TaskIndex(rows, { today, deleted: key => deleted?.get(key), ...ties && { other: ties.reader(look) } }), who = identities(workspace, me, device)
    const found = rows.map(row => {
      const held = heldOf(row, who, (field, member) => look.wrote(taskRecords, row.key, field, member), nameOfAssignee)
      const acceptance = accepted(row, index.openBelow(row.key)), waiting = closed(row) || row.archived ? [] : index.waiting(row.key)
      const status: Item["status"] = row.archived ? "archived" : row.status, path = index.parents(row.key).map(key => ({ key, title: index.rows.get(key)!.title }))
      return {
        key: row.key, title: row.title, row, status, parent: path.at(-1)?.key ?? null, path, project: index.project(row.key), due: row.due,
        finished: row.status === "done" ? look.wrote(taskRecords, row.key, "status")?.at ?? null : null,
        waiting, waits: waiting.length > 0, ready: !row.archived && index.ready.has(row.key), overdue: !row.archived && !closed(row) && !!row.due && row.due < today,
        acceptance, acceptor: acceptorOf(held), assignees: held.assignees, who: held.assignees.map(valueOf), concerns: concerns({ ...held, acceptance }), circle: index.circles.get(row.key) ?? [], goneAbove: index.goneAbove(row.key)?.title ?? null,
      }
    })
    const parts = partsOfToday(found.map(one => ({ ...one, status: one.row.status, archived: one.row.archived })), me)
    this.items = found.map(one => {
      const item: Item = { ...one, today: parts.get(one.key) ?? null }, old = before?.byKey.get(one.key)
      return old && old.row === item.row && factsOf(old) === factsOf(item) ? old : item
    })
    this.byKey = new Map(this.items.map(item => [item.key, item]))
  }

  seen(key: TaskKey): Seen<TaskKey> {
    const row = this.index.rows.get(key)!
    return { key, title: row.title, revision: row.$.revision }
  }

  openBelow(key: TaskKey): readonly Seen<TaskKey>[] { return this.index.omitted([key]).map(one => this.seen(one)) }
}

const factsOf = ({ row: _, ...facts }: Item) => JSON.stringify(facts)

export const valueOf = (one: Assignee): string => one.to === "agent" ? one.agent : one.person

export interface Naming {
  readonly say: (name: Name) => string
  readonly person: (one: Assignee) => string
  readonly projects: readonly Project[]
  readonly known: readonly Assignee[]
}

const fold = (words: string) => words.normalize("NFKC").toLowerCase()

export function sourceOf({ say, person, projects, known }: Naming, { me, today, workspace }: Pick<Asking, "me" | "today" | "workspace">): RowSource<Item> {
  const names = new Map<string, string>(projects.map(one => [one.key, one.name])), hay = new WeakMap<Item, string>()
  const words = (options: Readonly<Record<string, Name>>) => Object.entries(options).map(([value, name]) => ({ value, label: say(name) }))
  const plain = (read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>> = {}): Field<Item> => ({ read, ...more })
  const none = (field: "status" | "due" | "project") => say(taskKind.fields[field].none)
  const context: FilterContext = { me, today, myAgents: known.filter(one => one.to === "agent" && one.person === me).map(valueOf), weekStartsOn: 1 }
  const fields: Record<BoardField, Field<Item>> = {
    title: plain(item => item.title),
    status: plain(item => item.status, { writable: true, values: [...words(statuses), { value: "archived", label: say(archived) }], none: none("status") }),
    due: plain(item => item.due, { none: none("due") }),
    assignees: plain(item => item.who, { multiple: true, none: say(taskKind.fields.assignees[workspace === "solo" ? "noneAlone" : "none"]), values: known.map(one => ({ value: valueOf(one), label: person(one) })) }),
    project: plain(item => item.project, { writable: true, none: none("project"), values: projects.map(one => ({ value: one.key, label: one.name })) }),
    priority: plain(item => item.row.priority, { writable: true, values: words(priorities).reverse() }),
    waits: plain(item => item.waits),
    acceptor: plain(item => item.acceptor),
    finished: plain(item => item.finished),
    rank: plain(item => item.row.rank, { writable: true }),
    ready: plain(item => item.ready),
    overdue: plain(item => item.overdue),
    concerns: plain(item => item.concerns, { multiple: true }),
    today: plain(item => item.today, { values: words(todayParts) }),
  }
  const shown = Object.fromEntries(Object.entries(fields).filter(([name]) => workspace === "team" || !("for" in taskKind.fields[name as BoardField]))) as Record<string, Field<Item>>
  return {
    id: item => item.key, parent: item => item.parent, context, fields: shown, finished: "finished", reparent: true,
    states: { done: { status: ["done"] }, canceled: { status: ["canceled"] }, archived: { status: ["archived"] } },
    match(item, search) {
      let words = hay.get(item)
      if (words === undefined) hay.set(item, words = fold([item.title, ...item.row.tags, item.project ? names.get(item.project) ?? "" : ""].join("\n")))
      return fold(search).split(/\s+/).every(word => words.includes(word))
    },
  }
}

export const archived: Name = { zh: "已归档", en: "Archived" }

export function knownIn(items: readonly Item[], me: string, workspace: "solo" | "team"): Assignee[] {
  const found = new Map<string, Assignee>()
  if (workspace === "team") found.set(me, { to: "person", person: me })
  for (const item of items) for (const one of item.assignees) if (workspace === "team" || one.to === "agent") found.set(valueOf(one), one)
  return [...found.values()]
}

export function lateIn(items: readonly Item[]): ReadonlyMap<Item["status"], number> {
  const found = new Map<Item["status"], number>()
  for (const { status, overdue } of items) if (overdue) found.set(status, (found.get(status) ?? 0) + 1)
  return found
}

const WEEK = 7
export function whenOf(item: Item, today: string): "overdue" | "week" | "later" | "none" | "just" | "before" {
  if (item.status === "done" || item.status === "canceled") return item.finished && item.finished.slice(0, 10) >= addDays(today, -WEEK) ? "just" : "before"
  return !item.due ? "none" : item.due < today ? "overdue" : item.due <= addDays(today, WEEK) ? "week" : "later"
}
