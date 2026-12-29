import { checkboxChoices, copyViewLink, layouts, taskKind, type BoardView, type ViewField } from "../../../contracts/board.ts"
import { Refusal } from "../../../kernel/index.ts"
import { authorLabel, authorOf } from "../../../shared/author.ts"
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, component, fill, h, openDialog, PlainField, s, sentence, state, toast, type Exit, type From, type Line, type Words,
} from "../../../ui/index.ts"
import { stripSearch } from "../looks.ts"
import { builtins, changedBetween, unsupportedIn, viewOf, type Saved } from "../views.ts"
import { belongsLines } from "./belongs.ts"
import { pair, type Board } from "./board.ts"
import { filterWords } from "./find.ts"
import type { Back } from "./opened.ts"

const NAME = 100, KEY = "board.view"
const words = {
  views: ["视图", "Views"], onlyMe: ["仅自己可见", "Only for me"], onlyMeShort: ["仅自己", "Only for me"], shared: ["团队共享", "Shared"], sharedShort: ["已共享", "Shared"], changed: ["已修改", "Changed"], actions: ["视图操作", "View actions"], cancel: ["取消", "Cancel"], dismiss: ["知道了", "Dismiss"],
  asSaved: ["已保存的视图", "Saved view"], keepShort: ["存入", "Keep"], resetShort: ["恢复原样", "Go back"],
  keep: ["存入这个视图", "Keep in this view"], saveAs: ["另存为…", "Save as…"], saveView: ["保存视图…", "Save view…"], reset: ["恢复原样", "Go back to the saved one"], copyLink: ["复制链接", "Copy link"], rename: ["重命名…", "Rename…"], delete: ["删除视图", "Delete view"],
  saveTitle: ["保存视图", "Save the view"], save: ["保存视图", "Save view"], renameTitle: ["重命名视图", "Rename the view"], renameAct: ["重命名", "Rename"],
  name: ["视图名称", "View name"], example: ["例如：本周待办", "For example: This week"], unnamed: ["请输入视图名称", "Enter a view name"], long: ["最多 {n} 个字", "At most {n} characters"],
  share: ["让团队都看到", "Show it to everybody in the team"], shareNote: ["勾选后团队所有成员都能看到这个视图；不勾选则只保存在这台设备上。", "When checked, everybody in the team sees this view; otherwise it stays private on this device."],
  saved: ["已保存视图“{name}”", "Saved view “{name}”"], updated: ["已更新视图“{name}”", "Updated view “{name}”"], renamed: ["已重命名为“{name}”", "Renamed to “{name}”"], deleted: ["已删除视图“{name}”", "Deleted view “{name}”"],
  changedMeanwhile: ["“{name}”刚被改过，这次没有动它，请再看一眼", "“{name}” has just been changed, so nothing was done; look at it again"], renamedMeanwhile: ["刚被改名为“{name}”，再按一次就改成你写的", "It has just been renamed to “{name}”; press again to use yours"], changedToo: ["刚在别处改过，名称没有变；再按一次就改名", "It has just been changed elsewhere, but not its name; press again to rename it"],
  gone: ["找不到这个视图。它可能已经删除，或者你看不到它。现在显示全部任务。", "This view can’t be found. It may have been deleted, or you may not be able to see it. All tasks is shown."], draft: ["把我的修改存为新视图…", "Save my changes as a new view…"],
  clash: ["{who}也刚改了：{what}", "{who} has just changed this too: {what}"], clashHere: ["别处刚改过：{what}", "Just changed elsewhere: {what}"], theirs: ["用对方的", "Take theirs"], saveds: ["用保存的", "Use the saved one"], mine: ["保留我的", "Keep mine"],
  unsupported: ["当前版本暂不支持：{parts}，已按默认方式显示", "Not supported in this version: {parts}; shown with default settings"], on: ["显示", "shown"], off: ["不显示", "not shown"], usual: ["默认", "as usual"], onlyTitle: ["只有标题", "only the title"],
  inbox: ["收件箱", "Inbox"], oneWaits: ["1 项等你处理", "1 waits for you"], manyWait: ["{n} 项等你处理", "{n} wait for you"],
} as const satisfies Record<string, Words>
const CHOICES: Readonly<Record<Exclude<ViewField, "filters">, Words>> = {
  layout: ["布局", "Layout"], search: ["搜索", "Search"], group: ["分组", "Group by"], swimlane: ["泳道", "Swimlanes"], order: ["排序", "Order by"], fields: ["字段", "Fields"], levels: ["子任务缩进", "Subtask levels"],
  done: ["已完成的", "Finished ones"], showCanceled: ["已取消的", "Canceled ones"], showArchived: ["已归档的", "Archived ones"], checkboxes: ["笔记里的复选框", "Checkboxes of notes"], density: ["疏密", "Density"],
}
const joined = (all: readonly Words[]): Words => [all.map(one => one[0]).join("、"), all.map(one => one[1]).join(", ")]
const fieldName = (field: string): Words => field in taskKind.fields ? pair(taskKind.fields[field as keyof typeof taskKind.fields].name) : asWritten(field)

/** One choice of a view in words, such as "Layout: Columns". */
function choiceWords(board: Board, path: string, view: BoardView): Words {
  if (path.startsWith("filters/")) return filterWords(board, path.slice("filters/".length), view.filters?.[path.slice("filters/".length)])
  const field = path as Exclude<ViewField, "filters">, value = view[field], name = CHOICES[field]
  const said = value === undefined ? words.usual : field === "layout" ? pair(layouts[value as keyof typeof layouts] ?? board.guests.value?.find(one => one.data.layout === value)?.data.name ?? { zh: String(value), en: String(value) }) : field === "fields" ? view.fields!.length ? joined(view.fields!.map(fieldName)) : words.onlyTitle
    : field === "checkboxes" ? pair(checkboxChoices[value as keyof typeof checkboxChoices]) : field === "order" ? joined(view.order!.map(one => fieldName(one.field))) : field === "group" ? value === null ? words.off : fieldName(String(value)) : value === true || value === "all" ? words.on : value === false || value === 0 ? words.off : asWritten(String(value))
  return [`${name[0]}：${said[0]}`, `${name[1]}: ${said[1]}`]
}

/** Runs a change of a view and says what came of it, with the way back. */
async function change(board: Board, name: string, says: Words, run: () => Promise<Back | null>) {
  const { ground } = board.surface
  try {
    const back = await run()
    if (back) board.did(KEY, fill(says, { name }), back)
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    toast(ground, { key: KEY, text: error.code === "changed" ? fill(words.changedMeanwhile, { name }) : pair(error.says), tone: "warn" })
  }
}
const keep = (board: Board, row: Saved) => (from: From) => change(board, row.name, words.updated, () => board.opened.save(from.event))

const NameForm = component({
  id: "board-view-form", name: ["视图名称", "Name of a view"], purpose: ["给视图起名或改名，在团队中保存时决定是否共享。", "Names or renames a view and, when it is saved in a team, says whether to share it."],
  props: { board: s.own<Board>(), row: s.optional(s.own<Saved>()), view: s.own<BoardView>(), layer: s.own<HTMLElement>(), close: s.own<() => void>() }, words, role: "group", keys: [{ press: "Enter", does: ["保存", "Saves it"] }],
  states: { rest: ["输入名称", "Enter a name"], refused: ["名称不能用，或刚被别处改过", "The name can't be used, or was changed elsewhere"] },
}, ui => {
  const { board, row, view, layer, close } = ui.props.peek(), name = state(row?.name ?? ""), shared = state(false), problem = state<Words | null>(null), check = (value: string) => value.trim().length > NAME ? fill(words.long, { n: NAME }) : undefined
  let shown = row, busy = false
  const submit = async (event?: Event) => {
    const typed = name.peek().trim(), wrong = typed ? check(typed) : words.unnamed
    if (busy || wrong) { problem.value = wrong ?? null; return }
    busy = true
    try {
      if (shown) {
        const now = [...board.opened.all.peek().own, ...board.opened.all.peek().shared].find(one => one.view === shown!.view) ?? shown
        if (now.$.revision !== shown.$.revision) { problem.value = now.name !== shown.name ? fill(words.renamedMeanwhile, { name: now.name }) : words.changedToo; shown = now; return }
        const back = await board.opened.rename(shown, typed, event)
        close()
        board.did(KEY, fill(words.renamed, { name: typed }), back)
      } else {
        const back = await board.opened.create(typed, view, shared.peek(), event)
        close()
        board.did(KEY, fill(words.saved, { name: typed }), back)
      }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      problem.value = pair(error.says)
    } finally { busy = false }
  }
  ui.life.on(layer, "keydown", event => {
    if (event.isComposing || event.key !== "Enter" || !(event.target as Element | null)?.closest("input[type='text']")) return
    event.preventDefault()
    event.stopPropagation()
    void submit(event)
  })
  return () => [
    h(PlainField, { label: words.name, placeholder: words.example, value: name, kind: "words", first: true, validate: check }),
    !row && !board.alone && h(Checkbox, { label: words.share, note: words.shareNote, checked: shared }),
    problem.value && h(AlertBar, { tone: "crit", text: problem.value }),
    h(ActionRow, { label: words.actions, end: [h(Button, { key: "cancel", label: words.cancel, onPress: close }), h(Button, { key: "save", label: row ? words.renameAct : words.save, tone: "main", onPress: (from: From) => submit(from.event) })] }),
  ]
})
const naming = (board: Board, view: BoardView, row?: Saved) => ({ ground, life }: From) => openDialog(ground, life, {
  key: row ? `${KEY}:${row.view}` : KEY, title: row ? words.renameTitle : words.saveTitle, width: "small", start: {}, draw: ({ layer }) => h(NameForm, { board, view, layer: layer.element, close: () => layer.close("done"), ...row && { row } }),
})

export const viewsLines = (board: Board): Line[] => {
  const { opened } = board, today = opened.today.value, { own, shared } = opened.all.value, row = today ? undefined : opened.saved.value, changed = opened.changed.value, mine = opened.mine.value, lines: Line[] = []
  const add = (id: string, label: Words, section: Line["section"], more: Omit<Line, "id" | "label" | "section" | "order">) => { lines.push({ id: `board.view.${id}`, label, section, order: lines.length + 1, ...more }) }
  const open = (start: string, label: Words, section: Line["section"], note?: Words) => add(start, label, section, { ...(today ? "today" : opened.start.value) === start && !(start === "all" && Object.keys(board.at.value).length) && { icon: "check" }, ...note && { note }, onPress: () => opened.select(start) })
  for (const { start, name } of builtins(board.stay.workspace.kind)) open(start, pair(name), "open")
  for (const one of own) open(one.view, asWritten(one.name), "change", board.alone ? undefined : words.onlyMe)
  for (const one of shared) open(one.view, asWritten(one.name), "talk", words.shared)
  if (row && changed && mine && !opened.clash.value) add("keep", words.keep, "share", { icon: "save", onPress: keep(board, row) })
  if (row && changed) add("reset", words.reset, "share", { icon: "rotate-ccw", onPress: () => opened.reset() })
  if (!today) add("save-as", row ? words.saveAs : words.saveView, "share", { icon: "bookmark-plus", onPress: naming(board, board.view.peek()) })
  const linkInput = (() => {
    if (today) return { start: "today" }
    const clean = stripSearch(board.view.peek())
    if (row) {
      const savedClean = stripSearch(viewOf(row)) ?? { layout: "list" }
      return !clean || changedBetween(savedClean, clean).size === 0 ? { start: row.view } : { view: clean }
    }
    const start = opened.start.value, built = builtins(board.stay.workspace.kind).find(one => one.start === start)
    return !clean || (built && changedBetween(built.view, clean).size === 0) ? { start } : { view: clean }
  })()
  if (board.stay.may(copyViewLink, linkInput).yes) add("copy-link", words.copyLink, "share", {
    icon: "link",
    onPress: ({ event }: From) => {
      void Promise.resolve(board.copyLink(linkInput, event)).catch(error => {
        if (error instanceof Refusal) toast(board.surface.ground, { key: "board.copy-link", text: pair(error.says), tone: "warn" })
        else board.surface.ground.host.report(error)
      })
    },
  })
  if (row && mine) {
    add("rename", words.rename, "other", { icon: "pencil", onPress: naming(board, board.view.peek(), row) })
    add("delete", words.delete, "danger", { icon: "trash-2", onPress: ({ event }: From) => change(board, row.name, words.deleted, () => opened.delete(row, event)) })
  }
  return [...lines, ...belongsLines(board)]
}

export const viewBeside = (board: Board): Words | undefined => {
  const { opened } = board
  if (opened.today.value) return undefined
  const row = opened.saved.value
  if (!row) return undefined
  if (opened.changed.value) for (const path of changedBetween(viewOf(row), board.view.value)) if (path !== "search") return undefined
  return board.alone ? words.asSaved : "shared" in row && row.shared ? words.sharedShort : words.onlyMeShort
}

export const phoneInboxLine = (board: Board): Line | null => {
  const waiting = board.inboxWaiting.value
  if (!board.phone.value || waiting <= 0) return null
  return {
    id: "board.inbox",
    icon: "inbox",
    section: "open",
    order: 0,
    label: waiting === 1 ? words.oneWaits : fill(words.manyWait, { n: waiting }),
    onPress: () => board.openInbox(),
  }
}

export const ViewNews = component({
  id: "board-view-news", name: ["视图的情况", "State of the view"], purpose: ["在已保存视图被自己或别人修改、或者不在了时，给出提示与出路。", "Shows an alert bar with ways out when a saved view is gone, changed, or clashed."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["平时无提示", "Quiet at rest"], changed: ["已修改", "Changed"], clash: ["双方都改了同一项", "Both have changed the same"], gone: ["视图不在了", "The view is gone"] },
}, ui => ({ board }) => {
  const { opened } = board, gone = opened.gone.value, clash = opened.clash.value, row = opened.saved.value, close: Exit = { label: words.dismiss, onPress: () => { opened.gone.value = null } }
  if (gone) return h(AlertBar, { tone: "warn", text: words.gone, exits: gone.draft ? [{ label: words.draft, onPress: naming(board, gone.draft) }, close] : [close] })
  if (opened.today.value) {
    if (board.phone.value) return null
    const waiting = board.inboxWaiting.value, above = ui.ground.places?.value.some(({ count }) => count !== undefined)
    if (waiting <= 0 || above) return null
    return h(ActionRow, { label: words.inbox }, h(Button, { key: "inbox", icon: "inbox", label: waiting === 1 ? words.oneWaits : fill(words.manyWait, { n: waiting }), onPress: () => board.openInbox() }))
  }
  if (!row || !opened.changed.value) return null
  if (clash) {
    const stamp = clash.wrote ?? (clash.by ? { by: clash.by } : null), by = authorOf(stamp), named = stamp && by ? board.author(stamp) : null, who = named && !named.you ? authorLabel(named) : null
    return h(AlertBar, {
      tone: "warn",
      text: fill(who ? words.clash : words.clashHere, { ...who && { who }, what: joined([...clash.paths].map(path => choiceWords(board, path, opened.seen()))) }),
      exits: [{ label: who ? words.theirs : words.saveds, onPress: () => opened.settle(true) }, { label: words.mine, onPress: () => opened.settle(false) }],
    })
  }
  const exits: readonly [Exit, Exit] = opened.mine.value
    ? [{ label: words.keepShort, onPress: keep(board, row) }, { label: words.resetShort, onPress: () => opened.reset() }]
    : [{ label: words.saveAs, onPress: (from: From) => naming(board, board.view.peek())(from) }, { label: words.resetShort, onPress: () => opened.reset() }]
  return h(AlertBar, { tone: "ink", text: words.changed, exits })
})

export function unsupportedLine({ view, guests }: Board) {
  const missing = unsupportedIn(view.value, guests.value?.map(one => one.data))
  return missing.length > 0 && sentence(fill(words.unsupported, { parts: joined(missing.map(pair)) }), {})
}
