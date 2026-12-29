import { boardLink, boardMain, boardModule, looks, ownViews, refusals, views } from "../../contracts/board.ts"
import { clipboard } from "../../contracts/services.ts"
import { identityReads, type IdentityReads } from "../../contracts/identity.ts"
import { deletedPlaces, tasks as taskRecords, TieSources, type DeletedPlace } from "../../contracts/task.ts"
import { files, implement, Refusal, type Json } from "../../kernel/index.ts"
import { screens } from "../../ui/host.ts"
import { linkAddress, mount, toast, type Words } from "../../ui/index.ts"
import { placed } from "./belongs.ts"
import { listBoardRows } from "./list.ts"
import { forWorkspace } from "./looks.ts"
import { callsOf } from "./moves.ts"
import { BoardCache } from "./cache.ts"
import { noteFiles, placeAt } from "./notes.ts"
import { createSavedView, deleteSavedView, listViewsOf, ofTasks, updateSavedView, viewLinkInput } from "./views.ts"
import { draw } from "./view/screen.ts"

const words = { fresh: ["看板已是最新", "The board is up to date"], offered: ["Agent 想给你看看板", "Your agent wants to show you the board"], show: ["打开看板", "Open the board"], copied: ["已复制视图链接", "View link copied"] } as const satisfies Record<string, Words>

export default implement(boardModule, context => {
  const ties = new TieSources(context)
  const cache = new BoardCache(context, ties, context.me)
  context.defer(() => cache.dispose())
  let identityNow: IdentityReads | undefined
  const stopIdentity = context.items(identityReads, items => {
    const item = items[0]
    if (!item) { identityNow = undefined; return }
    if (item.code) { identityNow = item.code; return }
    void item.load().then(code => { if (!context.signal.aborted) identityNow = code }, () => {})
  })
  context.defer(stopIdentity)
  const info = () => ({ workspace: context.workspace.kind, me: context.me, device: context.device, identity: identityNow, say: (name: { readonly zh: string; readonly en: string }) => context.say(name) })
  /** Where the deleted tasks stood, once: only the module of the tasks reads them. What the caller may not see is left out by `Tasks`. */
  const deleted = async () => {
    const { promise, resolve, reject } = Promise.withResolvers<readonly DeletedPlace[]>(), stop = context.answer(deletedPlaces, {}, ({ places }) => resolve(places), reject)
    try { return await promise } finally { stop() }
  }
  return {
    operations: {
      copyViewLink: {
        async run(input, turn) {
          const payload = viewLinkInput(turn, info(), input)
          const link = linkAddress(boardLink, payload, context.workspace.name)
          if (!turn.by.agent) {
            await context.use(clipboard).write({ text: link })
            const here = context.has(screens) ? context.use(screens).here : undefined
            if (here?.host) toast(here, { key: "board.copy-link", text: words.copied })
          }
          return { link }
        },
      },
      async openBoard({ path, person, ...input }, eye) {
        ofTasks(input.of)
        const view = path === undefined ? input.view : placed(input.view ?? {}, placeAt(path, (await ties.ready(), noteFiles(ties.register, eye)), eye, context.has(files) ? context.use(files) : undefined))
        const shown = { ...input, ...view && { view: forWorkspace(view, context.workspace.kind) }, ...person !== undefined && context.workspace.kind === "team" && { person } }
        const ui = context.use(screens), open = () => ui.open(boardMain, shown as unknown as Json)
        if (!eye.by.agent) { await open(); return { shown: "here" } }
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
      async refreshBoard(_, eye) {
        await context.reread()
        if (!eye.by.agent && context.has(screens)) toast(context.use(screens).here, { key: "board.refresh", text: words.fresh })
        return { read: "again" }
      },
      updateLook(tx, { start, ...look }) {
        const place = start === undefined ? tx.by.person : `${tx.by.person}/${start}`, patch = look as { opened?: string | null; changed?: Json; base?: Json }
        if (tx.get(looks, place)) tx.change(looks, place, patch)
        else tx.create(looks, { opened: null, changed: null, base: null, ...patch }, { key: place })
      },
      createView(tx, input) {
        return createSavedView(tx, { ...info(), notes: noteFiles(ties.register, tx) }, input)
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
        ofTasks(input.of)
        return { views: listViewsOf(eye, info(), info().say) }
      },
      async listBoard(input, eye) {
        const [places] = await Promise.all([deleted(), ties.ready()])
        return listBoardRows(eye, { ...info(), now: context.now(), ties, places, notes: noteFiles(ties.register, eye) }, input)
      },
    },
    gives: {
      "board.main": (screen, stay) => { mount(screen, stay, surface => draw(surface, context.device, context.use(screens), cache)) },
    },
  }
})
