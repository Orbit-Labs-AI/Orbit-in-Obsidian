import { watchPoint } from "../../shared/points.ts"
import { oldViews } from "./old.ts"
import { boardLink, boardMain, boardModule, kinds, listBoard, looks, oldViewWriter, ownViews, refusals, views } from "../../contracts/board.ts"
import { clipboard } from "../../contracts/services.ts"
import { identityReads, type IdentityReads } from "../../contracts/identity.ts"
import { deletedPlaces, tasks as taskRecords, TieSources, type DeletedPlace } from "../../contracts/task.ts"
import { implement, Refusal, type Eye, type Json, type Of } from "../../kernel/index.ts"
import { screens } from "../../ui/host.ts"
import { linkAddress, mount, toast, type Words } from "../../ui/index.ts"
import { openTasks } from "./card.ts"
import { tasksKindCode } from "./blocks.ts"
import { drawKindBoard, type KindEntry } from "./kind.ts"
import { listBoardRows } from "./list.ts"
import { forWorkspace } from "./looks.ts"
import { runCreateMemberNote } from "./member-note.ts"
import { callsOf } from "./moves.ts"
import { BoardCache } from "./cache.ts"
import { createSavedView, deleteSavedView, listViewsOf, ofTasks, updateSavedView, viewLinkInput } from "./views.ts"
import { draw } from "./view/screen.ts"

const words = { offered: ["Agent 想给你看看板", "Your agent wants to show you the board"], show: ["打开看板", "Open the board"], copied: ["已复制视图链接", "View link copied"] } as const satisfies Record<string, Words>

export default implement(boardModule, context => {
  const ties = new TieSources(context)
  const cache = new BoardCache(context, ties, context.me)
  context.defer(() => cache.dispose())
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
  const read = async (eye: Eye, input: Of<typeof listBoard.input>) => listBoardRows(eye, { ...info(), now: context.now(), ties, places: await deleted(), kinds: kindsNow }, input)
  return {
    operations: {
      copyViewLink: {
        async run(input, turn) {
          const payload = viewLinkInput(turn, info(), input, knownKinds())
          const link = linkAddress(boardLink, payload, context.workspace.name)
          if (!turn.by.agent) {
            await context.use(clipboard).write({ text: link })
            const here = context.has(screens) ? context.use(screens).here : undefined
            if (here?.host) toast(here, { key: "board.copy-link", text: words.copied })
          }
          return { link }
        },
      },
      async openBoard(input, { by }) {
        ofTasks(input.of, knownKinds())
        const { person, ...rest } = input
        const base = context.workspace.kind === "team" && person !== undefined ? { ...rest, person } : rest
        const shown = base.view ? { ...base, view: forWorkspace(base.view, context.workspace.kind) } : base
        const ui = context.use(screens), open = () => ui.open(boardMain, shown as unknown as Json)
        if (!by.agent) { await open(); return { shown: "here" } }
        toast(ui.here, { key: "board.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true })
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
      updateLook(tx, { start, ...look }) {
        const place = start === undefined ? tx.by.person : `${tx.by.person}/${start}`, patch = look as { opened?: string | null; changed?: Json; base?: Json }
        if (tx.get(looks, place)) tx.change(looks, place, patch)
        else tx.create(looks, { opened: null, changed: null, base: null, ...patch }, { key: place })
      },
      importTeamViews: oldViewWriter.take, importSoloViews: oldViewWriter.take,
      createView(tx, input) {
        return createSavedView(tx, info(), input, knownKinds())
      },
      updateView(tx, input) {
        return updateSavedView(tx, info(), input)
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
      refreshBoard(_input, eye) {
        for (const _row of eye.all(taskRecords)) break
        cache.invalidate()
        return { refreshed: true, at: context.now() }
      },
      createMemberNote: {
        async run(input, eye) {
          return runCreateMemberNote(context, input, eye)
        },
      },
    },
    gives: {
      "board.card": openTasks(async (eye, view) => (await read(eye, { view, limit: 1 })).count, context.workspace.kind === "solo"),
      "board.tasks-block": tasksKindCode,
      "board.old-views": oldViews,
      "board.main": (screen, stay) => { mount(screen, stay, surface => draw(surface, context.device, context.use(screens), cache, () => context.now())) },
      "board.page-of": (of: string) => (screen, stay) => { mount(screen, stay, surface => drawKindBoard(surface, of, undefined, context.device, undefined, () => context.now())) },
    },
  }
})
