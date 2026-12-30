import { boardLimits, listBoard, type BoardAnswer, type BoardView, type Head, type Name } from "../../contracts/board.ts"
import { projects as projectRecords, type ProjectKey } from "../../contracts/project.ts"
import { tasks as taskRecords, type DeletedPlace, type TaskKey, type TieSources } from "../../contracts/task.ts"
import { Refusal, type Json, type Look } from "../../kernel/index.ts"
import { nameAuthor } from "../../shared/author.ts"
import { localDay } from "../../shared/day.ts"
import { askedOf } from "./looks.ts"
import type { IdentityReads } from "../../contracts/identity.ts"
import { placeBeyond } from "./belongs.ts"
import { noteFiles } from "./notes.ts"
import { boardRows } from "./rows/rows.ts"
import { knownIn, sharedNames, sourceOf, Tasks, type Item } from "./tasks.ts"
import { listKindBoardRows, type KindEntry } from "./kind.ts"
import { ofTasks, startOf, viewOf, type ViewContext } from "./views.ts"

function itemOf({ key, title, status, due, finished, project, parent, who, overdue, ready, waits, acceptor, today, row }: Item): Json {
  const out: Record<string, Json> = {
    key,
    title,
    status,
    priority: row.priority,
    due,
    finished,
    project,
    parent,
    assignees: [...who],
    tags: [...row.tags],
    files: [...row.files],
    archived: row.archived,
    revision: row.$.revision,
    overdue,
    ready,
    waits,
  }
  if (row.$.private) out["private"] = true
  if (acceptor !== null) out["acceptor"] = acceptor
  if (today !== null) out["today"] = today
  return out
}

function sharedLook(eye: Look): Look {
  const isPrivateRecord = (rec: unknown): boolean =>
    Boolean(rec && typeof rec === "object" && "$" in rec && (rec as { readonly $?: { readonly private?: boolean } }).$?.private)
  return {
    by: eye.by,
    get(of, id) {
      const row = eye.get(of, id)
      return row && !isPrivateRecord(row) ? row : undefined
    },
    *all(of, filter) {
      for (const row of eye.all(of, filter)) {
        if (!isPrivateRecord(row)) yield row
      }
    },
    fate(of, id) {
      const live = eye.get(of, id)
      if (live && isPrivateRecord(live)) return "unknown"
      const gone = eye.deleted(of, id)
      if (gone && isPrivateRecord(gone)) return "unknown"
      return eye.fate(of, id)
    },
    deleted(of, id) {
      const gone = eye.deleted(of, id)
      return gone && !isPrivateRecord(gone) ? gone : undefined
    },
    *deletedOf(of) {
      for (const row of eye.deletedOf(of)) {
        if (!isPrivateRecord(row)) yield row
      }
    },
    wrote(of, id, field, member) {
      const live = eye.get(of, id)
      if (live && isPrivateRecord(live)) return null
      return eye.wrote(of, id, field, member)
    },
    nameOf(id) {
      if (id.startsWith("task:") && isPrivateRecord(eye.get(taskRecords, id as TaskKey))) return id
      if (id.startsWith("project:") && isPrivateRecord(eye.get(projectRecords, id as ProjectKey))) return id
      return eye.nameOf(id)
    },
    readPrivate: () => false,
  }
}

export function listBoardRows(eye: Look, context: ViewContext & { readonly say: (name: Name) => string; readonly now: number; readonly ties: TieSources; readonly places: readonly DeletedPlace[]; readonly identity?: IdentityReads | undefined; readonly kinds?: ReadonlyMap<string, KindEntry> | undefined }, { of, start, view, shared: onlyShared, limit = boardLimits.page, after }: {
  readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly shared?: boolean | undefined; readonly limit?: number | undefined; readonly after?: string | undefined
}): BoardAnswer {
  const look = onlyShared ? sharedLook(eye) : eye
  if (of && of !== "task") {
    const entry = context.kinds?.get(of)
    if (!entry) ofTasks(of)
    return listKindBoardRows(look, context, entry!, { start, view, limit, after })
  }
  ofTasks(of)
  const begun = startOf(look, context, { start, view }), today = localDay(context.now), me = look.by.person, { workspace, device, say } = context
  if (!begun) throw new Refusal("no-view", listBoard.refuses!["no-view"]!)
  const visiblePlaces = new Map(context.places.filter(one => look.fate(taskRecords, one.key) === "deleted").map(one => [one.key, {
    ...one,
    parent: one.parent && look.fate(taskRecords, one.parent) !== "unknown" ? one.parent : null,
    project: one.project && look.fate(projectRecords, one.project) !== "unknown" ? one.project : null,
    beforeMove: one.beforeMove && look.fate(projectRecords, one.beforeMove) !== "unknown" ? one.beforeMove : null,
  }]))
  const scope = look.by.person !== context.me ? "shared" : undefined, notes = noteFiles(context.ties.register, look)
  const { items } = new Tasks([...look.all(taskRecords, scope)], { look, me, device, workspace, today, ties: context.ties, deleted: visiblePlaces, identity: context.identity })
  const sayWords = ([zh, en]: readonly [string, string]) => say({ zh, en })
  const personName = (id: string) => sayWords(nameAuthor({ person: id }, { me, workspace, device, identity: context.identity, nameOf: key => look.nameOf(key as never) }).name)
  const known = knownIn(items, me, workspace), shared = sharedNames(known), source = sourceOf({
    say,
    person: one => {
      if (one.to === "person") return personName(one.person)
      const name = sayWords(nameAuthor({ person: one.person, agent: one.agent }, { me, workspace, device, identity: context.identity, nameOf: key => look.nameOf(key as never) }).name)
      return shared.has(one.agent) ? `${name} (${personName(one.person)})` : name
    },
    personOf: personName,
    notes,
    projects: [...look.all(projectRecords, scope)],
    known,
  }, { me, today, workspace })
  const { rows, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues } = boardRows(items, source, askedOf(begun.view, [], notes, placeBeyond(begun.view, begun.saved && viewOf(begun.saved))))
  const picked: BoardAnswer["rows"][number][] = []
  let head: Head | null = null, seen = after === undefined, left = limit, more: string | null = null
  for (const row of rows) {
    if (row.kind !== "item") { head = row; continue }
    if (row.context) continue
    if (!seen) { seen = row.key === after; continue }
    if (!left) { more = picked.at(-1)!.key; break }
    if (head) { picked.push(head as BoardAnswer["rows"][number]); head = null }
    picked.push({ kind: "item", key: row.key, id: row.id, group: row.group, level: row.level, path: row.path, item: itemOf(row.item) })
    left -= 1
  }
  if (!seen) throw new Refusal("no-place", listBoard.refuses!["no-place"]!)
  return { rows: picked, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues: issues.slice(0, 100), more }
}
