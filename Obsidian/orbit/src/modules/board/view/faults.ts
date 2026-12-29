import { createTask, statuses, taskFields, tasks as taskRecords, type Task, type TaskField } from "../../../contracts/task.ts"
import { same } from "../../../kernel/index.ts"
import { ActionRow, AlertBar, Button, component, fill, h, s, sentence, state, toast, type From, type Words } from "../../../ui/index.ts"
import type { Item } from "../tasks.ts"
import { namesOf, type Board } from "./board.ts"

const words = {
  one: ["1 项需要处理", "1 entry needs attention"],
  many: ["{n} 项需要处理", "{n} entries need attention"],
  show: ["查看", "Show"],
  hide: ["收起", "Hide"],
  faults: ["需要处理的数据", "Entries that need attention"],
  circle: ["“{a}”和“{b}”互相放到了对方下面", "“{a}” and “{b}” were each put below the other"],
  selfCircle: ["“{a}”被放到了自己下面", "“{a}” was put below itself"],
  doubleId: ["“{title}”有两份重复编号", "“{title}” appears twice with the same ID"],
  doubleIdTitle: ["“{a}”和“{b}”编号相同，以下内容不同：{fields}", "“{a}” and “{b}” have the same ID. Differences: {fields}."],
  doubleIdFields: ["“{title}”有两份重复编号（{fields}不同）", "“{title}” appears twice with the same ID ({fields} differ)"],
  doubleIdSame: ["“{title}”有两份内容相同的重复编号", "“{title}” appears twice with identical fields"],
  splitCopy: ["另建为独立任务", "Split into separate task"],
  splitDone: ["已将重复项“{title}”另建为独立任务", "Split duplicate “{title}” into its own task"],
  missingParent: ["“{title}”的上级任务不在这台设备上", "The parent of “{title}” isn’t on this device"],
  unreadable: ["“{title}”的{fields}无法读取", "Some fields of “{title}” ({fields}) can’t be read"],
  conflict: ["“{title}”的{fields}在两台设备上修改冲突", "“{title}” ({fields}) was changed differently on two devices"],
  unknownState: ["“{title}”的状态当前版本暂不支持", "The state of “{title}” isn’t supported by this version"],
  openTask: ["打开任务", "Open task"],
  stale: ["这个任务已修改或存在冲突，未创建副本。", "This task changed or has a conflict. No copy was made."],
  takeOut: ["移出上级任务", "Take out of its parent"],
  showNote: ["查看笔记", "Show the note"],
  updateOrbit: ["更新 Orbit", "Update Orbit"],
  updateSays: ["请更新 Orbit 到最新版本，以便查看并编辑这个状态。", "Update Orbit to the latest version to view and edit this state."],
  readOnly: ["看板目前只读：{why}", "The board is read-only: {why}"],
  settings: ["打开设置", "Open settings"],
  choose: ["打开“{title}”", "Open {title}"],
} as const satisfies Record<string, Words>

export interface FaultEntry {
  readonly key: string
  readonly kind: "read-only" | "duplicate-id" | "circle" | "unreadable" | "unknown-state" | "conflict" | "missing-parent"
  readonly text: Words
  readonly action?: { readonly label: Words; readonly onPress: (from: From) => unknown }
}

function openSource(board: Board, item: Item) {
  const file = item.row.home?.file ?? item.row.files[0]
  if (file) {
    const path = board.stay.nameOf(file)
    if (path && board.showNote(path)) return
  }
  return board.open(item)
}

function openUpdate(board: Board, from: From) {
  const settings = board.offeredAt("places").find(line => line.id === "config.places")
  if (settings) return settings.onPress(from)
  toast(board.surface.ground, { key: "board.update", text: words.updateSays })
}

export function collectFaults(board: Board): readonly FaultEntry[] {
  const tasks = board.tasks.value
  if (!tasks) return []
  const entries: FaultEntry[] = [], seen = new Set<string>()
  const add = (entry: FaultEntry) => {
    if (seen.has(entry.key)) return
    seen.add(entry.key)
    entries.push(entry)
  }

  const readOnly = board.readOnlyReason()
  if (readOnly) {
    const settings = board.offeredAt("places").find(line => line.id === "config.places")
    add({
      key: "read-only",
      kind: "read-only",
      text: fill(words.readOnly, { why: readOnly }),
      ...settings && { action: { label: words.settings, onPress: settings.onPress } },
    })
  }

  for (const issue of board.shown.value?.issues ?? []) {
    if (issue.kind !== "duplicate-id") continue
    const item = tasks.byKey.get(issue.id)
    if (!item) continue
    const copies = (board.rows.value ?? []).filter(row => row.key === issue.id)
    const [first, second] = copies
    const text = first && second ? describeDuplicate(first, second) : fill(words.doubleId, { title: item.title })
    const canSplit = second && !first?.$.private && !second.$.private && !readOnly && board.stay.may(createTask).yes
    add({
      key: `duplicate-id:${issue.id}`,
      kind: "duplicate-id",
      text,
      action: canSplit
        ? {
            label: words.splitCopy,
            onPress: async () => {
              const description = second.description.length ? await board.stay.text(taskRecords, second.key, "description") : null
              if (!board.rows.peek()?.includes(second) || description && (description.revision !== second.$.revision || description.clashes.length)) {
                toast(board.surface.ground, { key: `duplicate-id:${issue.id}`, text: words.stale, tone: "warn" })
                return
              }
              const { act } = await board.stay.call(createTask, {
                title: second.title, tags: second.tags, names: second.names, files: second.files,
                related: second.related, prerequisites: second.prerequisites,
                ...(description && { description: description.text }),
                ...(second.start && { start: second.start }),
                ...(second.estimate !== null && { estimate: second.estimate }),
                ...(second.editing && { editing: second.editing, editors: second.editors }),
                ...(second.status === "backlog" || second.status === "todo" || second.status === "in-progress" ? { status: second.status } : {}),
                priority: second.priority,
                due: second.due,
                ...(second.project ? { project: second.project } : {}),
              })
              if (act) board.did(`duplicate-id:${issue.id}`, fill(words.splitDone, { title: second.title }), { act })
            },
          }
        : { label: words.openTask, onPress: () => board.open(item) },
    })
  }

  for (const item of tasks.items) {
    if (!item.circle.length) continue
    const canBreak = board.mayField(item, "parent")
    if (item.circle.length === 1 && item.row.parent === item.key && canBreak) continue
    const key = `circle:${[...item.circle].sort().join("\n")}`
    const other = item.circle.length > 1 ? tasks.byKey.get(item.circle.find(id => id !== item.key)!) : undefined
    const text = other ? fill(words.circle, { a: item.title, b: other.title }) : fill(words.selfCircle, { a: item.title })
    add({
      key,
      kind: "circle",
      text,
      action: canBreak
        ? { label: words.takeOut, onPress: ({ event }: From) => board.write(item, "parent", null, event) }
        : { label: fill(words.choose, { title: item.title }), onPress: () => board.open(item) },
    })
  }

  for (const item of tasks.items) {
    const unknownStatus = !(item.row.status in statuses) || item.row.$.open.some(one => one.is === "unreadable" && one.field === "status")
    if (unknownStatus) {
      add({
        key: `unknown-state:${item.key}`,
        kind: "unknown-state",
        text: fill(words.unknownState, { title: item.title }),
        action: { label: words.updateOrbit, onPress: (from: From) => openUpdate(board, from) },
      })
    }
    const unreadable = item.row.$.open.flatMap(one => one.is === "unreadable" && one.field !== "status" ? [one.field.split("/", 1)[0]!] : [])
    if (unreadable.length) {
      add({
        key: `unreadable:${item.key}`,
        kind: "unreadable",
        text: fill(words.unreadable, { title: item.title, fields: namesOf(unreadable) }),
        action: { label: words.showNote, onPress: () => openSource(board, item) },
      })
    }
    const conflicts = item.row.$.open.flatMap(one => one.is === "other-value" ? [one.field.split("/", 1)[0]!] : [])
    if (conflicts.length) {
      add({
        key: `conflict:${item.key}`,
        kind: "conflict",
        text: fill(words.conflict, { title: item.title, fields: namesOf(conflicts) }),
        action: { label: fill(words.choose, { title: item.title }), onPress: () => board.open(item) },
      })
    }
  }

  for (const issue of board.shown.value?.issues ?? []) {
    if (issue.kind !== "missing-parent" && issue.kind !== "ambiguous-parent") continue
    const item = tasks.byKey.get(issue.id)
    if (!item) continue
    add({
      key: `${issue.kind}:${issue.id}`,
      kind: "missing-parent",
      text: fill(words.missingParent, { title: item.title }),
      action: { label: fill(words.choose, { title: item.title }), onPress: () => board.open(item) },
    })
  }

  return entries
}

function describeDuplicate(first: Task, second: Task): Words {
  const diff = (Object.keys(taskFields) as TaskField[]).filter(field => !same(first[field], second[field]))
  if (!diff.length) return fill(words.doubleIdSame, { title: first.title })
  const fields = namesOf(diff)
  return first.title === second.title
    ? fill(words.doubleIdFields, { title: first.title, fields })
    : fill(words.doubleIdTitle, { a: first.title, b: second.title, fields })
}

export function clearSelfParents(board: Board, cleared: Set<string>): void {
  const tasks = board.tasks.value
  if (!tasks) return
  for (const item of tasks.items) {
    if (item.circle.length === 1 && item.row.parent === item.key && board.mayField(item, "parent") && !cleared.has(item.key)) {
      cleared.add(item.key)
      void board.write(item, "parent", null)
    }
  }
}

export const Faults = component({
  id: "board-faults",
  name: ["需要处理的数据", "What needs attention"],
  purpose: ["把所有数据异常收成一行，展开后为每一项给出直接的处理方式。", "Collects all data faults into one line and opens with one way out for each."],
  props: { board: s.own<Board>() },
  words,
  role: "none",
  keys: [],
  states: { rest: ["收起为一行", "Collapsed to one line"], open: ["展开列出每一项", "Expanded with each entry"] },
}, ui => {
  const open = state(false), cleared = new Set<string>()
  ui.life.effect(() => { clearSelfParents(ui.props.value.board, cleared) })
  return ({ board }) => {
    const entries = collectFaults(board)
    if (!entries.length) {
      if (open.peek()) open.value = false
      return null
    }
    const summary = entries.length === 1 ? words.one : fill(words.many, { n: entries.length })
    return [
      h(AlertBar, {
        key: "summary",
        tone: "warn",
        text: summary,
        exits: [{ label: open.value ? words.hide : words.show, onPress: () => { open.value = !open.peek() } }],
      }),
      open.value && entries.map(entry => h(ActionRow, {
        key: entry.key,
        label: words.faults,
        ...entry.action && { end: [h(Button, { label: entry.action.label, onPress: entry.action.onPress })] },
      }, sentence(entry.text, {}))),
    ]
  }
})
