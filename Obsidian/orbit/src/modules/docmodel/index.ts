import { accessReads } from "../../contracts/access.ts"
import { blocksChanged, docmodelModule, dropIntent, getBlocks, intents, keepIntent, managedNotes, notePatched, noteRegions, patchNote } from "../../contracts/docmodel.ts"
import type { ManagedNotes, NoteEdit } from "../../contracts/docmodel.ts"
import { fields } from "../../contracts/editor.ts"
import { fileRegister } from "../../contracts/document.ts"
import { pageChanged } from "../../contracts/services.ts"
import { digest, files, filesChanged, implement, pages, Refusal } from "../../kernel/index.ts"
import type { Caller, Eye, Item, Look, Pane, Point } from "../../kernel/index.ts"
import { limitOf, placeOf, read, spanOf } from "../../shared/markdown/place.ts"
import type { Place, Version } from "../../shared/markdown/place.ts"
import { GrowingText } from "../../ui/note-layer/answer.ts"
import { onNoteEditor } from "../../ui/note-layer/index.ts"
import { notification } from "./changes.ts"
import { Draft } from "./draft.ts"
import { excerptOf } from "./excerpt.ts"
import { answered, doorFor, mustBeAllowed } from "./door.ts"
import type { House } from "./door.ts"
import { Notes } from "./notes.ts"
import { HERE, WHOLE_NOTE, proveInSource } from "./prove.ts"
import { outlineOf, readPage, resolveNote, type ResolvedNote } from "./reading.ts"
import type { Edit, Guard } from "./types.ts"
import { elsewhere, mistake, refuse, stale } from "./words.ts"

/** Once in two frames is as often as somebody can read. */
const SOON = 32
const isWhole = (at: string | undefined) => at === undefined || at === "" || at === "/"

export default implement(docmodelModule, context => {
  /** One key of two people, of a person and his agent, or of a private and a shared answer, is two pieces of work. */
  const keyOfWork = (from: Caller, key: string) => {
    const { by: { person, agent }, sharedAnswer } = context.look(from)
    return digest(JSON.stringify([person, agent?.id ?? null, key, ...(sharedAnswer ? ["shared"] : [])]))
  }
  let guards: readonly Guard[] = []
  /** What others give is listed a moment after the start. The first call waits for it. */
  const listed = <Data, Code>(point: Point<Data, Code>) => {
    let items: readonly Item<Data, Code>[] = []
    const { promise, resolve } = Promise.withResolvers<void>()
    context.defer(context.items(point, now => { items = now; resolve() }))
    return async () => { await promise; return Promise.all(items.map(async item => ({ item, code: item.code ?? await item.load() }))) }
  }
  const registers = listed(fileRegister), regions = listed(noteRegions), rights = listed(accessReads)
  const due = new Set<string>(), arrived = new Set<Pane>(), moments = new WeakMap<object, string>()
  let moment = 0
  const vault = context.has(files) ? context.use(files) : undefined
  const notes = context.has(pages) ? new Notes({
    pages: context.use(pages), signal: context.signal, guards: () => guards,
    exists: path => vault?.get(path) !== undefined,
    disk: path => vault!.read(path),
    soon(name, run) { if (!due.has(name)) { due.add(name); context.work.after(SOON, name, () => { due.delete(name); run() }, context.own) } },
    lost: context.say({ en: "It is no longer certain which paragraph this answers. It is not in the note yet.", zh: "已无法确定所回答的是哪一段，这段回答还没有写入笔记。" }),
    mount(box, path, blocks, grown) {
      const ends = new Set<() => void>(), shown = context.use(fields)({ own: end => { ends.add(end); return () => { ends.delete(end) } } })
      const drawn = new GrowingText(box, (parent, text) => shown.show(parent, { text, shape: "long", note: path }), grown)
      return { draw: () => drawn.draw(blocks()), end: () => { drawn.end(); for (const end of [...ends]) { ends.delete(end); end() } } }
    },
    intents: {
      get(key) {
        const row = context.own.get(intents, key)
        return row && { path: row.path, file: row.file ?? null, request: row.request, was: row.was, version: row.version, back: JSON.parse(row.back) as Edit[], ...(row.rawBack && { rawBack: row.rawBack }), state: row.state }
      },
      /** By the module itself: whoever asked for the write may have ended before it is known what became of it. */
      async set(key, intent) { await context.work.run({ lane: "now", from: context.own }, turn => turn.call(keepIntent, { ...intent, key, back: JSON.stringify(intent.back) })) },
      async drop(key) {
        const row = context.own.get(intents, key)
        if (row) await context.work.run({ lane: "now", from: context.own }, turn => turn.call(dropIntent, { key }, { expect: row.$.revision }))
      },
    },
  }) : undefined
  if (notes) context.defer(() => notes.end())
  if (notes) context.defer(onNoteEditor(pane => {
    arrived.add(pane)
    context.work.after(SOON, "arrived", () => { for (const one of [...arrived]) { arrived.delete(one); notes.opened(one) } }, context.own)
  }, () => notes.released()))
  context.hear(pageChanged, (change, from) => {
    notes?.rested(change.path)
    if (change.before !== change.after) context.emit(blocksChanged, notification(change), from)
  })
  context.hear(filesChanged, async ({ files: changed, moved }) => {
    for (const { from, to } of moved) notes?.renamed(from, to)
    for (const { path } of changed) await notes?.saved(path)
  })

  const noteAt = async (file: string, eye: Look, isNew = false) => resolveNote(file, vault, (await registers())[0]?.code, eye, isNew)
  /** For whoever writes. `mayWrite` is asked in every turn: between two of them a note can change its readers, and a run can read something private. */
  async function writable(file: string, from: Caller, eye: Look = context.look(from), isNew = false) {
    await loadGuards()
    const note = await noteAt(file, eye, isNew), { confine, requested } = context.look(from)
    const mayWrite = (path = note.path) => { const key = note.check(path); confine(note.readersOf(path)); return key }
    return { ...note, mayWrite: Object.assign(mayWrite, { requested }) }
  }
  /** Once an answer is finished, the end of its caller doesn't take it away: from then on docmodel looks for itself, and no further than he could. */
  function lasting(from: Caller): Look {
    const eye = context.look(from)
    return {
      ...eye,
      get(of, key) {
        if (!from.signal.aborted) return eye.get(of, key)
        const row = context.get(of, key)
        return row?.$.private && eye.sharedAnswer ? undefined : row
      },
      readPrivate: () => (from.signal.aborted ? !eye.sharedAnswer : eye.readPrivate()),
    }
  }
  /** The part of a place behind the note, which has to be this one. */
  function placeIn({ path, pathOf }: ResolvedNote, at: string, index: number): Place {
    const file = read(at as Place)?.file
    if (file && file !== path && pathOf(file) !== path) throw elsewhere(index)
    return at.slice(Math.max(0, at.indexOf("/"))) as Place
  }
  function editsIn(note: ResolvedNote, edits: readonly NoteEdit[]): Edit[] {
    return edits.map((edit, i) => {
      const wrong = mistake(edit, i)
      if (wrong) throw wrong
      const { text = "", find = "", where = "after" } = edit, at = isWhole(edit.at) ? WHOLE_NOTE : placeIn(note, edit.at!, i)
      switch (edit.do) {
        case "pin": case "unpin": case "replace": return { do: edit.do, at, text }
        case "remove": return { do: edit.do, at }
        case "words": return { do: edit.do, at, find, text }
        case "insert": return { do: edit.do, at, where: isWhole(edit.at) && where === "after" ? "end" : where, text }
        case "move": return { do: edit.do, at, to: isWhole(edit.to) ? WHOLE_NOTE : placeIn(note, edit.to!, i), where: isWhole(edit.to) && where === "after" ? "end" : where }
      }
    })
  }
  async function loadGuards() {
    guards = (await regions()).map(({ item, code }) => ({ owner: item.module, use: item.data.use, isSealed: item.data.sealed === true, regions: ({ text }: { readonly text: string }) => code(text) }))
  }
  function reading(note: ResolvedNote, now: Awaited<ReturnType<Notes["now"]>>) {
    note.check()
    if (!now.ok) throw refuse(now.refused, now.version, "read")
    return now
  }
  async function currentNote(file: string, eye: Eye) {
    if (!notes) throw new Refusal("off", pages.missing)
    const note = await noteAt(file, eye)
    return { note, now: reading(note, await notes.now(note.path, eye.by, note.check)) }
  }
  const house: House = {
    notes, writable: (file, turn, isNew) => writable(file, turn, undefined, isNew), noteAt: (file, turn) => noteAt(file, context.look(turn)),
    keyFor: (turn, module, key) => (key === undefined ? undefined : keyOfWork(turn, JSON.stringify([module, key]))),
    filesFor: turn => context.use(files, turn),
  }
  /** Whoever gives a function to the point is named by the kernel, not by himself. */
  let holders: readonly Item<Record<never, never>, (notes: ManagedNotes) => void>[] = []
  const served = new WeakSet<typeof holders[number]>()
  context.defer(context.items(managedNotes, (items, caller) => {
    holders = items
    for (const item of items) {
      const receive = item.code
      if (!receive || served.has(item)) continue
      const isHeld = () => !context.signal.aborted && holders.includes(item) && item.code === receive
      context.work.once(`door:${item.id}`, "now", async () => {
        if (!isHeld() || served.has(item)) return
        receive(doorFor(item.module, house, isHeld))
        served.add(item)
      }, caller)
    }
  }))

  return {
    guard: { may: () => ({ yes: true }), sees: () => false },
    gives: {
      "docmodel.moment": {
        /** Something to compare and nothing to read: nobody says here who wants to know it. */
        of(path) {
          const doc = notes && context.use(pages).panes(path)[0]?.state.doc
          if (!doc) return digest(JSON.stringify(vault?.get(path) ?? null))
          if (!moments.has(doc)) moments.set(doc, digest(`${path} ${++moment}`))
          return moments.get(doc)
        },
        read: doorFor(docmodelModule.id, house, () => true).read,
        async readAs({ file }, eye) {
          mustBeAllowed(eye.may(getBlocks), eye)
          const { note, now } = await currentNote(file, eye)
          mustBeAllowed(eye.may(getBlocks), eye)
          return { path: note.path, version: now.version, text: now.tree.text }
        },
      },
      "docmodel.growing": {
        async begin({ file, at, since, where, key }, caller) {
          if (!notes) throw new Refusal("off", pages.missing)
          const note = await writable(file, caller, lasting(caller)), [access] = await rights()
          const ask = (path = note.path) => { const may = access?.code.may({ does: "edit", path }, caller.by); if (may?.yes === false) throw new Refusal(may.code, may.says, may) }
          ask()
          if (where === "instead" && limitOf(at as Place)) return { version: since ?? null, refused: [{ edit: 0, why: "cut" }] }
          const check = Object.assign((path?: string) => { ask(path); return note.mayWrite(path) }, { requested: note.mayWrite.requested })
          const begun = await notes.begin({ path: note.path, check, known: note.check, at: isWhole(at) ? WHOLE_NOTE : placeIn(note, at, 0), since: since as Version | undefined, where, by: caller.by, from: caller, key: keyOfWork(caller, key) })
          try { note.check() } catch (error) { if (begun instanceof Draft) begun.drop(); throw error }
          return begun instanceof Draft ? begun : { version: begun.version, refused: begun.refused }
        },
      },
    },
    operations: {
      async getOutline({ file }, eye) {
        const { note: { path }, now: { tree, version } } = await currentNote(file, eye)
        return { path, version, characters: tree.text.length, headings: outlineOf(tree) }
      },
      async getExcerpt({ file, line, endLine, budget }, eye) {
        const note = await noteAt(file, eye)
        const { tree, version } = reading(note, await notes!.now(note.path, eye.by, note.check))
        return { path: note.path, version, passage: excerptOf(tree, line, endLine, budget) }
      },
      async getBlocks({ file, at, since, words, budget, after }, eye) {
        const { note, now } = await currentNote(file, eye), { path } = note
        const [, from, offset, rest] = /^([^.]+)\.([0-9a-z]+)\.(.*)$/s.exec(after ?? "") ?? []
        const tree = from === undefined ? now.tree : notes!.told(path, from as Version)
        if (!tree || (after !== undefined && from === undefined)) throw stale()
        const version = from ?? now.version, asked = from === undefined ? isWhole(at) ? "" : placeIn(note, at!, 0) : rest!
        let part: Parameters<typeof readPage>[1] = {}, place = "", section = false
        if (asked) {
          const found = from === undefined ? notes!.where(path, asked as Place, (since ?? version) as Version) : proveInSource(tree, asked as Place)
          if ("refused" in found) throw refuse([found.refused], version, "read")
          if ("candidates" in found || "near" in found) throw stale()
          const spot = "at" in found ? found.at : found
          place = placeOf(tree, HERE, spot)
          section = spot.section
          part = spot.section || spot.blocks.length > 1 ? { within: spanOf(tree, spot) } : { only: spot.blocks[0] }
        }
        const { blocks, left, next } = readPage(tree, { ...part, words, budget, after: offset === undefined ? null : parseInt(offset, 36) })
        const whole = section && after === undefined && words === undefined && next === null && !blocks.some(block => block.cut)
        return { path, version, ...(whole && { section: place }), blocks: blocks.map(({ at, kind, text, cut }) => ({ at, kind, text, ...(cut && { cut }) })), left, next: next === null ? null : [version, next.toString(36), place].join(".") }
      },
      patchNote: {
        async run(input, turn) {
          const { file, since, edits, key, dryRun } = input
          const note = await writable(file, turn, turn), { path, check, mayWrite } = note, asked = editsIn(note, edits)
          const puts = edits.every(edit => edit.do === "insert") ? edits.map(edit => edit.text ?? "") : []
          const [access] = puts.length ? await rights() : []
          const ask = (before?: string, after?: string) => {
            mustBeAllowed(turn.may(patchNote, input), turn)
            if (access && before !== undefined && after !== undefined && before !== after)
              mustBeAllowed(access.code.may({ does: "edit", path, puts, change: { before, after } }, turn.by), turn)
          }
          const result = await notes!.patch({ path, check: mayWrite, since: since as Version | undefined, edits: asked, by: turn.by, key: key === undefined ? undefined : keyOfWork(turn, key), dryRun, life: turn.signal, ask })
          const home = check()
          if (home && !dryRun && result.ok && !result.already && result.changes.length && note.readersOf(path) === "shared") {
            let shift = 0
            const ranges = result.changes.map(change => {
              const from = change.from + shift
              shift += change.insert.length - (change.to - change.from)
              return { from, to: from + change.insert.length }
            })
            context.emit(notePatched, { file: home, version: result.version, ranges }, turn)
          }
          return answered(path, result)
        },
      },
      keepIntent(tx, { key, ...intent }) {
        const row = { ...intent, file: intent.file ?? null, rawBack: intent.rawBack ?? null }
        if (tx.get(intents, key)) tx.change(intents, key, row)
        else tx.create(intents, row, { key })
      },
      dropIntent(tx, { key }) { tx.delete(intents, key) },
    },
  }
})
