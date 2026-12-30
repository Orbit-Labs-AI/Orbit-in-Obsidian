import type { BoardView, RowSource, Tally } from "../../contracts/board.ts"
import type { ItemCode } from "../../contracts/detail.ts"
import { projects as projectRecords, type Project } from "../../contracts/project.ts"
import { tasks as taskRecords, type Assignee, type DeletedPlace, type Task, type TieSources } from "../../contracts/task.ts"
import type { By, Stop, Watch } from "../../kernel/index.ts"
import { noteFiles, type NoteFiles } from "./notes.ts"
import { boardRows, lazyTally, type BoardRows, type TallyAsk } from "./rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Asking, type Item, type Naming } from "./tasks.ts"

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
  readonly identity: unknown
  readonly identityTick: number | undefined
  readonly rightsRev: number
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
  readonly language: string
  readonly me: string
  readonly today: string
  readonly workspace: "solo" | "team"
  readonly code: ItemCode | undefined
  readonly naming: { current: Naming }
  readonly knownLabels: ReadonlyMap<string, readonly [Assignee, string]>
  readonly personLabels: ReadonlyMap<string, string>
  readonly notes: NoteFiles | undefined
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
  readonly #tieListeners = new Set<() => void>()
  readonly #refreshListeners = new Set<() => void>()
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
  #notes: NoteFiles | null = null

  constructor(watch: Watch, ties: TieSources, me: string) {
    this.#watch = watch
    this.ties = ties
    this.me = me
  }

  get disposed(): boolean { return this.#disposed }
  get taskRows(): readonly Task[] | null { return this.#taskRows }
  get projectRows(): readonly Project[] | null { return this.#projectRows }

  /** Notes as the person at this window sees them; the same object until the register or his rights have changed. */
  get notes(): NoteFiles { return this.#notes ??= noteFiles(this.ties.register, this.#watch) }

  canUse(by: By | undefined): boolean { return !this.#disposed && !!by && by.person === this.me && !by.agent }

  attach(): void {
    if (this.#attached || this.#disposed) return
    this.#attached = true
    this.#stops.push(this.#watch.live(taskRecords, {}, rows => {
      if (this.#disposed) return
      if (this.#taskRows && sameRefs(this.#taskRows, rows)) return
      this.#taskRows = rows
      this.#tasksRev += 1
    }))
    this.#stops.push(this.#watch.live(projectRecords, {}, rows => {
      if (this.#disposed) return
      if (this.#projectRows && sameRefs(this.#projectRows, rows)) return
      this.#projectRows = rows
      this.#projectsRev += 1
      this.#clearAll()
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

  onTies(tell: () => void): Stop {
    this.attach()
    this.#tieListeners.add(tell)
    return () => { this.#tieListeners.delete(tell) }
  }

  onRefresh(tell: () => void): Stop {
    this.#refreshListeners.add(tell)
    return () => { this.#refreshListeners.delete(tell) }
  }

  invalidate(): void {
    if (this.#disposed) return
    this.#tasksRev += 1
    this.#projectsRev += 1
    this.#tiesRev += 1
    this.#clearAll()
    for (const tell of [...this.#refreshListeners]) tell()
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
    const around = entry &&
      entry.workspace === asking.workspace &&
      entry.me === asking.me &&
      entry.device === asking.device &&
      entry.today === asking.today &&
      entry.identity === asking.identity &&
      entry.identityTick === asking.identityTick &&
      entry.rightsRev === this.#rightsRev &&
      entry.projectsRev === this.#projectsRev &&
      entry.tiesRev === this.#tiesRev &&
      sameRefs(entry.rawProjects, rawProjects) &&
      sameDeleted(entry.deleted, deleted)
    if (around && sameRefs(entry.rows, rows)) return entry.tasks
    const built = around ? entry.tasks.next(rows, asking) : new Tasks(rows, asking, before ?? entry?.tasks)
    if (!this.#disposed) {
      this.#tasksEntry = {
        workspace: asking.workspace,
        me: asking.me,
        device: asking.device,
        today: asking.today,
        identity: asking.identity,
        identityTick: asking.identityTick,
        rightsRev: this.#rightsRev,
        projectsRev: this.#projectsRev,
        tiesRev: this.#tiesRev,
        rows,
        rawProjects,
        deleted,
        tasks: built,
      }
    }
    return built
  }

  projects(tasks: Tasks, rawProjects: readonly Project[], language: string): readonly Project[] {
    const entry = this.#projectsEntry
    if (entry && entry.tasks === tasks && entry.language === language && sameRefs(entry.rawProjects, rawProjects)) return entry.value
    const used = rawProjects.some(one => one.archived) ? new Set(tasks.items.map(item => item.project)) : undefined
    const now = rawProjects.filter(one => !one.archived || used?.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, language))
    const value = entry && sameRefs(entry.value, now) ? entry.value : now
    if (!this.#disposed) this.#projectsEntry = { tasks, rawProjects, language, value }
    return value
  }

  known(tasks: Tasks, me: string, workspace: "solo" | "team"): readonly Assignee[] {
    const entry = this.#knownEntry
    if (entry && entry.tasks === tasks && entry.me === me && entry.workspace === workspace) return entry.value
    const now = knownIn(tasks.items, me, workspace), key = (all: readonly Assignee[]) => all.map(valueOf).join("\n")
    const value = entry && key(entry.value) === key(now) ? entry.value : now
    if (!this.#disposed) this.#knownEntry = { tasks, me, workspace, value }
    return value
  }

  source(
    tasks: Tasks,
    projects: readonly Project[],
    language: string,
    ask: Pick<Asking, "me" | "today" | "workspace">,
    code: ItemCode | undefined,
    naming: Naming,
  ): RowSource<Item> {
    const entry = this.#sourceEntry
    const personOf = naming.personOf ?? ((id: string) => id)
    if (
      entry &&
      entry.tasks === tasks &&
      entry.projects === projects &&
      entry.language === language &&
      entry.me === ask.me &&
      entry.today === ask.today &&
      entry.workspace === ask.workspace &&
      entry.code === code &&
      (entry.naming.current.known === naming.known || typeof entry.naming.current.known === "function" && typeof naming.known === "function") &&
      [...entry.knownLabels.values()].every(([one, label]) => naming.person(one) === label) &&
      [...entry.personLabels].every(([id, label]) => personOf(id) === label) &&
      entry.notes === naming.notes
    ) {
      entry.naming.current = naming
      return entry.value
    }
    const names = { current: naming }
    const seenKnown = new Map<string, readonly [Assignee, string]>()
    const seenPersons = new Map<string, string>()
    const value = sourceOf({
      ...naming,
      known: typeof naming.known === "function" ? () => {
        const { known } = names.current
        return typeof known === "function" ? known() : known
      } : naming.known,
      person: one => {
        const label = names.current.person(one)
        seenKnown.set(valueOf(one), [one, label])
        return label
      },
      personOf: id => {
        const label = names.current.personOf?.(id) ?? id
        seenPersons.set(id, label)
        return label
      },
    }, ask)
    if (!this.#disposed) {
      this.#sourceEntry = {
        tasks, projects, language, me: ask.me, today: ask.today, workspace: ask.workspace, code,
        naming: names, knownLabels: seenKnown, personLabels: seenPersons, notes: naming.notes, value,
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
    const value = lazyTally(tasks.items, source, view, ask)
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
    this.#notes = null
    this.#tasksEntry = null
    this.#deletedEntry = null
    this.#clearDerived()
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    for (const stop of this.#stops) stop()
    this.#stops.length = 0
    this.#tieListeners.clear()
    this.#refreshListeners.clear()
    this.#taskRows = null
    this.#projectRows = null
    this.#clearAll()
  }
}
