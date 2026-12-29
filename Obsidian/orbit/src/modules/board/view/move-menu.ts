import { taskFields } from "../../../contracts/task.ts"
import { asWritten, fill, h, PickerList, popover, state, Toolbar, type From, type Moves, type Opens, type PickerOption, type Spot, type ToolbarAction, type Words } from "../../../ui/index.ts"
import { pair, type Board, type Row } from "./board.ts"
import { edit, steps } from "./change.ts"

const words = {
  move: ["移到…", "Move to…"], parent: ["父任务", "Parent"], place: ["位置", "Place"], agent: ["Agent", "Agent"],
  root: ["移到最上层", "Make top-level task"], before: ["放在“{title}”之前", "Before {title}"], after: ["放在“{title}”之后", "After {title}"],
  last: ["放到“{title}”末尾", "Last in {title}"],
  swimlane: ["泳道", "Swimlane"],
} as const satisfies Record<string, Words>

export function moveTargets(board: Board, row: Row, parent: boolean): readonly Row[] {
  return (board.shown.value?.rows ?? []).filter((one): one is Row =>
    one.kind === "item" && !one.context && one.id !== row.id && one.item.status !== "archived"
    && !(parent && !row.item.row.$.private && one.item.row.$.private)
  )
}

function choose(board: Board, row: Row, moves: Moves<Row>, parent: boolean): Opens {
  const label = parent ? words.parent : words.place, query = state("")
  return popover({ title: label, head: "heard", draw: close => {
    const targets = new Map<string, Spot>()
    const options = () => {
      const shown = board.shown.value, list: PickerOption[] = []
      targets.clear()
      const add = (id: string, label: Words, to: Spot) => { targets.set(id, to); list.push({ id, label }) }
      if (parent && row.item.parent) list.push({ id: "root", label: words.root })
      if (!parent) for (const head of shown?.groups ?? []) {
        const id = String(head.value ?? "")
        add("end:" + id, fill(words.last, { title: head.label }), { at: "group", id, end: true })
      }
      for (const one of moveTargets(board, row, parent)) {
        if (parent) add(one.key, asWritten(one.item.title), { at: "onto", id: one.key })
        else {
          const { title } = one.item
          add("before:" + one.key, fill(words.before, { title }), { at: "between", after: null, before: one.key })
          add("after:" + one.key, fill(words.after, { title }), { at: "between", before: null, after: one.key })
        }
      }
      return list
    }
    return h(PickerList, { spec: {
      label, options, kind: "generic", workspace: board.alone ? "personal" : "team", wakeableOnly: false,
      multiple: false, query, showSearch: true, inline: false, selectedIds: () => [], onClose: close,
      onSelect: (option, event) => {
        const to = targets.get(option.id)
        close()
        if (to) return moves.onMove(row, to, event)
        if (option.id === "root") return board.write(row.item, "parent", null, event)
      },
    } })
  } })
}

function chooseSwimlane(board: Board, row: Row, moves: Moves<Row>): Opens {
  const query = state("")
  return popover({ title: words.swimlane, head: "heard", draw: close => {
    const heads = board.shown.value?.swimlanes ?? []
    const groupId = String(row.group ?? "")
    const options = (): readonly PickerOption[] => heads.map(head => ({
      id: String(head.value ?? ""),
      label: asWritten(head.label),
    }))
    return h(PickerList, { spec: {
      label: words.swimlane, options, kind: "generic", workspace: board.alone ? "personal" : "team", wakeableOnly: false,
      multiple: false, query, showSearch: heads.length > 8, inline: false, selectedIds: () => [String(row.swimlane ?? "")], onClose: close,
      onSelect: (option, event) => {
        close()
        return moves.onMove(row, { at: "cell", id: groupId, band: option.id }, event)
      },
    } })
  } })
}

export function moveMenu(board: Board, row: Row, moves: Moves<Row>): Opens {
  const { key, item } = row
  return popover({ title: words.move, draw: close => {
    const choice = (id: string, label: Words, icon: string, open: Opens): ToolbarAction => ({
      id, label, icon, onPress: ({ event }: From) => { close(); return open(board.from(key, event)) },
    })
    const hasSwimlane = board.layout.peek() === "columns" && Boolean(board.asked.peek().swimlane)
    const actions = [
      choice("state", pair(taskFields.status), "circle-dot", steps(board, item)),
      choice("project", pair(taskFields.project), "folder", edit(board, item, "project")),
      ...board.people ? [choice("who", board.alone ? words.agent : pair(taskFields.assignees), "user", edit(board, item, "assignees"))] : [],
      ...hasSwimlane ? [choice("swimlane", words.swimlane, "rows-3", chooseSwimlane(board, row, moves))] : [],
      choice("parent", words.parent, "chevron-right", choose(board, row, moves, true)),
      choice("place", words.place, "arrow-down", choose(board, row, moves, false)),
    ]
    return h(Toolbar, { label: words.move, along: "column", edge: "start", words: "shown", actions })
  } })
}
