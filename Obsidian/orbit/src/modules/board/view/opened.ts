import { createView, deleteOwnView, deleteView, looks, ownViews, updateLook, updateView, views, type BoardView } from "../../../contracts/board.ts"
import { act, type Send } from "../../../contracts/detail.ts"
import type { ActId, By, Revision, Stamp, Stay, Json } from "../../../kernel/index.ts"
import { derived, state, type Life, type Live, type State } from "../../../ui/index.ts"
import { lookOf } from "../looks.ts"
import { changedBetween, mayChange, patchBetween, rebase, savedView, savedViews, startOf, taking, viewOf, type Saved, type ViewContext } from "../views.ts"

const SAVE_MS = 250, ALL: BoardView = { layout: "list" }
/** What both have changed; `base` is the view before either did, and stays until the person has decided, also over a restart. */
export interface Clash { readonly paths: ReadonlySet<string>; readonly by: By | undefined; readonly wrote?: Stamp | undefined; readonly base: BoardView }
/** How a change of a view is taken back: by its act, or on this device, where the kernel keeps none, by the opposite change. */
export type Back = ({ readonly act: ActId } | { readonly run: (event: Event) => PromiseLike<unknown> }) & { readonly after?: () => void }
export interface TabLook { readonly start: string; readonly changed: BoardView | null; readonly base: BoardView | null }
export interface TabKeep { readonly look?: unknown; keep?(look: Json): void }

function stripSearch(view: BoardView | null | undefined): BoardView | null {
  if (!view) return null
  const { search: _, ...rest } = view
  return Object.keys(rest).length ? rest : null
}
function readTabLook(raw: unknown): TabLook | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const { start, changed, base } = raw as Record<string, unknown>
  if (typeof start !== "string" || !start) return null
  return { start, changed: changed != null ? stripSearch(lookOf(changed)) : null, base: base != null ? stripSearch(lookOf(base)) : null }
}

/** Which view is open, what the person has changed in it, and what of that this device keeps. A visit through a link or an operation keeps nothing. */
export class Opened {
  readonly start: State<string>
  readonly today: State<boolean>
  readonly view: State<BoardView>
  readonly gone = state<{ readonly draft: BoardView | null } | null>(null)
  readonly clash = state<Clash | null>(null)
  readonly all: Live<ReturnType<typeof savedViews>>
  readonly saved: Live<Saved | undefined>
  readonly changed: Live<boolean>
  readonly mine: Live<boolean>
  readonly #stay: Stay
  readonly #life: Life
  readonly #context: ViewContext
  readonly #call: Send
  readonly #tab: TabKeep | null
  #seen: { readonly view: BoardView; readonly revision: Revision } | null = null
  #visit = false
  #waits: (() => void) | null = null
  #deleting: string | null = null
  #lastTab = ""

  constructor(stay: Stay, life: Life, call: Send, device: string, input: { readonly start?: string; readonly view?: BoardView; readonly person?: string } | undefined, tab?: TabKeep) {
    this.#stay = stay
    this.#life = life
    this.#call = call
    this.#tab = tab?.keep ? tab : null
    const context = this.#context = { workspace: stay.workspace.kind, me: stay.me, device }
    this.start = state("all")
    this.today = state(false)
    this.view = state(ALL)
    const turn = state(0), next = () => { turn.value = turn.peek() + 1 }
    life.own(stay.live(views, {}, next))
    if (context.workspace === "team") life.own(stay.live(ownViews, {}, next))
    this.all = derived(() => { turn.value; return savedViews(stay, context) })
    this.saved = derived(() => { turn.value; return savedView(stay, context, this.start.value) })
    this.changed = derived(() => { const row = this.saved.value; return row !== undefined && changedBetween(viewOf(row), this.view.value).size > 0 })
    this.mine = derived(() => { const row = this.saved.value; return row !== undefined && mayChange(row, stay.by, context) })
    this.#visit = input?.start !== undefined || input?.view !== undefined || input?.person !== undefined
    if (this.#visit) this.#show(startOf(stay, context, input!))
    else this.#restore(readTabLook(tab?.look))
    life.effect(() => { const row = this.saved.value; this.#follow(row) })
    let first = true
    life.effect(() => {
      this.view.value
      this.start.value
      this.today.value
      this.clash.value
      if (this.#visit) { first = false; return }
      if (this.#tab) { this.#keepTab(); return }
      if (first) { first = false; return }
      this.#waits ??= life.after(SAVE_MS, () => void this.keep())
    })
    stay.leaving(() => this.keep())
  }

  #show(found: ReturnType<typeof startOf>, [draft, base]: readonly BoardView[] = []) {
    if (!found) {
      this.gone.value = { draft: draft && changedBetween(base ?? ALL, draft).size ? draft : null }
      draft = undefined
    }
    const { start, view, saved } = found ?? { start: "all", view: ALL }, today = view.layout === "today"
    this.#seen = saved && !today ? { view: viewOf(saved), revision: saved.$.revision } : null
    this.clash.value = null
    this.start.value = today ? "all" : start
    this.today.value = today
    this.view.value = today ? { ...view, ...draft, layout: "list" } : draft && saved ? this.#over(base ?? view, draft, saved) : { ...view, ...draft }
  }
  #restore(tab: TabLook | null) {
    if (!tab) { this.#return(); return }
    if (tab.start === "today") {
      this.#show(startOf(this.#stay, this.#context, { start: "all" }))
      this.today.value = true
      return
    }
    const draft = tab.changed ? [tab.changed.layout === "today" || !tab.changed.layout ? { ...tab.changed, layout: "list" } : tab.changed, ...tab.base ? [tab.base] : []] : []
    this.#show(startOf(this.#stay, this.#context, { start: tab.start }), draft)
  }
  /** As it was left: the view that was open last, with what was changed in it. */
  #return() {
    const opened = this.#stay.get(looks, this.#stay.me)?.opened ?? null, before = lookOf(this.#stay.get(looks, `${this.#stay.me}/all`)?.changed), start = opened === null || opened === "today" ? "all" : opened
    this.#show(startOf(this.#stay, this.#context, { start }), this.#draft(start))
    this.today.value = opened === "today" || opened === null && (before.layout ?? "today") === "today"
  }
  #draft(start: string): readonly BoardView[] {
    const look = this.#stay.get(looks, `${this.#stay.me}/${start}`), draft = lookOf(look?.changed)
    if (!Object.keys(draft).length) return []
    return [draft.layout === "today" || !draft.layout ? { ...draft, layout: "list" } : draft, ...look?.base ? [lookOf(look.base)] : []]
  }
  #over(base: BoardView, mine: BoardView, row: Saved): BoardView {
    const now = viewOf(row), { view, clash } = rebase(base, mine, now), before = this.clash.peek(), paths = new Set([...before?.paths ?? [], ...clash].filter(path => changedBetween(view, now).has(path)))
    this.clash.value = paths.size ? { paths, by: clash.size ? row.$.last.by : before?.by, wrote: clash.size ? row.$.last : before?.wrote, base: taking(now, paths, before ? taking(base, before.paths, before.base) : base) } : null
    this.#seen = { view: now, revision: row.$.revision }
    return view
  }
  /** What somebody else changes comes in beside my own changes; where both of us changed the same, the person decides. */
  #follow(row: Saved | undefined) {
    const start = this.start.peek(), seen = this.#seen
    if (!seen || this.#deleting === start) return
    if (!row) {
      const view = this.view.peek(), draft = changedBetween(seen.view, view).size ? view : null
      this.#leave({ draft })
    } else if (row.$.revision !== seen.revision) this.view.value = this.#over(seen.view, this.view.peek(), row)
  }
  /** From a view that is gone to All tasks as it is; nothing more is kept of the dead one. */
  #leave(gone: { readonly draft: BoardView | null } | null) {
    this.#waits?.()
    this.#waits = null
    this.#show(startOf(this.#stay, this.#context, {}))
    this.gone.value = gone
  }
  #tabSnapshot(): TabLook {
    if (this.today.peek()) return { start: "today", changed: null, base: null }
    const start = this.start.peek(), row = this.saved.peek(), clean = stripSearch(this.view.peek())
    if (row) {
      const savedClean = stripSearch(viewOf(row)) ?? ALL
      if (!clean || changedBetween(savedClean, clean).size === 0) return { start, changed: null, base: null }
      return { start, changed: clean, base: stripSearch(this.clash.peek()?.base ?? this.#seen?.view ?? null) }
    }
    return { start, changed: clean, base: null }
  }
  #keepTab() {
    if (!this.#tab?.keep || this.#visit) return
    const next = this.#tabSnapshot(), encoded = JSON.stringify(next)
    if (encoded === this.#lastTab) return
    this.#lastTab = encoded
    this.#tab.keep(next as unknown as Json)
  }
  /** Writes down now what would be written in a moment; whoever closes the board waits for it. */
  async keep(): Promise<void> {
    if (this.#tab) { this.#keepTab(); return }
    if (!this.#waits) return
    this.#waits()
    this.#waits = null
    const start = this.start.peek(), row = this.saved.peek(), kept = row && !this.changed.peek() ? { changed: null, base: null } : { changed: this.view.peek(), base: row ? this.clash.peek()?.base ?? this.#seen?.view ?? null : null }
    await Promise.all([this.#stay.call(updateLook, { opened: this.today.peek() ? "today" : start }), this.#stay.call(updateLook, { start, ...kept })])
  }
  #forget(start: string) {
    if (this.#tab) return Promise.resolve()
    return this.#stay.call(updateLook, { start, changed: null, base: null })
  }

  select(start: string) {
    void this.keep()
    this.#visit = false
    this.gone.value = null
    if (start === "today") { this.today.value = true; return }
    this.#show(startOf(this.#stay, this.#context, { start }), !this.#tab && start.startsWith("view:") ? this.#draft(start) : [])
  }
  reset() {
    const row = this.saved.peek()
    this.clash.value = null
    if (row) this.view.value = viewOf(row)
  }
  get visit(): boolean { return this.#visit }
  /** The saved view as this board has last seen it. */
  seen(): BoardView { return this.#seen?.view ?? ALL }
  /** Settles what both have changed: theirs is taken over, or mine stays and is written when the person keeps the view. */
  settle(theirs: boolean) {
    const clash = this.clash.peek(), seen = this.#seen
    this.clash.value = null
    if (theirs && clash && seen) this.view.value = taking(this.view.peek(), clash.paths, seen.view)
  }

  async create(name: string, view: BoardView, shared: boolean, event?: Event): Promise<Back> {
    const from = this.start.peek(), shown = view === this.view.peek(), moves = !this.#visit && this.changed.peek() && shown
    const { out: { view: key } } = await this.#call({ by: createView, input: { name, view, ...this.#context.workspace === "team" && { shared } } }, event)
    this.select(key)
    if (moves) await this.#forget(from)
    const row = this.saved.peek()!
    return { run: async event => {
      const open = this.start.peek() === key
      await this.delete(row, event)
      if (!open) return
      this.select(from)
      if (shown) this.view.value = view; else this.gone.value = { draft: view }
    } }
  }
  /** Writes only what I changed, over the revision that I have before me. */
  async save(event?: Event): Promise<Back | null> {
    const row = this.saved.peek(), seen = this.#seen
    if (!row || !seen || this.clash.peek()) return null
    const before = seen.view, after = this.view.peek(), { act: done } = await this.#call(act(updateView, { view: row.view, ...patchBetween(before, after) }, [seen.revision]), event)
    return this.#back(row, done, patchBetween(after, before))
  }
  async rename(row: Saved, name: string, event?: Event): Promise<Back> {
    const { act: done } = await this.#call(act(updateView, { view: row.view, name }, [row.$.revision]), event)
    return this.#back(row, done, { name: row.name })
  }
  async delete(row: Saved, event?: Event): Promise<Back> {
    const draft = this.start.peek() === row.view && this.changed.peek() ? this.view.peek() : null
    this.#deleting = row.view
    try {
      const { act: done } = await this.#call(act("owner" in row ? deleteOwnView : deleteView, { view: row.view }, [row.$.revision]), event)
      if (this.start.peek() === row.view) {
        this.#leave(draft && { draft })
      }
      void this.#forget(row.view)
      return done && !("owner" in row) ? { act: done, after: () => this.select(row.view) } : { run: event => this.create(row.name, viewOf(row), false, event) }
    } finally {
      this.#deleting = null
      this.#follow(this.saved.peek())
    }
  }
  /** Without an act in the kernel the opposite change goes over exactly the revision that this one has left. */
  #back(row: Saved, done: ActId | null | undefined, opposite: object): Back {
    const left = savedView(this.#stay, this.#context, row.view)?.$.revision ?? row.$.revision
    return done && !("owner" in row) ? { act: done } : { run: event => this.#call(act(updateView, { view: row.view, ...opposite }, [left]), event) }
  }
}
