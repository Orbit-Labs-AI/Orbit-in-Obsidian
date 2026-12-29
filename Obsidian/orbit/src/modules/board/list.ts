import { boardLimits, listBoard, type BoardAnswer, type BoardView, type Head, type Name } from "../../contracts/board.ts"
import type { IdentityReads } from "../../contracts/identity.ts"
import { projects as projectRecords } from "../../contracts/project.ts"
import { tasks as taskRecords, type DeletedPlace, type TieSources } from "../../contracts/task.ts"
import { Refusal, type Json, type Look } from "../../kernel/index.ts"
import { nameAuthor } from "../../shared/author.ts"
import { localDay } from "../../shared/day.ts"
import { askedOf } from "./looks.ts"
import { placeBeyond } from "./belongs.ts"
import type { NoteFiles } from "./notes.ts"
import { boardRows } from "./rows/rows.ts"
import { knownIn, sharedNames, sourceOf, Tasks, type Item } from "./tasks.ts"
import { listKindBoardRows, type KindEntry } from "./kind.ts"
import { ofTasks, startOf, viewOf, type ViewContext } from "./views.ts"

const itemOf = ({ key, title, status, due, finished, project, parent, who, overdue, ready, waits, acceptor, today, row }: Item) =>
  ({ key, title, status, priority: row.priority, due, finished, project, parent, assignees: who, tags: row.tags, files: row.files, archived: row.archived, revision: row.$.revision, overdue, ready, waits, ...acceptor !== null && { acceptor }, ...today !== null && { today } }) as unknown as Json

export function listBoardRows(eye: Look, context: ViewContext & { readonly say: (name: Name) => string; readonly now: number; readonly ties: TieSources; readonly places: readonly DeletedPlace[]; readonly notes: NoteFiles; readonly identity?: IdentityReads | undefined; readonly kinds?: ReadonlyMap<string, KindEntry> | undefined }, { of, start, view, limit = boardLimits.page, after }: {
  readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly limit?: number | undefined; readonly after?: string | undefined
}): BoardAnswer {
  if (of && of !== "task") {
    const entry = context.kinds?.get(of)
    if (!entry) ofTasks(of)
    return listKindBoardRows(eye, context, entry!, { start, view, limit, after })
  }
  ofTasks(of)
  const begun = startOf(eye, context, { start, view }), today = localDay(context.now), me = eye.by.person, { workspace, device, say } = context
  if (!begun) throw new Refusal("no-view", listBoard.refuses!["no-view"]!)
  const visiblePlaces = new Map(context.places.filter(one => eye.fate(taskRecords, one.key) === "deleted").map(one => [one.key, {
    ...one,
    parent: one.parent && eye.fate(taskRecords, one.parent) !== "unknown" ? one.parent : null,
    project: one.project && eye.fate(projectRecords, one.project) !== "unknown" ? one.project : null,
    beforeMove: one.beforeMove && eye.fate(projectRecords, one.beforeMove) !== "unknown" ? one.beforeMove : null,
  }]))
  const scope = eye.by.person !== context.me ? "shared" : undefined
  const { items } = new Tasks([...eye.all(taskRecords, scope)], { look: eye, me, device, workspace, today, ties: context.ties, deleted: visiblePlaces })
  const sayWords = ([zh, en]: readonly [string, string]) => say({ zh, en })
  const personName = (id: string) => sayWords(nameAuthor({ person: id }, { me, workspace, device, identity: context.identity, nameOf: key => eye.nameOf(key as never) }).name)
  const known = knownIn(items, me, workspace), shared = sharedNames(known), source = sourceOf({
    say,
    person: one => {
      if (one.to === "person") return personName(one.person)
      const name = sayWords(nameAuthor({ person: one.person, agent: one.agent }, { me, workspace, device, identity: context.identity, nameOf: key => eye.nameOf(key as never) }).name)
      return shared.has(one.agent) ? `${name} (${personName(one.person)})` : name
    },
    personOf: personName,
    notes: context.notes,
    projects: [...eye.all(projectRecords, scope)],
    known,
  }, { me, today, workspace })
  const { rows, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues } = boardRows(items, source, askedOf(begun.view, [], context.notes, placeBeyond(begun.view, begun.saved && viewOf(begun.saved))))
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
