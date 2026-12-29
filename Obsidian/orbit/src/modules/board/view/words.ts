import { taskKind, type BoardField } from "../../../contracts/board.ts"
import { estimateWords, priorities, type Priority } from "../../../contracts/task.ts"
import { daysBetween, localDay } from "../../../shared/day.ts"
import { closed } from "../../../shared/tasks.ts"
import { fill, formatDay, type Words } from "../../../ui/index.ts"
import { closedAt, type Item } from "../tasks.ts"
import { namesOf, pair, type Board } from "./board.ts"

const words = {
  late: ["逾期 {n} 天", "{n} days overdue"], lateOne: ["逾期 1 天", "1 day overdue"], finishedOn: ["{day}完成", "Finished {day}"], canceledOn: ["{day}取消", "Canceled {day}"],
  waits: ["等“{title}”完成", "Waits for {title}"], more: ["等“{title}”和另外 {n} 项完成", "Waits for {title} and {n} more"], start: ["{day}起可以做", "Can begin on {day}"], away: ["等待的前置项尚未同步到这台设备", "Waiting on an item that hasn’t synced to this device yet"], circle: ["存在互相等待，请选择一项处理", "These items wait on each other; choose one to unblock"],
  broken: ["{fields}无法读取，请打开任务查看", "Can’t read {fields}; open the task to check"], twice: ["{fields}在两台设备上修改冲突，请打开任务选择保留项", "{fields} changed differently on two devices; open the task to choose"],
  accept: ["等 {person} 验收", "Waits for {person} to accept"], mine: ["等你验收", "Waits for you to accept"], acceptUnknown: ["等待验收，验收人未知", "Waits for acceptance; acceptor unknown"], again: ["验收后又有修改，等你重新确认", "Changed since acceptance; check again"],
} as const satisfies Record<string, Words>

export function fieldLabel(board: Pick<Board, "alone">, field: BoardField): Words {
  const meta = taskKind.fields[field]
  return pair(board.alone && "alone" in meta ? meta.alone : meta.name)
}
export function noneOf(board: Pick<Board, "alone">, field: string | null | undefined): Words {
  const meta = field && field in taskKind.fields ? taskKind.fields[field as BoardField] : taskKind.fields.project
  return pair(board.alone && "noneAlone" in meta ? meta.noneAlone : "none" in meta ? meta.none : taskKind.fields.project.none)
}

const NEAR = 7, FAR = 180
export function dayWords(day: string, today: string): Words {
  const away = daysBetween(today, day), at = new Date(`${day}T12:00:00`), year = Math.abs(away) > FAR && day.slice(0, 4) !== today.slice(0, 4)
  if (Math.abs(away) < 2) return [formatDay(day, "zh", { base: today }), formatDay(day, "en", { base: today })]
  const say = (locale: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...away > 0 && away < NEAR && { weekday: "short" }, ...year && { year: "numeric" } }).format(at)
  return [say("zh-CN"), say("en-GB")]
}

const LONG = 60
export const short = (title: string) => title.length > LONG ? `${title.slice(0, LONG).trimEnd()}…` : title

export function lineOf(board: Board, item: Item): { readonly state: "in-review" | "waiting" | "ready" | "failed"; readonly label: Words } | null {
  const torn = (is: "unreadable" | "other-value") => item.row.$.open.flatMap(one => one.is === is ? [one.field.split("/", 1)[0]!] : []), broken = torn("unreadable"), twice = torn("other-value")
  if (broken.length || twice.length) return { state: "failed", label: fill(broken.length ? words.broken : words.twice, { fields: namesOf(broken.length ? broken : twice) }) }
  if (item.acceptance === "again") return { state: "in-review", label: words.again }
  if (item.status === "in-review") return { state: "in-review", label: board.alone || item.acceptor === board.stay.me ? words.mine : item.acceptor ? fill(words.accept, { person: board.personOf(item.acceptor) }) : words.acceptUnknown }
  const on = item.waiting.filter(one => one.on === "prerequisite"), first = on[0], [other] = item.waiting
  if (first?.on === "prerequisite") return { state: "waiting", label: on.length > 1 ? fill(words.more, { title: short(first.title), n: on.length - 1 }) : fill(words.waits, { title: short(first.title) }) }
  if (!other) return null
  return { state: "waiting", label: other.on === "start" ? fill(words.start, { day: dayWords(other.day, board.today.value) }) : other.on === "circle" ? words.circle : words.away }
}

export function dueOf(item: Item, today: string, dense = false): { readonly said: Words | undefined; readonly late: boolean } {
  if (closed(item.row)) {
    if (dense) return { said: item.due ? dayWords(item.due, today) : undefined, late: false }
    const at = closedAt(item), day = at ? dayWords(localDay(at), today) : undefined
    return { said: day && fill(item.row.status === "done" ? words.finishedOn : words.canceledOn, { day }), late: false }
  }
  if (!item.due) return { said: undefined, late: false }
  const late = item.overdue ? daysBetween(item.due, today) : 0
  return { said: !late ? dayWords(item.due, today) : late === 1 ? words.lateOne : fill(words.late, { n: late }), late: late > 0 }
}

/** What a field of one value is called, for the cell and for what is said when somebody else has changed it. */
export function wordsOf(field: "due" | "start" | "estimate" | "priority", value: unknown, today: string): Words | undefined {
  if (value === null || value === "none") return undefined
  return field === "estimate" ? pair(estimateWords(value as number)) : field === "priority" ? pair(priorities[value as Priority]) : dayWords(value as string, today)
}
