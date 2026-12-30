import { watchPoint } from "../../shared/points.ts"
import { oldViews } from "./old.ts"
import { boardLink, boardMain, boardModule, kinds, listBoard, looks, oldViewWriter, ownViews, refusals, views } from "../../contracts/board.ts"
import { clipboard } from "../../contracts/services.ts"
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts"
import { syncModule, syncNow, type CarrierState } from "../../contracts/sync.ts"
import { deletedPlaces, tasks as taskRecords, TieSources, type DeletedPlace } from "../../contracts/task.ts"
import { files, implement, Refusal, type Eye, type Json, type Of, type Speaker } from "../../kernel/index.ts"
import { screens } from "../../ui/host.ts"
import { fill, linkAddress, mount, pair, toast, type Words } from "../../ui/index.ts"
import { memberNote, openTasks } from "./card.ts"
import { placed } from "./belongs.ts"
import { tasksKindCode } from "./blocks.ts"
import { drawKindBoard, type KindEntry } from "./kind.ts"
import { listBoardRows } from "./list.ts"
import { forWorkspace } from "./looks.ts"
import { runCreateMemberNote } from "./member-note.ts"
import { callsOf } from "./moves.ts"
import { BoardCache } from "./cache.ts"
import { noteFiles, placeAt } from "./notes.ts"
import { createSavedView, deleteSavedView, listViewsOf, ofTasks, updateSavedView, viewLinkInput } from "./views.ts"
import { draw } from "./view/screen.ts"

const words = { fresh: ["看板已是最新", "The board is up to date"], unsynced: ["已重新读取这台设备的记录和笔记，未进行同步：{why}", "Reread the records and notes on this device. Sync did not run: {why}"], noSync: ["同步模块未启用", "the sync module is off"], offered: ["Agent 想给你看看板", "Your agent wants to show you the board"], show: ["打开看板", "Open the board"], copied: ["已复制视图链接", "View link copied"], omitted: ["已复制视图链接，未包含私有筛选条件", "View link copied without private filters"] } as const satisfies Record<string, Words>
const unsynced = {
  "not-set-up": ["同步未就绪", "Sync isn't ready"], working: ["同步还在进行", "Sync is still working"], offline: ["现在离线", "You are offline"],
  paused: ["同步已暂停", "Sync is paused"], stopped: ["同步已停止", "Sync has stopped"], failed: ["同步没有完成", "Sync didn't finish"],
} as const satisfies Record<Exclude<CarrierState["phase"], "settled">, Words>

export default implement(boardModule, context => {
  const ties = new TieSources(context)
  const cache = new BoardCache(context, ties, context.me)
  context.defer(() => cache.dispose())
  context.hear(identityChanged, () => { cache.bumpRights() })
  let identityNow: IdentityReads | undefined
  watchPoint(context, identityReads, code => { identityNow = code })
  let kindsNow = new Map<string, KindEntry>()
  const stopKinds = context.items(kinds, all => {
    const next = new Map<string, KindEntry>()
    for (const item of all) {
      if (item.code) next.set(item.data.of, { data: item.data, code: item.code })
      else void item.load().then(code => {
        const updated = new Map(kindsNow)
        updated.set(item.data.of, { data: item.data, code })
        kindsNow = updated
      }).catch(() => {})
    }
    kindsNow = next
  })
  context.defer(stopKinds)
  const knownKinds = () => new Set(kindsNow.keys())
  const info = () => ({ workspace: context.workspace.kind, me: context.me, device: context.device, identity: identityNow, say: (name: { readonly zh: string; readonly en: string }) => context.say(name) })
  /** Where the deleted tasks stood, once: only the module of the tasks reads them. What the caller may not see is left out by `Tasks`. */
  const deleted = async () => {
    const { promise, resolve, reject } = Promise.withResolvers<readonly DeletedPlace[]>(), stop = context.answer(deletedPlaces, {}, ({ places }) => resolve(places), reject)
    try { return await promise } finally { stop() }
  }
  const read = async (eye: Eye, input: Of<typeof listBoard.input>) => {
    const [places] = await Promise.all([deleted(), ties.ready()])
    return listBoardRows(eye, { ...info(), now: context.now(), ties, places, kinds: kindsNow }, input)
  }
  const syncOnce = async (turn: Eye & Speaker): Promise<Words | null> => {
    if (!context.isOn(syncModule)) return words.noSync
    const may = turn.may(syncNow)
    if (!may.yes) return pair(may.says)
    try {
      const { out } = await turn.call(syncNow, {})
      return out.phase === "settled" ? null : out.says ? pair(out.says) : unsynced[out.phase]
    } catch (error) {
      return error instanceof Refusal ? pair(error.says) : [String(error), String(error)]
    }
  }
  return {
    operations: {
      copyViewLink: {
        async run(input, turn) {
          await ties.ready()
          let omitted = false
          const payload = viewLinkInput(turn, { ...info(), notes: noteFiles(ties.register, turn), omitted: () => { omitted = true } }, input, knownKinds())
          const link = linkAddress(boardLink, payload, context.workspace.name)
          if (!turn.by.agent) {
            await context.use(clipboard).write({ text: link })
            const here = context.has(screens) ? context.use(screens).here : undefined
            if (here?.host) toast(here, { key: "board.copy-link", text: omitted ? words.omitted : words.copied })
          }
          return { link }
        },
      },
      async openBoard({ path, person, ...input }, eye) {
        ofTasks(input.of, knownKinds())
        const view = path === undefined ? input.view : placed(input.view ?? {}, placeAt(path, (await ties.ready(), noteFiles(ties.register, eye)), eye, context.has(files) ? context.use(files) : undefined))
        const shown = { ...input, ...view && { view: forWorkspace(view, context.workspace.kind) }, ...person !== undefined && context.workspace.kind === "team" && { person } }
        const ui = context.use(screens), open = () => ui.open(boardMain, shown as unknown as Json)
        if (!eye.by.agent) { await open(); return { shown: "here" } }
        toast(ui.here, { key: "board.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true, arrives: true })
        return { shown: "offered" }
      },
      moveCard(tx, { task, to }) {
        const row = tx.visible.get(taskRecords, task) ? tx.get(taskRecords, task) : undefined, refuse = (code: keyof typeof refusals, as: string = code): never => { throw new Refusal(as, refusals[code]) }
        if (to.status === "done") return refuse("person-only")
        if (!row) return refuse("missing-id", "missing")
        if (row.archived) return refuse("archived")
        const calls = callsOf({ key: task, status: row.status }, to)
        if (!calls.length) return refuse("no-change")
        for (const { by, input } of calls) tx.do(by, input)
        return { task }
      },
      refreshBoard: {
        async run(_, turn) {
          const why = await syncOnce(turn)
          await context.reread()
          cache.invalidate()
          if (!turn.by.agent && context.has(screens)) toast(context.use(screens).here, { key: "board.refresh", text: why === null ? words.fresh : fill(words.unsynced, { why }) })
          return { refreshed: true, at: context.now() }
        },
      },
      updateLook(tx, { start, ...look }) {
        const place = start === undefined ? tx.by.person : `${tx.by.person}/${start}`, patch = look as { opened?: string | null; changed?: Json; base?: Json }
        if (tx.get(looks, place)) tx.change(looks, place, patch)
        else tx.create(looks, { opened: null, changed: null, base: null, ...patch }, { key: place })
      },
      importTeamViews: oldViewWriter.take, importSoloViews: oldViewWriter.take,
      createView(tx, input) {
        return createSavedView(tx, { ...info(), notes: noteFiles(ties.register, tx) }, input, knownKinds())
      },
      updateView(tx, input) {
        return updateSavedView(tx, { ...info(), notes: noteFiles(ties.register, tx) }, input)
      },
      deleteView(tx, input) {
        return deleteSavedView(tx, info(), input, views)
      },
      deleteOwnView(tx, input) {
        return deleteSavedView(tx, info(), input, ownViews)
      },
      listViews(input, eye) {
        ofTasks(input.of, knownKinds())
        const of = input.of ?? "task"
        return { views: listViewsOf(eye, info(), info().say, of, kindsNow.get(of)?.data) }
      },
      listBoard: (input, eye) => read(eye, input),
      createMemberNote: {
        async run(input, eye) {
          const result = await runCreateMemberNote(context, input, eye)
          if (!eye.by.agent && context.has(screens)) {
            const ui = context.use(screens)
            toast(ui.here, {
              text: fill(["已新建笔记：{path}", "Created note: {path}"], { path: result.path }),
              action: { label: ["打开笔记", "Open note"], onPress: () => ui.notes.show(result.path) },
            })
          }
          return result
        },
      },
    },
    gives: {
      "board.card": openTasks(async (eye, view) => (await read(eye, { view, limit: 1 })).count, context.workspace.kind === "solo"),
      "board.member-note": memberNote,
      "board.tasks-block": tasksKindCode,
      "board.old-views": oldViews,
      "board.main": (screen, stay) => { mount(screen, stay, surface => draw(surface, context.device, context.use(screens), cache, () => context.now())) },
      "board.page-of": (of: string) => (screen, stay) => { mount(screen, stay, surface => drawKindBoard(surface, of, undefined, context.device, undefined, () => context.now())) },
    },
  }
})
