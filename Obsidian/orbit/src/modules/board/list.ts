import { boardLimits, listBoard, type BoardAnswer, type BoardView, type Head, type Name } from "../../contracts/board.ts"
import { projects as projectRecords } from "../../contracts/project.ts"
import { tasks as taskRecords, type TieSources } from "../../contracts/task.ts"
import { Refusal, type Json, type Look } from "../../kernel/index.ts"
import { localDay } from "../../shared/day.ts"
import { askedOf } from "./looks.ts"
import { boardRows } from "./rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Item } from "./tasks.ts"
import { ofTasks, startOf, type ViewContext } from "./views.ts"

const itemOf = ({ key, title, status, due, project, parent, who, overdue, ready, waits, acceptor, today, row }: Item) =>
  ({ key, title, status, priority: row.priority, due, project, parent, assignees: who, tags: row.tags, archived: row.archived, revision: row.$.revision, overdue, ready, waits, ...acceptor !== null && { acceptor }, ...today !== null && { today } }) as unknown as Json

export function listBoardRows(eye: Look, context: ViewContext & { readonly say: (name: Name) => string; readonly now: number; readonly ties: TieSources }, { of, start, view, limit = boardLimits.page, after }: {
  readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly limit?: number | undefined; readonly after?: string | undefined
}): BoardAnswer {
  ofTasks(of)
  const begun = startOf(eye, context, { start, view }), today = localDay(context.now), me = eye.by.person, { workspace, device, say } = context
  if (!begun) throw new Refusal("no-view", listBoard.refuses!["no-view"]!)
  const { items } = new Tasks([...eye.all(taskRecords)], { look: eye, me, device, workspace, today, ties: context.ties }), nameOf = (key: string) => eye.nameOf(key as never) || key
  const source = sourceOf({ say, person: one => nameOf(valueOf(one)), projects: [...eye.all(projectRecords)], known: knownIn(items, me, workspace) }, { me, today, workspace })
  const { rows, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues } = boardRows(items, source, askedOf(begun.view))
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
