import type { BoardView, RowSource, Tally } from "../../contracts/board.ts"
import type { ItemCode } from "../../contracts/detail.ts"
import { projects as projectRecords, type Project } from "../../contracts/project.ts"
import { tasks as taskRecords, type Assignee, type DeletedPlace, type Task, type TieSources } from "../../contracts/task.ts"
import type { By, Stop, Watch } from "../../kernel/index.ts"
import { boardRows, tally, type BoardRows, type TallyAsk } from "./rows/rows.ts"
import { knownIn, sourceOf, Tasks, type Asking, type Item, type Naming } from "./tasks.ts"

export function sameRefs<T>(a: readonly T[] | null | undefined, b: readonly T[] | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function sameDeleted(a: ReadonlyMap<string, DeletedPlace> | undefined, b: ReadonlyMap<string, DeletedPlace> | undefined): boolean {
  if (a === b) return true
  const sizeA = a?.size ?? 0, sizeB = b?.size ?? 0
  if (sizeA !== sizeB) return false
  if (sizeA === 0) return true
  for (const [key, one] of a!) {
    const other = b!.get(key)
    if (!other || other.title !== one.title || other.parent !== one.parent || other.project !== one.project || other.beforeMove !== one.beforeMove) return false
  }
  return true
}

export interface DeletedSnapshot {
  readonly all: number
  readonly places: ReadonlyMap<string, DeletedPlace>
}

interface TasksEntry {
  readonly workspace: "solo" | "team"
  readonly me: string
  readonly device: string
  readonly today: string
  readonly rightsRev: number
  readonly tasksRev: number
  readonly projectsRev: number
  readonly tiesRev: number
  readonly rows: readonly Task[]
  readonly rawProjects: readonly Project[]
  readonly deleted: ReadonlyMap<string, DeletedPlace>
  readonly tasks: Tasks
}

interface ProjectsEntry {
  readonly tasks: Tasks
  readonly rawProjects: readonly Project[]
  readonly language: string
  readonly value: readonly Project[]
}

interface KnownEntry {
  readonly tasks: Tasks
  readonly me: string
  readonly workspace: "solo" | "team"
  readonly value: readonly Assignee[]
}

interface SourceEntry {
  readonly tasks: Tasks
  readonly projects: readonly Project[]
  readonly known: readonly Assignee[]
  readonly language: string
  readonly me: string
  readonly today: string
  readonly workspace: "solo" | "team"
  readonly code: ItemCode | undefined
  readonly knownLabels: readonly string[]
  readonly personLabels: readonly (readonly [string, string])[]
  readonly fileLabels: readonly (readonly [string, string])[]
  readonly value: RowSource<Item>
}

interface ShownEntry {
  readonly tasks: Tasks
  readonly source: RowSource<Item>
  readonly askedJson: string
  readonly value: BoardRows<Item>
}

interface CountsEntry {
  readonly tasks: Tasks
  readonly source: RowSource<Item>
  readonly key: string
  readonly value: Tally
}

export class BoardCache {
  readonly me: string
  readonly ties: TieSources
  readonly #watch: Watch
  readonly #stops: Stop[] = []
  readonly #taskListeners = new Set<(rows: readonly Task[]) => void>()
  readonly #projectListeners = new Set<(rows: readonly Project[]) => void>()
  readonly #tieListeners = new Set<() => void>()
  #attached = false
  #disposed = false
  #tasksRev = 0
  #projectsRev = 0
  #rightsRev = 0
  #tiesRev = 0
  #taskRows: readonly Task[] | null = null
  #projectRows: readonly Project[] | null = null
  #tasksEntry: TasksEntry | null = null
  #deletedEntry: { readonly actorKey: string; readonly tasksRev: number; readonly rightsRev: number; readonly value: DeletedSnapshot } | null = null
  #projectsEntry: ProjectsEntry | null = null
  #knownEntry: KnownEntry | null = null
  #sourceEntry: SourceEntry | null = null
  #shownEntry: ShownEntry | null = null
  #countsEntry: CountsEntry | null = null

  constructor(watch: Watch, ties: TieSources, me: string) {
    this.#watch = watch
    this.ties = ties
    this.me = me
  }

  get disposed(): boolean { return this.#disposed }
  get taskRows(): readonly Task[] | null { return this.#taskRows }
  get projectRows(): readonly Project[] | null { return this.#projectRows }

  canUse(by: By | undefined): boolean { return !this.#disposed && !!by && by.person === this.me && !by.agent }

  attach(): void {
    if (this.#attached || this.#disposed) return
    this.#attached = true
    this.#stops.push(this.#watch.live(taskRecords, {}, rows => {
      if (this.#disposed) return
      if (this.#taskRows && sameRefs(this.#taskRows, rows)) return
      this.#taskRows = rows
      this.#tasksRev += 1
      this.#clearAll()
      for (const tell of [...this.#taskListeners]) tell(rows)
    }))
    this.#stops.push(this.#watch.live(projectRecords, {}, rows => {
      if (this.#disposed) return
      if (this.#projectRows && sameRefs(this.#projectRows, rows)) return
      this.#projectRows = rows
      this.#projectsRev += 1
      this.#clearAll()
      for (const tell of [...this.#projectListeners]) tell(rows)
    }))
    this.#stops.push(this.#watch.rights(() => {
      if (this.#disposed) return
      this.bumpRights()
    }))
    let readyTies = false
    this.#stops.push(this.ties.watch(this.#watch, () => {
      if (!readyTies || this.#disposed) return
      this.#tiesRev += 1
      this.#clearAll()
      for (const tell of [...this.#tieListeners]) tell()
    }))
    readyTies = true
  }

  onTasks(tell: (rows: readonly Task[]) => void): Stop {
    this.attach()
    this.#taskListeners.add(tell)
    if (this.#taskRows) tell(this.#taskRows)
    return () => { this.#taskListeners.delete(tell) }
  }

  onProjects(tell: (rows: readonly Project[]) => void): Stop {
    this.attach()
    this.#projectListeners.add(tell)
    if (this.#projectRows) tell(this.#projectRows)
    return () => { this.#projectListeners.delete(tell) }
  }

  onTies(tell: () => void): Stop {
    this.attach()
    this.#tieListeners.add(tell)
    return () => { this.#tieListeners.delete(tell) }
  }

  bumpRights(): void {
    this.#rightsRev += 1
    this.#clearAll()
  }

  deleted(actorKey: string): DeletedSnapshot | undefined {
    const entry = this.#deletedEntry
    if (!entry || entry.actorKey !== actorKey || entry.tasksRev !== this.#tasksRev || entry.rightsRev !== this.#rightsRev) return undefined
    return entry.value
  }

  rememberDeleted(actorKey: string, value: DeletedSnapshot): void {
    if (this.#disposed) return
    this.#deletedEntry = { actorKey, tasksRev: this.#tasksRev, rightsRev: this.#rightsRev, value }
  }

  tasks(rows: readonly Task[], rawProjects: readonly Project[], asking: Asking, before?: Tasks): Tasks {
    const entry = this.#tasksEntry
    const deleted = asking.deleted ?? new Map<string, DeletedPlace>()
    if (
      entry &&
      entry.workspace === asking.workspace &&
      entry.me === asking.me &&
      entry.device === asking.device &&
      entry.today === asking.today &&
      entry.rightsRev === this.#rightsRev &&
      entry.tasksRev === this.#tasksRev &&
      entry.projectsRev === this.#projectsRev &&
      entry.tiesRev === this.#tiesRev &&
      sameRefs(entry.rows, rows) &&
      sameRefs(entry.rawProjects, rawProjects) &&
      sameDeleted(entry.deleted, deleted)
    ) return entry.tasks
    const built = new Tasks(rows, asking, before ?? entry?.tasks)
    if (!this.#disposed) {
      this.#tasksEntry = {
        workspace: asking.workspace,
        me: asking.me,
        device: asking.device,
        today: asking.today,
        rightsRev: this.#rightsRev,
        tasksRev: this.#tasksRev,
        projectsRev: this.#projectsRev,
        tiesRev: this.#tiesRev,
        rows,
        rawProjects,
        deleted,
        tasks: built,
      }
      this.#clearDerived()
    }
    return built
  }

  projects(tasks: Tasks, rawProjects: readonly Project[], language: string): readonly Project[] {
    const entry = this.#projectsEntry
    if (entry && entry.tasks === tasks && entry.language === language && sameRefs(entry.rawProjects, rawProjects)) return entry.value
    const used = new Set(tasks.items.map(item => item.project))
    const value = rawProjects.filter(one => !one.archived || used.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, language))
    if (!this.#disposed) this.#projectsEntry = { tasks, rawProjects, language, value }
    return value
  }

  known(tasks: Tasks, me: string, workspace: "solo" | "team"): readonly Assignee[] {
    const entry = this.#knownEntry
    if (entry && entry.tasks === tasks && entry.me === me && entry.workspace === workspace) return entry.value
    const value = knownIn(tasks.items, me, workspace)
    if (!this.#disposed) this.#knownEntry = { tasks, me, workspace, value }
    return value
  }

  source(
    tasks: Tasks,
    projects: readonly Project[],
    known: readonly Assignee[],
    language: string,
    ask: Pick<Asking, "me" | "today" | "workspace">,
    code: ItemCode | undefined,
    naming: Naming,
  ): RowSource<Item> {
    const entry = this.#sourceEntry
    const personOf = naming.personOf ?? ((id: string) => id)
    const fileOf = naming.fileOf ?? ((key: string) => key)
    if (
      entry &&
      entry.tasks === tasks &&
      entry.projects === projects &&
      entry.known === known &&
      entry.language === language &&
      entry.me === ask.me &&
      entry.today === ask.today &&
      entry.workspace === ask.workspace &&
      entry.code === code &&
      entry.knownLabels.length === known.length &&
      entry.knownLabels.every((label, i) => naming.person(known[i]!) === label) &&
      entry.personLabels.every(([id, label]) => personOf(id) === label) &&
      entry.fileLabels.every(([key, label]) => fileOf(key) === label)
    ) return entry.value
    const knownLabels = known.map(one => naming.person(one))
    const seenPersons = new Map<string, string>()
    const seenFiles = new Map<string, string>()
    const value = sourceOf({
      ...naming,
      personOf: id => {
        const label = personOf(id)
        seenPersons.set(id, label)
        return label
      },
      fileOf: key => {
        const label = fileOf(key)
        seenFiles.set(key, label)
        return label
      },
    }, ask)
    if (!this.#disposed) {
      this.#sourceEntry = {
        tasks, projects, known, language, me: ask.me, today: ask.today, workspace: ask.workspace, code,
        knownLabels, personLabels: [...seenPersons], fileLabels: [...seenFiles], value,
      }
      this.#shownEntry = null
      this.#countsEntry = null
    }
    return value
  }

  shown(tasks: Tasks, source: RowSource<Item>, asked: BoardView, before?: BoardRows<Item>): BoardRows<Item> {
    const askedJson = JSON.stringify(asked)
    const entry = this.#shownEntry
    if (entry && entry.tasks === tasks && entry.source === source && entry.askedJson === askedJson) return entry.value
    const value = boardRows(tasks.items, source, asked, before ?? entry?.value)
    if (!this.#disposed) this.#shownEntry = { tasks, source, askedJson, value }
    return value
  }

  counts(tasks: Tasks, source: RowSource<Item>, view: BoardView, ask: TallyAsk): Tally {
    const key = JSON.stringify([view, ask])
    const entry = this.#countsEntry
    if (entry && entry.tasks === tasks && entry.source === source && entry.key === key) return entry.value
    const value = tally(tasks.items, source, view, ask)
    if (!this.#disposed) this.#countsEntry = { tasks, source, key, value }
    return value
  }

  #clearDerived(): void {
    this.#projectsEntry = null
    this.#knownEntry = null
    this.#sourceEntry = null
    this.#shownEntry = null
    this.#countsEntry = null
  }

  #clearAll(): void {
    this.#tasksEntry = null
    this.#deletedEntry = null
    this.#clearDerived()
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    for (const stop of this.#stops) stop()
    this.#stops.length = 0
    this.#taskListeners.clear()
    this.#projectListeners.clear()
    this.#tieListeners.clear()
    this.#taskRows = null
    this.#projectRows = null
    this.#clearAll()
  }
}
