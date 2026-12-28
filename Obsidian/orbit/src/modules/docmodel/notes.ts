import type { By, Caller, Pane, PageNow } from "../../kernel/index.ts"
import { find, idOf, Moves, placeOf, read, spanOf, spotOf } from "../../shared/markdown/place.ts"
import type { Place, Spot, Step, Version } from "../../shared/markdown/place.ts"
import { parse, reparse } from "../../shared/markdown/parser.ts"
import { cellByColumn } from "../../shared/markdown/table.ts"
import { FileText } from "../../shared/markdown/text.ts"
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts"
import { byWhole, hash, isUnit, unitsOf, wholeOf } from "../../shared/markdown/units.ts"
import { asMirror, asOneStep, editsSince, lastEdit, type Edited } from "../../ui/note-layer/index.ts"
import { fileWith, minimalChange } from "./diff.ts"
import { Draft } from "./draft.ts"
import type { DraftRequest } from "./draft.ts"
import { checked, plan } from "./patch.ts"
import type { Plan, PrepareRaw } from "./patch.ts"
import { asCandidates, asProven, HERE, proveById, proveFollow, proveInSource } from "./prove.ts"
import type { Host, Intent, No, Patched, PatchRequest, Proven, Refused, Why, WriteRequest } from "./types.ts"

const digests = new WeakMap<MarkdownTree, string>()
/** The same for the same text, also after a restart. */
function digestOf(tree: MarkdownTree): string {
  let digest = digests.get(tree)
  if (!digest) digests.set(tree, (digest = hash(tree.text, 10)))
  return digest
}

const VERSIONS = 16, CHARACTERS = 8_000_000, EDITS = 10_000, TRIES = 8
/** What led from one version to the next. `isExact`: keys that somebody pressed; otherwise two texts were compared, which can take one of two equal blocks for the other. */
interface Way { readonly steps: Step[]; readonly isExact: boolean }
interface Link { readonly tree: MarkdownTree; readonly way: Way | null }
interface Live { path: string; tree: MarkdownTree; readonly past: Link[]; readonly marks: WeakMap<Pane, Edited>; readonly drafts: Set<Draft>; readonly told: WeakMap<MarkdownTree, Version>; readonly times: Map<string, number> }

type Made = Plan | { readonly refused: readonly Refused[] }
interface Job { readonly by: By; readonly module: string; readonly key?: string | undefined; readonly from?: Caller | undefined; readonly request: string; readonly quiet?: boolean; readonly dryRun?: boolean | undefined; readonly ends?: string }
interface Before { readonly intent: Intent }

const textOf = ({ raw, panes }: PageNow): string => panes[0]?.state.doc.toString() ?? new FileText(raw).text

/** Where a block can't be proven: what may be meant, equal words first. */
function unproven(tree: MarkdownTree, place: Place): Proven {
  const written = read(place), spots: Spot[] = [], seen = new Set<string>()
  const push = (spot: Spot) => {
    const { from, to } = spanOf(tree, spot), key = `${from}:${to}:${spot.section ? 1 : 0}:${spot.blocks[0].kind}`
    if (!seen.has(key)) { seen.add(key); spots.push(spot) }
  }
  if (written?.first?.key && !written.last && !written.wrap) {
    for (const unit of byWhole(tree).get(written.first.key) ?? []) {
      if (written.cell !== null) {
        const looked = cellByColumn(tree, unit.block, written.cell)
        if (looked.state === "ok") push(spotOf([looked.cell]))
        else if (looked.state === "duplicate") looked.cells.forEach(cell => push(spotOf([cell])))
      } else push(spotOf([unit.block]))
    }
  }
  const shown = find(tree, place)
  if ("at" in shown) push(shown.at)
  else if (shown.state === "unsure") shown.candidates.forEach(push)
  else if (shown.near) push(spotOf([shown.near]))
  return spots.length ? asProven({ state: "unsure", candidates: spots as [Spot, ...Spot[]] }) : asProven({ state: "gone", near: null })
}

/** The words of a block, if they stand only there, and those of the two beside it with how often they stand: whoever copies a table copies the neighbours of a row too. */
function standing(tree: MarkdownTree, spot: Spot): string | null {
  const { all, of } = unitsOf(tree), words = []
  for (const block of spot.blocks) for (const inner of tree.blocks(tree.locate(block).from, tree.locate(block).to)) {
    if (!isUnit(tree, inner)) continue
    const unit = of.get(inner)!, whole = wholeOf(tree, inner)
    if (byWhole(tree).get(whole)!.length > 1) return null
    words.push([-1, 0, 1].map(step => { const beside = all[unit.index + step], words = beside && wholeOf(tree, beside.block); return words ? [words, byWhole(tree).get(words)!.length] : null }))
  }
  return words.length ? JSON.stringify(words) : null
}

/** A comparison of two texts carries a block only if it stands unchanged between the same neighbours, its words nowhere else, and theirs as often as before; or by its `^id`. */
function carry(before: MarkdownTree, after: MarkdownTree, spot: Spot, { steps, isExact }: Way): Proven {
  const next = proveFollow(before, after, spot, new Moves(steps))
  if (isExact || !("at" in next) || next.by === "id") return next
  const id = spot.blocks.length === 1 ? idOf(before, spot.blocks[0]) : undefined, [named, more] = id ? after.named(id) : []
  if (named && !more && named === next.at.blocks[0] && before.named(id!).length === 1) return asProven({ ...next, by: "id" })
  const was = standing(before, spot)
  return next.state === "same" && was !== null && was === standing(after, next.at) ? next : asProven({ state: "unsure", candidates: [next.at] })
}

export class Notes {
  readonly #host: Host
  readonly #live = new Map<string, Live>()
  constructor(host: Host) { this.#host = host }
  /** Takes every answer that is not finished out of the editors. */
  end() { for (const { drafts } of this.#live.values()) for (const draft of [...drafts]) draft.drop() }

  #advance(live: Live, after: MarkdownTree, way: Way | null) {
    const { past, tree: before } = live, last = past.at(-1)
    if (last?.way?.isExact && way?.isExact && !live.told.has(before)) last.way.steps.push(...way.steps)
    else if (last || live.told.has(before)) past.push({ tree: before, way: way && { ...way, steps: [...way.steps] } })
    while (past.length > VERSIONS || past.reduce((sum, { tree }) => sum + tree.text.length, 0) > CHARACTERS || past.reduce((sum, { way }) => sum + (way?.steps.length ?? 0), 0) > EDITS) past.shift()
    live.tree = after
    for (const draft of live.drafts) draft.follow(before, after, way && new Moves(way.steps), spot => way && carry(before, after, spot, way))
  }

  /** Brings the tree to the text of the moment, through the edits that the editor has seen where it can. */
  #meet(path: string, now: PageNow): Live {
    const text = textOf(now), pane = now.panes[0]
    let live = this.#live.get(path)
    if (!live) this.#live.set(path, (live = { path, tree: parse(text), past: [], marks: new WeakMap(), drafts: new Set(), told: new WeakMap(), times: new Map() }))
    const mark = pane && live.marks.get(pane), edits = (mark && editsSince(now.panes, mark)) ?? []
    for (let i = 0; i < edits.length;) {
      const { isExact } = edits[i]!, steps = []
      while (i < edits.length && edits[i]!.isExact === isExact) steps.push(edits[i++]!.changes)
      const changes: Change[] = []
      steps.reduce((all, one) => all.compose(one)).iterChanges((from, to, _a, _b, insert) => changes.push({ from, to, insert: insert.toString() }))
      this.#advance(live, reparse(live.tree, changes), { steps, isExact })
    }
    if (live.tree.text !== text) this.#advance(live, reparse(live.tree, [minimalChange(live.tree.text, text)]), null)
    this.#mark(live, now.panes)
    return live
  }

  /**
   * The name of what a note is at this moment. A note that comes back to an old text gets a new name: between the two moments
   * equal blocks may have changed places, and whoever reads now must not be asked about then.
   */
  #version(live: Live): Version {
    let version = live.told.get(live.tree)
    if (!version) {
      const digest = digestOf(live.tree), time = (live.times.get(digest) ?? 0) + 1
      live.times.set(digest, time)
      live.told.set(live.tree, (version = (time > 1 ? `${digest}~${time}` : digest) as Version))
    }
    return version
  }

  #mark(live: Live, panes: readonly Pane[]) {
    for (const pane of panes) {
      const last = lastEdit(pane)
      if (!last || pane.state.doc.toString() !== live.tree.text) { live.marks.delete(pane); continue }
      last.before = null
      live.marks.set(pane, last)
    }
  }

  /** Once the text rests. */
  rested(path: string) {
    const live = this.#live.get(path), panes = this.#host.pages.panes(path)
    if (live && panes.length) this.#meet(path, { raw: "", panes })
  }
  renamed(from: string, to: string) {
    for (const [path, live] of [...this.#live]) if (path === from || path.startsWith(`${from}/`)) { this.#live.delete(path); live.path = to + path.slice(from.length); this.#live.set(live.path, live) }
  }

  /** Only every edit seen since the reading, or an `^id` that stands once, makes a place one that may be written. */
  #prove(live: Live, place: Place, since?: Version): Proven {
    const { past } = live, treeAt = (i: number) => past[i]?.tree ?? live.tree, at = since === undefined ? -1 : [...past, live].findIndex(({ tree }) => live.told.get(tree) === since)
    const start = at < 0 ? null : proveInSource(treeAt(at), place)
    if (!start || !("at" in start)) return start && at === past.length ? start : proveById(live.tree, place) ?? unproven(live.tree, place)
    const now = () => proveById(live.tree, place) ?? unproven(live.tree, placeOf(treeAt(at), HERE, start.at))
    let found = start
    for (let i = at; i < past.length;) {
      const from = i, way = past[i]!.way
      if (!way) return now()
      const steps = [...way.steps]
      for (i++; way.isExact && past[i]?.way?.isExact; i++) steps.push(...past[i]!.way!.steps)
      const next = carry(treeAt(from), treeAt(i), found.at, { steps, isExact: way.isExact })
      if (!("at" in next)) return i === past.length ? next : now()
      found = { ...next, state: found.state === "edited" ? "edited" : next.state }
    }
    return found
  }

  async #turn<T>(path: string, job: Pick<Job, "by" | "module">, work: (now: PageNow, live: Live) => { readonly write: string | null; then(saved: boolean): T }): Promise<T | No> {
    const { pages, signal, exists } = this.#host
    const answer = await pages.turn(path, { is: "orbit", by: job.by, module: job.module }, now => work(now, this.#meet(path, now)), signal)
    if (answer !== null) return answer
    const why: Why = signal.aborted ? "stopped" : pages.panes(path).length || exists(path) ? "busy" : "no-note"
    return { ok: false, version: null, refused: [{ edit: 0, why }] }
  }

  async now(path: string, by: By): Promise<{ readonly ok: true; readonly version: Version; readonly tree: MarkdownTree } | No> {
    return this.#turn(path, { by, module: "docmodel" }, (_, live) => ({ write: null, then: () => ({ ok: true as const, version: this.#version(live), tree: live.tree }) }))
  }
  told(path: string, version: Version): MarkdownTree | null {
    const live = this.#live.get(path)
    return live ? [live.tree, ...live.past.map(({ tree }) => tree)].find(tree => live.told.get(tree) === version) ?? null : null
  }
  /** Where a place is now, for reading: proven, or found by what it looks like. */
  where(path: string, place: Place, since?: Version): Spot | { readonly refused: Refused } {
    const live = this.#live.get(path)!, found = this.#prove(live, place, since)
    if ("at" in found) return found.at
    const shown = find(live.tree, place)
    if ("at" in shown) return shown.at
    return { refused: { edit: 0, why: found.state, ...(found.state === "unsure" && { candidates: asCandidates(live.tree, found.candidates) }) } }
  }

  async patch({ path, since, edits, by, key, from, dryRun }: PatchRequest): Promise<Patched> {
    return this.#write(path, { by, key, from, dryRun, module: "docmodel", request: hash(JSON.stringify(["patch", edits]), 10) },
      (live, prepareRaw) => plan(live.tree, edits, place => this.#prove(live, place, since), this.#host.guards(), prepareRaw))
  }
  /** For modules that work their changes out from the text of the moment. The same checks, except those of their own regions. */
  async write({ path, by, key, from, module, undo, make }: WriteRequest): Promise<Patched> {
    return this.#write(path, { by, key, from, module, quiet: undo === "none", request: hash(JSON.stringify(["write", module, undo]), 10) },
      ({ tree }, prepareRaw) => checked(tree, make(tree), this.#host.guards().filter(({ owner }) => owner !== module), prepareRaw))
  }

  /** Shows an answer beside its block while it grows. The same key gives the same answer. */
  async begin(request: DraftRequest): Promise<Draft | No> {
    const { path, at, since, where, key, by } = request, no = (version: Version | null, refused: Refused): No => ({ ok: false, version, refused: [refused] })
    const running = () => [...this.#live.values()].flatMap(({ path, drafts }) => [...drafts].map(draft => ({ path, draft }))).find(({ draft }) => draft.key === key)
    return this.#turn<Draft | No>(path, { by, module: "docmodel" }, (_, live) => {
      const { tree } = live, version = this.#version(live), stay = (answer: Draft | No) => ({ write: null, then: () => answer }), old = running()
      if (old) return stay(old.path === path ? old.draft : no(version, { edit: 0, why: "reused" }))
      const isAtEnd = !at.includes("/"), found = isAtEnd ? null : this.#prove(live, at, since)
      if (found && !("at" in found)) return stay(no(version, { edit: 0, why: found.state, ...(found.state === "unsure" && { candidates: asCandidates(tree, found.candidates) }) }))
      if (found && where === "instead" && found.state !== "same") return stay(no(version, { edit: 0, why: "changed", now: asCandidates(tree, [found.at])[0]! }))
      return { write: null, then: () => {
        const draft: Draft = new Draft(request, live.tree, found && found.at, {
          lost: this.#host.lost,
          panes: () => this.#host.pages.panes(live.path),
          candidates: (tree, place) => { const near = unproven(tree, place); return near.state === "unsure" ? asCandidates(tree, near.candidates) : [] },
          soon: draw => this.#host.soon(`draw:${key}`, draw),
          mount: (box, blocks, grown) => this.#host.mount(box, live.path, blocks, grown),
          left: () => { live.drafts.delete(draft) },
          write: async (_, text) => {
            const answer = await this.#write(live.path, { by, key, from: request.from, module: "docmodel", ends: key, request: hash(JSON.stringify(["answer", where]), 10) }, (now, prepareRaw) => draft.plan(now.tree, text, this.#host.guards(), prepareRaw))
            return answer.ok ? { path: live.path, version: answer.version, back: answer.back, saved: answer.saved, already: answer.already } : { version: answer.version, refused: answer.refused }
          },
        })
        live.drafts.add(draft)
        draft.show()
        return draft
      } }
    })
  }
  /** An editor has begun to show a note. */
  opened(pane: Pane) {
    for (const { path, drafts } of this.#live.values()) if (drafts.size && this.#host.pages.panes(path).includes(pane)) {
      this.rested(path)
      for (const draft of drafts) draft.show([pane])
    }
  }

  /**
   * Checks everything, notes on the disk which text comes from which, and only then writes, if the note still reads as it was checked.
   * After a crash the same key finds the text before (nothing was written) or after (it was); any other text can't tell, so nothing is written.
   */
  async #write(path: string, job: Job, make: (live: Live, prepareRaw: PrepareRaw) => Made): Promise<Patched> {
    const { intents, keyOf } = this.#host, { key, request } = job
    let mine: Intent | undefined, last: { readonly tree: MarkdownTree; readonly raw: string; readonly made: Made } | undefined
    for (let tries = 0; tries < TRIES; tries++) {
      const answer = await this.#turn<Patched | Before>(path, job, (now, live) => {
        const { tree } = live, was = digestOf(tree), at = this.#version(live), { panes, raw } = now
        const stay = (answer: Patched | Before) => ({ write: null, then: () => answer })
        const no = (...refused: Refused[]) => stay({ ok: false, version: at, refused })
        const stands = (back: Intent["back"]) => ({ write: panes.length ? raw : null, then: (saved: boolean): Patched => ({ ok: true, version: at, changes: [], back, saved, already: true }) })
        const old = mine || key === undefined ? undefined : intents.get(key)
        if (old) {
          const isSame = old.path === path || (old.file !== null && old.file === keyOf(path))
          if (old.request !== request || !isSame) return no({ edit: 0, why: "reused" })
          if (old.done || was === old.version) return stands(old.back)
          if (was !== old.was) return no({ edit: 0, why: "conflict" })
        }
        if (last?.tree !== tree || last.raw !== raw) last = { tree, raw, made: make(live, (changes, text) => fileWith(raw, tree.text, changes, text)) }
        const { made } = last
        if ("refused" in made) return no(...made.refused)
        const { changes, moves, after, back } = made, version = digestOf(after)
        if (after.text === tree.text) return stands([])
        if (job.dryRun) return stay({ ok: true, version: at, changes, back, saved: false, already: false })
        if (key !== undefined && (mine?.was !== was || mine.version !== version)) return stay({ intent: { path, file: keyOf(path), request, was, version, back, done: false } })
        panes.forEach((pane, i) => pane.dispatch(i || job.quiet ? asMirror(changes, job.ends) : asOneStep(changes, job.ends)))
        const advance = () => { this.#advance(live, after, { steps: [moves], isExact: true }); this.#mark(live, panes) }
        if (panes.length) advance()
        return { write: made.raw!, then: (saved): Patched => { if (!panes.length) advance(); return { ok: true, version: this.#version(live), changes, back, saved, already: false } } }
      })
      if (!("intent" in answer)) {
        if (answer.ok && mine && key !== undefined) await intents.set(key, { ...mine, done: true }, job.from)
        return answer
      }
      await intents.set(key!, (mine = answer.intent), job.from)
    }
    return { ok: false, version: null, refused: [{ edit: 0, why: "busy" }] }
  }
}
