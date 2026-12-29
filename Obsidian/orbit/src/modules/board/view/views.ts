import { createView, type BoardView } from "../../../contracts/board.ts"
import { Refusal, type Screen, type Stay } from "../../../kernel/index.ts"
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, component, confirm, fill, h, menu, openDialog, PlainField, s, sentence, state, toast,
  type From, type Line, type Opens, type Surface, type Words,
} from "../../../ui/index.ts"
import type { UnsupportedFeature } from "../views.ts"
import { pair, type Board } from "./board.ts"

const words = {
  views: ["视图", "Views"],
  onlyMe: ["仅自己可见", "Only for me"],
  shared: ["团队共享", "Shared"],
  teamFirst: ["团队首选", "Team’s first view"],
  sharedFirst: ["团队共享 · 团队首选", "Shared · Team’s first view"],
  changed: ["已修改", "Changed"],
  saveChanges: ["存入这个视图", "Keep in this view"],
  saveAs: ["另存为…", "Save as…"],
  saveView: ["保存视图…", "Save view…"],
  reset: ["恢复原样", "Go back to the saved one"],
  copyLink: ["复制视图链接", "Copy link"],
  rename: ["重命名…", "Rename…"],
  setFirst: ["设为团队首选", "Set as team’s first view"],
  unsetFirst: ["取消团队首选", "Remove as team’s first view"],
  deleteView: ["删除视图…", "Delete view…"],
  deleteTitle: ["删除视图“{name}”？", "Delete view “{name}”?"],
  deleteSays: ["只删除这种看法，里面的任务不变。", "Deletes this way of looking; the tasks in it stay."],
  deleteAct: ["删除视图", "Delete view"],
  saveDialogTitle: ["保存视图", "Save the view"],
  renameDialogTitle: ["重命名视图", "Rename the view"],
  nameLabel: ["视图名称", "View name"],
  namePlaceholder: ["例如：本周待办", "For example: This week"],
  shareLabel: ["让团队都看到", "Show it to everybody in the team"],
  shareNote: ["勾选后团队所有成员都能看到这个视图；不勾选则只保存在这台设备上。", "When checked, everybody in the team sees this view; otherwise it stays private on this device."],
  saveBtn: ["保存视图", "Save view"],
  renameBtn: ["重命名", "Rename"],
  cancel: ["取消", "Cancel"],
  actions: ["视图操作", "View actions"],
  missing: ["找不到这个视图，已显示全部任务。", "This view can’t be found; showing All tasks."],
  dismiss: ["知道了", "Dismiss"],
  unsupported: ["此版本暂不支持：{parts}，已按默认方式显示", "Not available yet: {parts}; shown without it"],
  saved: ["已保存视图“{name}”", "Saved view “{name}”"],
  unnamed: ["请写名称", "It needs a name"],
} as const satisfies Record<string, Words>

const SaveForm = component({
  id: "board-save-view-form",
  name: ["保存视图表单", "Save view form"],
  purpose: ["填写视图名称，在团队中决定是否共享。", "Enter a view name and, in a team, choose whether to share it."],
  props: {
    alone: s.flag(),
    hostEl: s.own<HTMLElement>(),
    initialName: s.text(),
    initialShared: s.flag(),
    submitLabel: s.words(),
    onSubmit: s.own<(name: string, shared: boolean, event?: Event) => Promise<void>>(),
    onCancel: s.own<() => void>(),
  },
  words,
  role: "group",
  keys: [{ press: "Enter", does: ["保存", "Save"] }],
  states: { rest: ["输入名称", "Enter a name"] },
}, ui => {
  const { initialName, initialShared, hostEl } = ui.props.peek()
  const name = state(initialName)
  const shared = state(initialShared)
  const problem = state<Words | null>(null)
  const busy = state(false)
  const submit = async (event?: Event) => {
    if (busy.peek()) return
    const trimmed = name.peek().trim()
    if (!trimmed) { problem.value = words.unnamed; return }
    busy.value = true
    problem.value = null
    try {
      await ui.props.peek().onSubmit(trimmed, shared.peek(), event)
    } catch (error) {
      problem.value = error instanceof Refusal ? pair(error.says) : [String(error), String(error)]
    } finally {
      busy.value = false
    }
  }
  ui.life.on(hostEl, "keydown", event => {
    if (event.isComposing || event.key !== "Enter") return
    const target = event.target as Element | null
    if (!target?.closest("input[type='text']")) return
    event.preventDefault()
    event.stopPropagation()
    void submit(event)
  })
  return ({ alone, submitLabel, onCancel }) => [
    h(PlainField, {
      label: words.nameLabel,
      placeholder: words.namePlaceholder,
      value: name,
      kind: "words",
      first: true,
    }),
    !alone && h(Checkbox, { label: words.shareLabel, note: words.shareNote, checked: shared }),
    problem.value && h(AlertBar, { tone: "crit", text: problem.value }),
    h(ActionRow, {
      label: words.actions,
      end: [
        h(Button, { key: "cancel", label: words.cancel, onPress: () => onCancel() }),
        h(Button, { key: "save", label: submitLabel, tone: "main", onPress: (from: From) => submit(from.event) }),
      ],
    }),
  ]
})

const RenameForm = component({
  id: "board-rename-view-form",
  name: ["重命名视图表单", "Rename view form"],
  purpose: ["修改已保存视图的名称。", "Rename a saved view."],
  props: {
    hostEl: s.own<HTMLElement>(),
    initialName: s.text(),
    onSubmit: s.own<(name: string, event?: Event) => Promise<void>>(),
    onCancel: s.own<() => void>(),
  },
  words,
  role: "group",
  keys: [{ press: "Enter", does: ["重命名", "Rename"] }],
  states: { rest: ["输入新名称", "Enter a new name"] },
}, ui => {
  const { initialName, hostEl } = ui.props.peek()
  const name = state(initialName)
  const problem = state<Words | null>(null)
  const busy = state(false)
  const submit = async (event?: Event) => {
    if (busy.peek()) return
    const trimmed = name.peek().trim()
    if (!trimmed) { problem.value = words.unnamed; return }
    busy.value = true
    problem.value = null
    try {
      await ui.props.peek().onSubmit(trimmed, event)
    } catch (error) {
      problem.value = error instanceof Refusal ? pair(error.says) : [String(error), String(error)]
    } finally {
      busy.value = false
    }
  }
  ui.life.on(hostEl, "keydown", event => {
    if (event.isComposing || event.key !== "Enter") return
    const target = event.target as Element | null
    if (!target?.closest("input[type='text']")) return
    event.preventDefault()
    event.stopPropagation()
    void submit(event)
  })
  return ({ onCancel }) => [
    h(PlainField, {
      label: words.nameLabel,
      placeholder: words.namePlaceholder,
      value: name,
      kind: "words",
      first: true,
    }),
    problem.value && h(AlertBar, { tone: "crit", text: problem.value }),
    h(ActionRow, {
      label: words.actions,
      end: [
        h(Button, { key: "cancel", label: words.cancel, onPress: () => onCancel() }),
        h(Button, { key: "rename", label: words.renameBtn, tone: "main", onPress: (from: From) => submit(from.event) }),
      ],
    }),
  ]
})

export function openSaveViewDialog(board: Board, from: From, initialShared = false) {
  openDialog(from.ground, from.life, {
    key: "board.save-view",
    title: words.saveDialogTitle,
    width: "small",
    start: {},
    draw: form => h(SaveForm, {
      alone: board.alone,
      hostEl: form.layer.element,
      initialName: "",
      initialShared: board.alone ? false : initialShared,
      submitLabel: words.saveBtn,
      onCancel: () => form.layer.close("closed"),
      onSubmit: async (name, shared, event) => {
        await board.createSavedView(name, shared, event)
        form.layer.close("done")
      },
    }),
  })
}

export function openRenameViewDialog(board: Board, from: From) {
  const active = board.activeSaved.peek()
  if (!active) return
  openDialog(from.ground, from.life, {
    key: `board.rename-view:${active.row.view}`,
    title: words.renameDialogTitle,
    width: "small",
    start: {},
    draw: form => h(RenameForm, {
      hostEl: form.layer.element,
      initialName: active.row.name,
      onCancel: () => form.layer.close("closed"),
      onSubmit: async (name, event) => {
        await board.renameActiveView(name, event)
        form.layer.close("done")
      },
    }),
  })
}

export function drawSaveDialog(surface: Surface<Screen, Stay>) {
  const { stay, screen, ground } = surface
  const alone = stay.workspace.kind === "solo"
  const input = (screen.input ?? {}) as { readonly name?: string; readonly of?: string; readonly view?: BoardView; readonly shared?: boolean }
  return () => h(SaveForm, {
    alone,
    hostEl: screen.el,
    initialName: input.name ?? "",
    initialShared: !alone && Boolean(input.shared),
    submitLabel: words.saveBtn,
    onCancel: () => screen.close(),
    onSubmit: async (name, shared, event) => {
      const press = screen.pressed(event)
      await stay.call(createView, { name, ...(input.of && { of: input.of }), view: input.view ?? { layout: "list" }, ...(!alone && { shared }) }, press ? { press } : {})
      toast(ground, { key: "board.view", text: fill(words.saved, { name }) })
      screen.close()
    },
  })
}

export function viewsMenu(board: Board): Opens {
  return menu(() => {
    const lines: Line[] = []
    const current = board.start.value
    const saved = board.savedViews.value
    const active = board.activeSaved.value
    const dirty = board.dirty.value
    const editable = board.canEditView.value
    let order = 0

    for (const one of board.builtins()) {
      lines.push({
        id: `board.view.builtin.${one.start}`,
        label: pair(one.name),
        ...(current === one.start && { icon: "check" }),
        section: "open",
        order: ++order,
        onPress: () => board.selectView(one.start),
      })
    }

    for (const row of saved.own) {
      lines.push({
        id: `board.view.own.${row.view}`,
        label: asWritten(row.name),
        ...(current === row.view && { icon: "check" }),
        ...(!board.alone && { note: words.onlyMe }),
        section: "change",
        order: ++order,
        onPress: () => board.selectView(row.view),
      })
    }

    if (!board.alone) {
      for (const row of saved.shared) {
        const isFirst = row.view === saved.first
        lines.push({
          id: `board.view.shared.${row.view}`,
          label: asWritten(row.name),
          ...(current === row.view && { icon: "check" }),
          note: isFirst ? words.sharedFirst : words.shared,
          section: "talk",
          order: ++order,
          onPress: () => board.selectView(row.view),
        })
      }
    }

    if (active && dirty && editable) {
      lines.push({
        id: "board.view.save-changes",
        label: words.saveChanges,
        icon: "save",
        section: "share",
        order: ++order,
        onPress: (from: From) => board.saveViewChanges(from.event),
      })
    }
    if (active && dirty) {
      lines.push({
        id: "board.view.reset",
        label: words.reset,
        icon: "rotate-ccw",
        section: "share",
        order: ++order,
        onPress: () => board.resetView(),
      })
    }
    lines.push({
      id: "board.view.save-as",
      label: active ? words.saveAs : words.saveView,
      icon: "bookmark-plus",
      section: "share",
      order: ++order,
      onPress: (from: From) => openSaveViewDialog(board, from),
    })
    lines.push({
      id: "board.view.copy-link",
      label: words.copyLink,
      icon: "link",
      section: "share",
      order: ++order,
      onPress: (from: From) => board.copyCurrentViewLink(from.event),
    })

    if (active && editable) {
      lines.push({
        id: "board.view.rename",
        label: words.rename,
        icon: "pencil",
        section: "other",
        order: ++order,
        onPress: (from: From) => openRenameViewDialog(board, from),
      })
      if (!board.alone && active.kind === "space" && active.row.shared) {
        const isFirst = active.row.view === saved.first
        lines.push({
          id: "board.view.first",
          label: isFirst ? words.unsetFirst : words.setFirst,
          icon: "star",
          section: "other",
          order: ++order,
          onPress: (from: From) => board.toggleFirstView(from.event),
        })
      }
      lines.push({
        id: "board.view.delete",
        label: words.deleteView,
        icon: "trash-2",
        section: "danger",
        order: ++order,
        onPress: confirm({
          title: fill(words.deleteTitle, { name: active.row.name }),
          says: words.deleteSays,
          act: { label: words.deleteAct, onPress: (from: From) => board.deleteActiveView(from.event) },
        }),
      })
    }

    return lines
  }, { label: words.views })
}

export const ViewHeading = component({
  id: "board-view-heading",
  name: ["视图标题", "View heading"],
  purpose: ["显示当前视图名称，按下打开视图列表和操作。", "Shows the current view name and opens the list of views and actions."],
  props: { board: s.own<Board>() },
  words,
  role: "none",
  keys: [{ press: "Enter", does: ["打开视图列表", "Opens the list of views"] }],
  states: { rest: ["当前视图", "Current view"] },
}, () => ({ board }) => h(Button, { label: board.activeName.value, icon: "chevron-down", onPress: viewsMenu(board) }))

export const ChangedStrip = component({
  id: "board-view-changed",
  name: ["视图已修改", "View changed"],
  purpose: ["已保存视图被修改后，提供存入、另存为或恢复原样。", "When a saved view is changed, offers keeping, saving a copy, or resetting."],
  props: { board: s.own<Board>() },
  words,
  role: "none",
  keys: [],
  states: { rest: ["已修改", "Changed"] },
}, () => ({ board }) => {
  if (!board.dirty.value) return null
  return h(ActionRow, { label: words.actions },
    sentence(words.changed, {}),
    board.canEditView.value && h(Button, { key: "keep", label: words.saveChanges, onPress: (from: From) => board.saveViewChanges(from.event) }),
    h(Button, { key: "save-as", label: words.saveAs, onPress: (from: From) => openSaveViewDialog(board, from) }),
    h(Button, { key: "reset", label: words.reset, onPress: () => board.resetView() }),
  )
})

export const MissingViewBar = component({
  id: "board-missing-view",
  name: ["视图不存在提示", "Missing view notice"],
  purpose: ["打开的视图已被删除或不存在时说明已显示全部任务。", "Explains that the requested view is gone and All tasks is shown."],
  props: { board: s.own<Board>() },
  words,
  role: "none",
  keys: [],
  states: { rest: ["找不到视图", "View not found"] },
}, () => ({ board }) => board.missingView.value ? h(AlertBar, {
  tone: "warn",
  text: words.missing,
  exits: [{ label: words.dismiss, onPress: () => { board.missingView.value = false } }],
}) : null)

export function unsupportedLine(items: readonly UnsupportedFeature[]) {
  if (!items.length) return null
  const parts: Words = [items.map(one => one.label.zh).join("、"), items.map(one => one.label.en).join(", ")]
  return sentence(fill(words.unsupported, { parts }), {})
}

export const viewBesideNote = (board: Board): Words | undefined => {
  if (board.alone) return undefined
  if (board.activeFirst.value) return words.teamFirst
  if (board.activeShared.value) return words.shared
  return undefined
}
