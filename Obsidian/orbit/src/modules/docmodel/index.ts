import { accessReads } from "../../contracts/access.ts"
import { docmodelModule, dropIntent, intents, keepIntent, managedNotes, notePath, noteRegions, patchNote } from "../../contracts/docmodel.ts"
import type { ManagedNotes, NoteEdit } from "../../contracts/docmodel.ts"
import { fields } from "../../contracts/editor.ts"
import { fileRegister } from "../../contracts/document.ts"
import type { FileKey, FileRegister } from "../../contracts/document.ts"
import { digest, files, filesChanged, implement, pages, Refusal } from "../../kernel/index.ts"
import type { By, Item, Look, Pane, Point } from "../../kernel/index.ts"
import { placeOf, read, spanOf } from "../../shared/markdown/place.ts"
import type { Place, Version } from "../../shared/markdown/place.ts"
import { GrowingText } from "../../ui/note-layer/answer.ts"
import { onNoteEditor } from "../../ui/note-layer/index.ts"
import { Draft } from "./draft.ts"
import { answered, doorFor, mustBeAllowed } from "./door.ts"
import type { House } from "./door.ts"
import { Notes } from "./notes.ts"
import { HERE, proveInSource } from "./prove.ts"
import { outlineOf, readPage } from "./reading.ts"
import type { Edit, Guard } from "./types.ts"
import { elsewhere, mistake, noNote, onItsWay, refuse, stale } from "./words.ts"

const nameOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/i, "").toLowerCase()
/** Once in two frames is as often as somebody can read. */
const SOON = 32
const isWhole = (at: string | undefined) => at === undefined || at === "" || at === "/"
/** One key of two people, or of a person and his agent, is two pieces of work. */
const keyOfWork = ({ person, agent }: By, key: string) => digest(JSON.stringify([person, agent?.id ?? null, key]))

export default implement(docmodelModule, context => {
  let register: FileRegister | undefined, guards: readonly Guard[] = []
  /** What others give is listed a moment after the start. The first call waits for it. */
  const listed = <Data, Code>(point: Point<Data, Code>) => {
    let items: readonly Item<Data, Code>[] = []
    const { promise, resolve } = Promise.withResolvers<void>()
    context.defer(context.items(point, now => { items = now; resolve() }))
    return async () => { await promise; return Promise.all(items.map(async item => ({ item, code: item.code ?? await item.load() }))) }
  }
  const registers = listed(fileRegister), rights = listed(accessReads), regions = listed(noteRegions)
  const due = new Set<string>(), arrived = new Set<Pane>()
  const vault = context.has(files) ? context.use(files) : undefined
  const notes = context.has(pages) ? new Notes({
    pages: context.use(pages), signal: context.signal, guards: () => guards,
    exists: path => vault?.get(path) !== undefined,
    disk: path => vault!.read(path),
    keyOf: path => register?.keyOf(path, context) ?? null,
    soon(name, run) { if (!due.has(name)) { due.add(name); context.work.after(SOON, name, () => { due.delete(name); run() }, context.own) } },
    lost: context.say({ en: "It is no longer certain which paragraph this answers. It is not in the note yet.", zh: "已无法确定所回答的是哪一段，这段回答还没有写入笔记。" }),
    mount(box, path, blocks, grown) {
      const ends: (() => void)[] = [], shown = context.use(fields)({ own: end => { ends.push(end); return () => { ends.splice(ends.indexOf(end), 1) } } })
      const drawn = new GrowingText(box, (parent, text) => shown.show(parent, { text, shape: "long", note: path }), grown)
      return { draw: () => drawn.draw(blocks()), end: () => { drawn.end(); for (const end of ends.splice(0)) end() } }
    },
    intents: {
      get(key) {
        const row = context.get(intents, key)
        return row && { path: row.path, file: row.file ?? null, request: row.request, was: row.was, version: row.version, back: JSON.parse(row.back) as Edit[], state: row.state }
      },
      /** By the module itself: whoever asked for the write may have ended before it is known what became of it. */
      async set(key, intent) { await context.work.run({ lane: "now", from: context.own }, turn => turn.call(keepIntent, { ...intent, key, back: JSON.stringify(intent.back) })) },
      async drop(key) {
        const row = context.get(intents, key)
        if (row) await context.work.run({ lane: "now", from: context.own }, turn => turn.call(dropIntent, { key }, { expect: row.$.revision }))
      },
    },
  }) : undefined
  if (notes) context.defer(() => notes.end())
  if (notes) context.defer(onNoteEditor(pane => { arrived.add(pane); context.work.after(SOON, "arrived", () => { for (const one of [...arrived]) { arrived.delete(one); notes.opened(one) } }, context.own) }))
  context.hear(filesChanged, async ({ files: changed, moved }) => {
    for (const { from, to } of moved) notes?.renamed(from, to)
    for (const { path } of changed) await notes?.saved(path)
  })

  async function noteAt(asked: string, eye: Look): Promise<string> {
    register = (await registers())[0]?.code
    return pathOf(asked, eye)
  }
  function pathOf(asked: string, eye: Look): string {
    if (asked.startsWith("file:")) {
      const state = register?.about(asked as FileKey, eye)
      if (state?.is === "here") return state.path
      throw state?.is === "on-its-way" ? onItsWay() : noNote(asked, [])
    }
    const path = notePath(asked)
    const visible = (name: string) => !eye.by.agent && eye.by.person === context.me || !!register && register.privacy(name, eye) !== "unknown"
    if (visible(path) && vault?.get(path)) return path
    const near: string[] = [], name = nameOf(path)
    for (const info of vault?.all() ?? []) if (!info.folder && /\.md$/i.test(info.path) && nameOf(info.path) === name && visible(info.path) && near.push(info.path) === 5) break
    throw noNote(asked, near)
  }
  /** The part of a place behind the note, which has to be this one. */
  function placeIn(path: string, at: string, index: number): Place {
    const file = read(at as Place)?.file
    if (file && file !== path && pathOf(file, context) !== path) throw elsewhere(index)
    return at.slice(Math.max(0, at.indexOf("/"))) as Place
  }
  function editsIn(path: string, edits: readonly NoteEdit[]): Edit[] {
    return edits.map((edit, i) => {
      const wrong = mistake(edit, i)
      if (wrong) throw wrong
      const { text = "", find = "", where = "after" } = edit, at = isWhole(edit.at) ? HERE as string as Place : placeIn(path, edit.at!, i)
      switch (edit.do) {
        case "replace": return { do: edit.do, at, text }
        case "remove": return { do: edit.do, at }
        case "words": return { do: edit.do, at, find, text }
        case "insert": return { do: edit.do, at, where: isWhole(edit.at) && where === "after" ? "end" : where, text }
        case "move": return { do: edit.do, at, to: isWhole(edit.to) ? HERE as string as Place : placeIn(path, edit.to!, i), where: isWhole(edit.to) && where === "after" ? "end" : where }
      }
    })
  }
  async function loadGuards() {
    guards = (await regions()).map(({ item, code }) => ({ owner: item.module, use: item.data.use, regions: ({ text }: { readonly text: string }) => code(text) }))
  }
  async function reading(asked: string, eye: Look) {
    const path = await noteAt(asked, eye), now = await notes!.now(path, eye.by)
    if ((eye.by.agent || eye.by.person !== context.me) && register?.privacy(path, eye) === "unknown") throw noNote(asked, [])
    if (!now.ok) throw refuse(now.refused, now.version, "read")
    return { path, version: now.version, tree: now.tree }
  }
  const house: House = {
    notes, ready: loadGuards,
    async noteAt(file) { const path = await noteAt(file, context); await loadGuards(); return path },
    keyFor: ({ by }, module, key) => (key === undefined ? undefined : keyOfWork(by, JSON.stringify([module, key]))),
    filesFor: turn => context.use(files, turn),
  }
  /** Whoever gives a function to the point is named by the kernel, not by himself. */
  let holders: readonly Item<Record<never, never>, (notes: ManagedNotes) => void>[] = []
  context.defer(context.items(managedNotes, (items, caller) => {
    const before = holders
    holders = items
    for (const item of items) if (!before.includes(item)) {
      const isHeld = () => holders.some(({ module, id }) => module === item.module && id === item.id)
      context.work.once(`door:${item.id}`, "now", async () => { (item.code ?? await item.load())(doorFor(item.module, house, isHeld)) }, caller)
    }
  }))

  return {
    gives: {
      "docmodel.moment": {
        of: path => (notes ? context.use(pages).panes(path)[0]?.state.doc : undefined) ?? JSON.stringify(vault?.get(path)),
        read: doorFor(docmodelModule.id, house, () => true).read,
      },
      "docmodel.growing": {
        async begin({ file, at, since, where, key }, caller) {
          if (!notes) throw new Refusal("off", pages.missing)
          const path = await noteAt(file, context), [access] = await rights()
          const ask = (path: string) => { const may = access?.code.may({ does: "edit", path }, caller.by); if (may?.yes === false) throw new Refusal(may.code, may.says, may) }
          ask(path)
          await loadGuards()
          const begun = await notes.begin({ path, at: isWhole(at) ? HERE as string as Place : placeIn(path, at, 0), since: since as Version | undefined, where, by: caller.by, from: caller, ask, key: keyOfWork(caller.by, key) })
          return begun instanceof Draft ? begun : { version: begun.version, refused: begun.refused }
        },
      },
    },
    operations: {
      async getOutline({ file }, eye) {
        const { path, tree, version } = await reading(file, eye)
        return { path, version, characters: tree.text.length, headings: outlineOf(tree) }
      },
      async getBlocks({ file, at, since, words, budget, after }, eye) {
        const { path, ...now } = await reading(file, eye), [, from, offset, rest] = /^([^.]+)\.([0-9a-z]+)\.(.*)$/s.exec(after ?? "") ?? []
        const tree = from === undefined ? now.tree : notes!.told(path, from as Version)
        if (!tree || (after !== undefined && from === undefined)) throw stale()
        const version = from ?? now.version, asked = from === undefined ? isWhole(at) ? "" : placeIn(path, at!, 0) : rest!
        let part: Parameters<typeof readPage>[1] = {}, place = ""
        if (asked) {
          const found = from === undefined ? notes!.where(path, asked as Place, (since ?? version) as Version) : proveInSource(tree, asked as Place)
          if ("refused" in found) throw refuse([found.refused], version, "read")
          if ("candidates" in found || "near" in found) throw stale()
          const spot = "at" in found ? found.at : found
          place = placeOf(tree, HERE, spot)
          part = spot.section || spot.blocks.length > 1 ? { within: spanOf(tree, spot) } : { only: spot.blocks[0] }
        }
        const { blocks, left, next } = readPage(tree, { ...part, words, budget, after: offset === undefined ? null : parseInt(offset, 36) })
        return { path, version, blocks: blocks.map(({ at, kind, text, cut }) => ({ at, kind, text, ...(cut && { cut }) })), left, next: next === null ? null : [version, next.toString(36), place].join(".") }
      },
      patchNote: {
        async run(input, turn) {
          const { file, since, edits, key, dryRun } = input
          const path = await noteAt(file, turn), asked = editsIn(path, edits)
          await loadGuards()
          return answered(path, await notes!.patch({ path, since: since as Version | undefined, edits: asked, by: turn.by, key: key === undefined ? undefined : keyOfWork(turn.by, key), dryRun, life: turn.signal, ask: () => mustBeAllowed(turn.may(patchNote, input), turn) }))
        },
      },
      keepIntent(tx, { key, ...intent }) {
        const row = { ...intent, file: intent.file ?? undefined }
        if (tx.get(intents, key)) tx.change(intents, key, row)
        else tx.create(intents, row, { key })
      },
      dropIntent(tx, { key }) { tx.delete(intents, key) },
    },
  }
})
