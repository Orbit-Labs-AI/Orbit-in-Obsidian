import { rawBackLimit, type NoteWritten } from "../../contracts/docmodel.ts"
import type { By, Pane, PageNow, PageWork } from "../../kernel/index.ts"
import { find, Moves, placeOf, read, spanOf, spotOf } from "../../shared/markdown/place.ts"
import type { Place, Spot, Step, Version } from "../../shared/markdown/place.ts"
import { parse, reparse } from "../../shared/markdown/parser.ts"
import { cellByColumn } from "../../shared/markdown/table.ts"
import { FileText } from "../../shared/markdown/text.ts"
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts"
import { byWhole, hash } from "../../shared/markdown/units.ts"
import { asMirror, asOneStep, editsSince, lastEdit, type Edited } from "../../ui/note-layer/index.ts"
import { fileWith, minimalChange } from "./diff.ts"
import { Draft } from "./draft.ts"
import type { DraftRequest } from "./draft.ts"
import { checked, editsOutside, plan } from "./patch.ts"
import type { Plan, PrepareRaw } from "./patch.ts"
import { asCandidates, asProven, HERE, proveById, proveFollow, proveInSource } from "./prove.ts"
import { asDoc, Standing } from "./standing.ts"
import type { CheckNote, CreateRequest, Host, Intent, No, Patched, PatchRequest, Proven, Refused, Why, WriteRequest, Yes } from "./types.ts"

const digests = new WeakMap<MarkdownTree, string>()
/** The same for the same text, also after a restart. */
function digestOf(tree: MarkdownTree): string {
  let digest = digests.get(tree)
  if (!digest) digests.set(tree, (digest = hash(tree.text, 10)))
  return digest
}

const RECENT = 64, VERSIONS = 16, CHARACTERS = 8_000_000, EDITS = 10_000, TRIES = 8
/** What led from one text to the next: every edit, or null if two texts were compared, which can take one of two equal blocks for the other. */
interface Link { readonly tree: MarkdownTree; readonly steps: Step[] | null; repaired?: MarkdownTree; undo?: { readonly after: string; readonly changes: readonly Change[] } }
interface Live { path: string; tree: MarkdownTree; readonly past: Link[]; readonly marks: WeakMap<Pane, Edited>; readonly drafts: Set<Draft>; readonly standing: Map<string, Standing>; readonly told: WeakMap<MarkdownTree, Version>; readonly times: Map<string, number> }

type Made = Plan | { readonly refused: readonly Refused[] }
interface Job { readonly rawBack?: readonly Change[] | undefined; readonly by: By; readonly check?: CheckNote | undefined; readonly module: string; readonly key?: string | undefined; readonly request: string; readonly quiet?: boolean; readonly dryRun?: boolean | undefined; readonly ends?: string; readonly life?: AbortSignal | undefined; ask?(before?: string, after?: string): void; askFor?(tree: MarkdownTree, changes: readonly Change[], at: Version): Refused | (() => void) | null }

export const asWritten = (path: string, { version, back, saved, already, wrote, kept }: Yes): NoteWritten => ({ path, version, back, saved, already, ...(wrote && { wrote }), ...(kept && { kept }) })
const characters = ({ tree, past }: Live) => past.reduce((sum, link) => sum + link.tree.text.length, tree.text.length)
function encodeBack(changes: readonly Change[]) {
  let size = 0
  for (const change of changes) {
    if (typeof change?.insert !== "string" || !Number.isInteger(change.from) || !Number.isInteger(change.to)) return null
    size += change.insert.length + 1
    if (size > rawBackLimit) return null
  }
  const encoded = JSON.stringify(changes)
  return encoded.length <= rawBackLimit ? encoded : null
}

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

export class Notes {
  readonly #host: Host
  readonly #live = new Map<string, Live>()
  readonly #work = new Map<string, Promise<unknown>>()
  readonly #using = new Map<string, number>()
  #evicted = 0
  constructor(host: Host) { this.#host = host }
  /** Takes every answer that is not finished out of the editors. */
  end() {
    for (const { drafts } of this.#live.values()) for (const draft of [...drafts]) draft.drop()
    this.#live.clear()
  }

  #recent(live: Live) {
    this.#live.delete(live.path)
    this.#live.set(live.path, live)
  }

  released() { this.#host.soon("trim-notes", () => this.#trim()) }

  #trim(recent?: string) {
    let size = 0
    for (const live of this.#live.values()) size += characters(live)
    for (const [path, live] of this.#live) {
      if (this.#live.size <= RECENT && size <= CHARACTERS) break
      if (path === recent || this.#using.has(path) || live.drafts.size || live.standing.size || this.#host.pages.panes(path).length) continue
      this.#live.delete(path)
      this.#evicted++
      size -= characters(live)
    }
  }

  async #usingNote<T>(path: string, run: () => Promise<T>) {
    this.#using.set(path, (this.#using.get(path) ?? 0) + 1)
    try { return await run() }
    finally {
      const left = this.#using.get(path)! - 1
      if (left) this.#using.set(path, left)
      else {
        this.#using.delete(path)
        this.#trim(path)
      }
    }
  }

  #advance(live: Live, after: MarkdownTree, steps: readonly Step[], isExact: boolean, answers: Edited["answers"] = []) {
    const { past, tree: before } = live, last = past.at(-1)
    if (live.told.has(before) || (last?.steps && !isExact)) past.push({ tree: before, steps: isExact ? [...steps] : null })
    else if (last?.steps) last.steps.push(...steps)
    while (past.length > VERSIONS || past.reduce((sum, { tree }) => sum + tree.text.length, 0) > CHARACTERS || past.reduce((sum, { steps }) => sum + (steps?.length ?? 0), 0) > EDITS) past.shift()
    live.tree = after
    for (const draft of live.drafts) draft.follow(before, after, new Moves(steps), isExact, answers)
  }

  /** Brings the tree to the text of the moment, through the edits that the editor has seen where it can. */
  #meet(path: string, now: PageNow): Live {
    const text = textOf(now), pane = now.panes[0]
    let live = this.#live.get(path)
    if (!live) this.#live.set(path, (live = { path, tree: parse(text), past: [], marks: new WeakMap(), drafts: new Set(), standing: new Map(), told: new WeakMap(), times: new Map() }))
    else this.#recent(live)
    const mark = pane && live.marks.get(pane), edits = (mark && editsSince(now.panes, mark)) ?? []
    for (const one of live.standing.values()) for (const { changes, doc } of edits) one.step(changes, doc)
    for (let i = 0; i < edits.length;) {
      const from = i, { isExact, answers } = edits[i++]!, changes: Change[] = []
      while (!answers.length && edits[i]?.isExact === isExact && !edits[i]!.answers.length) i++
      const steps = edits.slice(from, i).map(edit => edit.changes)
      steps.reduce((all, one) => all.compose(one)).iterChanges((from, to, _a, _b, insert) => changes.push({ from, to, insert: insert.toString() }))
      this.#advance(live, reparse(live.tree, changes), steps, isExact, answers)
    }
    if (live.tree.text !== text) {
      for (const one of live.standing.values()) one.lose()
      this.#advance(live, reparse(live.tree, [minimalChange(live.tree.text, text)]), [], false)
    }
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
      const name = time > 1 ? `${digest}~${time}` : digest
      live.told.set(live.tree, (version = (this.#evicted ? hash(`${name}:${this.#evicted}`, 10) : name) as Version))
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

  /** A write that was taken out of the editors again before the file had it has never been: what was read before it still holds. */
  #forget(live: Live, before: MarkdownTree) {
    const panes = this.#host.pages.panes(live.path), [pane] = panes, mark = pane && live.marks.get(pane), edits = (mark && editsSince(panes, mark)) ?? []
    if (!pane || !edits.length || live.drafts.size || live.past.at(-1)?.tree !== before || pane.state.doc.toString() !== before.text) return
    const back = edits.map(({ changes }) => changes).reduce((all, one) => all.compose(one))
    if (JSON.stringify(back.desc) !== JSON.stringify(mark!.changes!.invertedDesc)) return
    for (const one of live.standing.values()) one.step(back, edits.at(-1)!.doc)
    live.past.pop()
    live.tree = before
    this.#mark(live, panes)
  }

  /** Once the text rests. */
  rested(path: string) {
    const live = this.#live.get(path), panes = this.#host.pages.panes(path)
    if (live && panes.length) this.#meet(path, { path, raw: "", panes })
  }
  /** A file has changed. What went into the open note before may stand in it now, with whatever was changed beside it. */
  async saved(path: string) {
    const live = this.#live.get(path)
    if (!live?.standing.size) return
    const file = await this.#read(path), { intents } = this.#host
    this.rested(path)
    for (const [key, one] of [...live.standing]) if (file !== null && one.isIn(file)) await this.#alone(key, async () => {
      const old = intents.get(key)
      if (old?.state === "pending") await intents.set(key, { ...old, state: "saved" })
      live.standing.delete(key)
      this.released()
    })
  }
  renamed(from: string, to: string) {
    for (const [path, live] of [...this.#live]) if (path === from || path.startsWith(`${from}/`)) { this.#live.delete(path); live.path = to + path.slice(from.length); this.#live.set(live.path, live) }
  }

  /** Only every edit seen since the reading, or an `^id` that stands once, makes a place one that may be written. */
  #prove(live: Live, place: Place, since?: Version): Proven {
    const { past, tree } = live, at = since === undefined ? -1 : [...past, live].findIndex(({ tree }) => live.told.get(tree) === since), then = (past[at] ?? live).tree
    const start = at < 0 ? null : proveInSource(then, place)
    if (start && at === past.length) return start
    if (!start || !("at" in start)) return proveById(tree, place) ?? unproven(tree, place)
    const seen: Step[] = []
    let end = at
    for (let steps; (steps = past[end]?.steps); end++) seen.push(...steps)
    const last = (past[end] ?? live).tree, found = proveFollow(then, last, start.at, new Moves(seen))
    const now = end === past.length ? found : proveById(tree, "at" in found ? placeOf(last, HERE, found.at) : place) ?? unproven(tree, placeOf(then, HERE, start.at))
    return "at" in now && [start, found].some(({ state }) => state !== "same") ? { ...now, state: "edited" } : now
  }

  async #turn<T>(path: string, job: Pick<Job, "by" | "module" | "life" | "check" | "quiet">, work: (now: PageNow, live: Live) => PageWork<T>): Promise<T | No> {
    const { pages, exists } = this.#host, signal = job.life ? AbortSignal.any([this.#host.signal, job.life]) : this.#host.signal
    job.check?.(path)
    const via = !job.quiet && job.check?.requested
    const answer = await this.#usingNote(path, () => pages.turn(path, { is: "orbit", by: job.by, module: job.module, ...(via && { via }) }, now => {
      job.check?.(now.path)
      return work(now, this.#meet(now.path, now))
    }, signal))
    if (answer !== null) return answer
    const why: Why = signal.aborted ? "stopped" : pages.panes(path).length || exists(path) ? "busy" : "no-note"
    return { ok: false, version: null, refused: [{ edit: 0, why }] }
  }

  async now(path: string, by: By, check?: CheckNote): Promise<{ readonly ok: true; readonly version: Version; readonly tree: MarkdownTree } | No> {
    return this.#turn(path, { by, check, module: "docmodel" }, (_, live) => ({ write: null, then: () => ({ ok: true as const, version: this.#version(live), tree: live.tree }) }))
  }
  told(path: string, version: Version): MarkdownTree | null {
    const live = this.#live.get(path)
    if (!live) return null
    const tree = [live.tree, ...live.past.map(({ tree }) => tree)].find(tree => live.told.get(tree) === version)
    if (tree) this.#recent(live)
    return tree ?? null
  }
  /** Where a place is now, for reading: proven, or found by what it looks like. */
  where(path: string, place: Place, since?: Version): Spot | { readonly refused: Refused } {
    const live = this.#live.get(path)
    if (!live) return { refused: { edit: 0, why: "gone" } }
    const found = this.#prove(live, place, since)
    if ("at" in found) return found.at
    const shown = find(live.tree, place)
    if ("at" in shown) return shown.at
    return { refused: { edit: 0, why: found.state, ...(found.state === "unsure" && { candidates: asCandidates(live.tree, found.candidates) }) } }
  }

  async patch({ path, since, edits, by, key, dryRun, life, check, ask }: PatchRequest): Promise<Patched> {
    return this.#write(path, { by, key, dryRun, life, check, ...(ask && { ask }), module: "docmodel", request: hash(JSON.stringify(["patch", since, edits]), 10) },
      (live, prepareRaw) => {
        const previous = since && since === live.told.get(live.tree) ? live.past.at(-1) : undefined
        const original = previous?.repaired === live.tree ? previous.tree.text : undefined
        const undo = previous?.undo?.after === live.tree.text ? previous.undo.changes : undefined
        return plan(live.tree, edits, place => this.#prove(live, place, since), this.#host.guards(), prepareRaw, original, undo)
      })
  }
  /** For modules that work their changes out from the text of the moment. The same checks, except those of their own regions. */
  async write({ path, by, key, module, undo, work, life, check, ask, askFor, make, rawBack, dryRun }: WriteRequest): Promise<Patched> {
    const encoded = rawBack === undefined ? undefined : Array.isArray(rawBack) ? encodeBack(rawBack) : null
    if (encoded === null) return { ok: false, version: null, refused: [{ edit: 0, why: "changed" }] }
    const others = () => this.#host.guards().filter(({ owner }) => owner !== module)
    const permit = (tree: MarkdownTree, changes: readonly Change[], at: Version): Refused | (() => void) | null => {
      const edits = editsOutside(tree, changes, this.#host.guards().filter(({ owner }) => owner === module), others())
      if (!edits) return { edit: 0, why: "spills" }
      return edits.length ? () => askFor(edits, at) : null
    }
    return this.#write(path, { by, key: dryRun ? undefined : key, dryRun, module, check, quiet: undo === "none", life, ask, askFor: permit, rawBack: encoded ? JSON.parse(encoded) : undefined, request: hash(JSON.stringify(["write", module, undo, work, ...(encoded ? [encoded] : [])]), 10) },
      (live, prepareRaw) => checked(live.tree, make(live.tree, this.#version(live)), others(), prepareRaw))
  }

  /** A whole new note, or nothing. After a crash the same key finds the note that it has made. */
  async create({ path, by, key, module, work, text, raw, put, check }: CreateRequest): Promise<Patched> {
    return this.#alone(key, async () => {
      check?.(path)
      const { intents, exists, guards } = this.#host, request = hash(JSON.stringify(["create", module, work, text, ...(raw === undefined ? [] : [raw])]), 10), tree = parse(text), digest = digestOf(tree)
      const no = (why: Why, use?: string): No => ({ ok: false, version: null, refused: [{ edit: 0, why, ...(use !== undefined && { use }) }] })
      const old = key === undefined ? undefined : intents.get(key)
      const keep = async (state: Intent["state"]) => { if (key !== undefined) await intents.set(key, { path, file: null, request, was: "", version: digest, back: [], state }) }
      const stands = async (already: boolean): Promise<Patched> => {
        const now = await this.now(path, by, check)
        return { ok: true, version: now.ok ? now.version : digest as Version, changes: [], back: [], saved: true, already, ...(already && { wrote: digest as Version }) }
      }
      if (raw !== undefined && (typeof raw !== "string" || JSON.stringify(raw).length > rawBackLimit || new FileText(raw).text !== text)) return no("broken")
      if (old && (old.request !== request || old.path !== path)) return no("reused")
      if (old?.state === "saved") return stands(true)
      if (exists(path)) {
        if (!old) return no("exists")
        if (raw === undefined ? (await this.#read(path)) !== text : (await this.#host.disk(path)) !== raw) return no("conflict")
        await keep("saved")
        return stands(true)
      }
      if (!text.isWellFormed() || new FileText(text).text !== text || tree.issues.length > 0) return no("broken")
      const kept = guards().find(({ owner, regions }) => owner !== module && [...regions(tree)].length > 0)
      if (kept) return no("managed", kept.use)
      await keep("meant")
      if (!(await put(path, raw ?? text))) return no("exists")
      await keep("saved")
      return stands(false)
    })
  }

  /** Shows an answer beside its block while it grows. It belongs to whoever began it: until it is over, nobody else gets its key. */
  async begin(request: DraftRequest): Promise<Draft | No> {
    const { path, at, since, where, key, by, from, check, known } = request, asked = JSON.stringify([at, since, where])
    return this.#turn<Draft | No>(path, { by, check, module: "docmodel" }, (_, live) => ({ write: null, then: () => {
      const { tree } = live, version = this.#version(live), no = (refused: Omit<Refused, "edit">): No => ({ ok: false, version, refused: [{ edit: 0, ...refused }] })
      if (from?.signal.aborted) return no({ why: "stopped" })
      if ([...this.#live.values()].some(({ drafts }) => [...drafts].some(draft => draft.key === key))) return no({ why: "busy" })
      const receipt = this.#host.intents.get(key), isAnswered = receipt !== undefined && receipt.was !== digestOf(tree)
      const found = at.includes("/") ? this.#prove(live, at, since) : null, spot = found && "at" in found ? found.at : null
      if (!isAnswered && found && !("at" in found)) return no({ why: found.state, ...(found.state === "unsure" && { candidates: asCandidates(tree, found.candidates) }) })
      if (!isAnswered && spot && where === "instead" && found!.state !== "same") return no({ why: "changed", now: asCandidates(tree, [spot])[0]! })
      const draft: Draft = new Draft(request, tree, spot, {
        lost: this.#host.lost,
        panes: () => this.#host.pages.panes(live.path),
        candidates: (tree, place) => { const near = unproven(tree, place); return near.state === "unsure" ? asCandidates(tree, near.candidates) : [] },
        soon: draw => this.#host.soon(`draw:${key}`, draw),
        mount: (box, blocks, grown) => this.#host.mount(box, live.path, blocks, grown),
        left: () => { live.drafts.delete(draft); this.released() },
        isKnown: () => { try { known?.(live.path); return true } catch { return false } },
        write: async text => {
          const answer = await this.#write(live.path, { by, key, check, module: "docmodel", ends: key, request: hash(JSON.stringify(["answer", asked, text]), 10) }, (now, prepareRaw) => draft.plan(now.tree, text, this.#host.guards(), prepareRaw))
          known?.(live.path)
          return answer.ok ? asWritten(live.path, answer) : { version: answer.version, refused: answer.refused }
        },
      })
      live.drafts.add(draft)
      draft.show()
      return draft
    } }))
  }
  /** An editor has begun to show a note. */
  opened(pane: Pane) {
    for (const { path, drafts } of [...this.#live.values()]) if (drafts.size && this.#host.pages.panes(path).includes(pane)) {
      this.rested(path)
      for (const draft of drafts) draft.show([pane])
    }
  }

  /** One key is one piece of work: whoever comes with the same one waits until it is done, and then sees what became of it. */
  #write(path: string, job: Job, make: (live: Live, prepareRaw: PrepareRaw) => Made): Promise<Patched> {
    return this.#usingNote(path, () => this.#alone(job.key, () => this.#attempt(path, job, make)))
  }
  /** Only the file proves that something was saved, whatever stands in an editor. */
  async #read(path: string): Promise<string | null> {
    return this.#host.exists(path) ? new FileText(await this.#host.disk(path)).text : null
  }
  #alone<T>(key: string | undefined, run: () => Promise<T>): Promise<T> {
    if (key === undefined) return run()
    const mine = (this.#work.get(key) ?? Promise.resolve()).then(run, run), over = () => { if (this.#work.get(key) === mine) this.#work.delete(key) }
    this.#work.set(key, mine)
    mine.then(over, over)
    return mine
  }

  /**
   * Checks everything, notes on the disk which text comes from which, and only then writes, if the note still reads as it was checked.
   * After a crash the same key finds the text before (nothing was written) or after (it was); any other text can't tell, so nothing is written.
   */
  async #attempt(path: string, job: Job, make: (live: Live, prepareRaw: PrepareRaw) => Made): Promise<Patched> {
    const { intents } = this.#host, { key, request, dryRun, check } = job
    const fileKey = check?.(path) ?? null
    const isOther = (old: Intent) => old.request !== request || !(old.path === path || (old.file !== null && old.file === fileKey))
    const begun = key === undefined ? undefined : intents.get(key)
    const file = begun !== undefined && begun.state !== "saved" && !isOther(begun) ? await this.#read(path) : null
    let mine: Intent | undefined, stood: Intent | undefined, last: { readonly tree: MarkdownTree; readonly raw: string; readonly made: Made } | undefined
    for (let tries = 0; tries < TRIES; tries++) {
      let refusedAtFile = false
      let here: Live | undefined, put: { readonly before: MarkdownTree } | undefined
      const never = async () => { if (mine) await intents.drop(key!) }
      const answer = await this.#turn<Patched | { readonly intent: Intent }>(path, job, (now, live) => {
        here = live
        stood = put = undefined
        job.ask?.()
        const { tree } = live, was = digestOf(tree), at = this.#version(live), { panes, raw } = now
        const stay = (answer: Patched | { readonly intent: Intent }) => ({ write: null, then: () => answer })
        const no = (...refused: Refused[]) => stay({ ok: false, version: at, refused })
        const old = mine || key === undefined ? undefined : intents.get(key), isSame = old?.version === was, kept = dryRun && old ? { kept: old.state } : {}
        const stands = (saved: boolean, more: Pick<Yes, "back" | "wrote">): Patched => ({ ok: true, version: at, changes: [], saved, already: true, ...more, ...kept })
        const save = (more: Pick<Yes, "back" | "wrote">) => (dryRun && panes.length ? stay(stands(false, more)) : { write: panes.length ? raw : null, then: (saved: boolean) => stands(saved, more) })
        if (old && isOther(old)) return no({ edit: 0, why: "reused" })
        const standing = key === undefined ? undefined : live.standing.get(key), isOnDisk = old !== undefined && file !== null && (hash(file, 10) === old.version || standing?.isIn(file) === true)
        const more = old && { back: isSame ? old.back : [], ...(isSame && old.rawBack && { rawBack: JSON.parse(old.rawBack) as Change[] }), wrote: isSame ? at : old.version as Version }
        if (isOnDisk) stood = old
        if (more && (isOnDisk || old!.state === "saved" || (dryRun && old!.state === "pending" && !isSame))) return stay(stands(isOnDisk || old!.state === "saved", more))
        if (more && (isSame || standing?.isWhole(asDoc(tree.text)))) { stood = old; return save(more) }
        if (old && !(old.state === "meant" && old.was === was)) return no({ edit: 0, why: "conflict" })
        if (last?.tree !== tree || last.raw !== raw) {
          const made = make(live, (changes, text) => {
            const back = live.past.findLast(link => link.undo?.after === tree.text && link.tree.text === text)?.undo
            return fileWith(raw, tree.text, changes, text, job.rawBack ?? back?.changes, !!job.askFor) ?? (job.rawBack ? "changed" : null)
          })
          last = { tree, raw, made }
        }
        const { made } = last
        if ("refused" in made) return no(...made.refused)
        const { changes, moves, after, back } = made, version = digestOf(after), isDone = after.text === tree.text
        if (!isDone) job.ask?.(tree.text, after.text)
        const permit = isDone ? null : job.askFor?.(tree, changes, at)
        if (permit && typeof permit !== "function") return no(permit)
        permit?.()
        const confirm = () => {
          try {
            check?.(now.path)
            job.ask?.(tree.text, after.text)
            permit?.()
          } catch (error) {
            refusedAtFile = true
            throw error
          }
        }
        if (dryRun) return isDone ? save({ back: [] }) : stay({ ok: true, version: at, changes, back, saved: false, already: false, ...kept })
        const rawBack = !isDone && made.file?.rawBack ? encodeBack(made.file.rawBack) ?? undefined : undefined
        if (key !== undefined && (mine?.was !== was || mine.version !== version || mine.rawBack !== rawBack))
          return stay({ intent: { path, file: fileKey, request, was, version, back: isDone ? [] : back, ...(rawBack && { rawBack }), state: "meant" } })
        stood = mine
        if (isDone) return save({ back: [] })
        panes.forEach((pane, i) => pane.dispatch(i || job.quiet ? asMirror(changes, job.ends) : asOneStep(changes, job.ends, made.file?.undo)))
        const doc = asDoc(after.text), advance = () => {
          for (const one of live.standing.values()) one.step(moves, doc)
          this.#advance(live, after, [moves], true)
          const previous = live.past.at(-1)
          if (previous?.tree === tree && tree.issues.length > after.issues.length) previous.repaired = after
          if (previous?.tree === tree && made.file?.undo) previous.undo = { after: after.text, changes: made.file.undo }
          this.#mark(live, panes)
        }
        put = { before: tree }
        if (panes.length) advance()
        if (panes.length && key !== undefined) live.standing.set(key, new Standing(tree.text, changes, after.text))
        return { write: made.file!.raw, check: confirm, then: (saved): Patched => { if (!panes.length) advance(); return { ok: true, version: this.#version(live), changes, back, ...(rawBack && made.file?.rawBack && { rawBack: made.file.rawBack }), saved, already: false } } }
      }).catch(async (error: unknown) => {
        if (put) here!.standing.delete(key!)
        if (put && refusedAtFile) this.#forget(here!, put.before)
        if (!put || refusedAtFile) await never()
        throw error
      })
      if (!("intent" in answer)) {
        if (!dryRun && (answer.ok ? answer.saved : put)) here!.standing.delete(key!)
        if (put && !answer.ok) this.#forget(here!, put.before)
        if (!answer.ok) await never()
        if (answer.ok && stood && !dryRun) await intents.set(key!, { ...stood, state: answer.saved ? "saved" : "pending" })
        return answer
      }
      await intents.set(key!, (mine = answer.intent))
    }
    if (mine) await intents.drop(key!)
    return { ok: false, version: null, refused: [{ edit: 0, why: "busy" }] }
  }
}
