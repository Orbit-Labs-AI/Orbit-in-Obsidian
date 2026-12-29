import { absentNote, idRefusals, inConflict, incompleteRead, type NoteEdit, type NoteRefusal } from "../../contracts/docmodel.ts"
import { Refusal } from "../../kernel/index.ts"
import { limitedTo, type Place } from "../../shared/markdown/place.ts"
import type { Words } from "../../kernel/index.ts"

const SHOWN = 600
function quoted({ at, text }: { readonly at: string; readonly text: string }) {
  if (text.length <= SHOWN) return "\n" + at + "\n" + text
  const prefix = text.slice(0, SHOWN - Number((text.charCodeAt(SHOWN) & 0xfc00) === 0xdc00))
  return "\n" + limitedTo(at as Place, prefix) + "\n" + prefix + "…"
}
const list = ({ candidates = [] }: NoteRefusal) => candidates.map(quoted).join("\n")
const block = ({ now }: NoteRefusal) => now ? quoted(now) : ""

/** What stands in the way of one edit, and what to pass next. */
function reason(one: NoteRefusal, version: string | null): Words {
  const since = 'since "' + version + '"'
  switch (one.why) {
    case "bad-id": case "duplicate-id": case "no-id-place": return idRefusals[one.why]
    case "cut": return incompleteRead
    case "changed": return !one.now ? {
      en: "the note does not match the original undo. Read it again before restoring it.",
      zh: "笔记和原来的撤销记录不符，请重新读取后再恢复。",
    } : {
      en: "the block was changed after you read it. It is now:" + block(one) + "\nDecide again with this text, then call once more with " + since + " and this place.",
      zh: "读取之后这个块已有修改，现在是：" + block(one) + "\n请根据这段文字重新判断，再用 " + since + " 和这个位置调用一次。",
    }
    case "unsure": return {
      en: "it is not certain which block is meant. Blocks that may be it:" + list(one) + "\nIf one of them is the block you mean, call once more with " + since + " and its place. Otherwise read the note again.",
      zh: "无法确定是哪个块。可能的有：" + list(one) + "\n如果其中有你要改的块，请用 " + since + " 和它的位置再调用一次；否则请重新读取笔记。",
    }
    case "gone": return one.candidates?.length ? {
      en: "the block is no longer in the note. The nearest ones:" + list(one) + "\nTo go on beside one of them, call once more with " + since + " and its place.",
      zh: "笔记中已没有这个块。最接近的是：" + list(one) + "\n如果要改这里，请用 " + since + " 和它的位置再调用一次。",
    } : { en: "there is no such block. Read the note with docmodel.get and copy the place from there.", zh: "没有这个块。请用 docmodel.get 读取笔记，照抄其中的位置。" }
    case "words": return {
      en: "\"find\" has to stand exactly once in the block, letter for letter. The block:" + block(one) + "\nCopy more of the text around the letters, or use \"replace\" for the whole block, with " + since + ".",
      zh: "find 必须在块中恰好出现一次，且一字不差。这个块是：" + block(one) + "\n请连同前后文字多抄一些，或用 replace 换掉整个块，并带上 " + since + "。",
    }
    case "overlap": return { en: "it touches the same text as another edit. Make one edit of the two, or call twice.", zh: "它和另一处修改有重叠。请合成一处，或分两次调用。" }
    case "spills": return {
      en: "written there, this text would change blocks that you did not name. Keep the kind of the block (a row stays a row, an item an item, a cell has no line break), or put the new text beside it with \"insert\".",
      zh: "这样写入会影响没有指定的块。请保持块的类型（行仍是行，列表项仍是列表项，单元格内不换行），或改用 insert 把新内容放在旁边。",
    }
    case "broken": return {
      en: "the text would break the note: it is empty, leaves a code block, formula or comment open, or repeats an ^id of the note. Close what is open, or leave the ^id out.",
      zh: "这段文字会破坏笔记：内容为空、代码块、公式或注释没有结束，或重复了笔记中已有的 ^id。请补上结束标记，或去掉 ^id。",
    }
    case "managed": return { en: "Orbit keeps this part of the note by itself. Use " + one.use + " for it.", zh: "这一部分由 Orbit 自行维护，请改用 " + one.use + "。" }
    case "in-conflict": return inConflict
    case "conflict": return {
      en: "an earlier attempt with this key was never confirmed to be in the file, and the note reads otherwise now, so nobody can tell what became of it. Read the note; if your text is not there, call again with a new key.",
      zh: "使用这个 key 的上一次写入没有确认存入文件，而笔记现在又是另一个样子，无法判断当时的结果。请先读取笔记；如果没有你的内容，换一个新的 key 再调用。",
    }
    case "reused": return {
      en: "this key was used for another call. If it was for the same change, read the note first: it may stand there already. Take a new key for a new change.",
      zh: "这个 key 已用于另一次调用。如果当时是同一处修改，请先读取笔记，看是否已经写入；新的修改请换一个新的 key。",
    }
    case "busy": return { en: "the note is being changed at this very moment. Call again in a few seconds.", zh: "笔记正在被修改。请过几秒再调用。" }
    case "stopped": return { en: "Orbit is closing or was stopped.", zh: "Orbit 正在关闭，或操作已停止。" }
    case "no-note": return { en: "there is no such note.", zh: "没有这篇笔记。" }
    case "exists": return { en: "a note with this name is there already. Read it and change it, or take another name.", zh: "已有同名的笔记。请读取后修改，或换一个名称。" }
    case "homeless": return one.candidates?.length ? {
      en: "the block that the answer belongs to can't be told any more. Blocks that may be it:" + list(one) + "\nPut the answer beside the right one with docmodel.patch and " + since + ".",
      zh: "无法再确定回答所属的块。可能的有：" + list(one) + "\n请用 docmodel.patch 和 " + since + " 把回答写到正确的块旁边。",
    } : { en: "the block that the answer belongs to is no longer in the note.", zh: "笔记中已没有回答所属的块。" }
    case "closed": return { en: "this answer has already ended.", zh: "这个回答已经结束。" }
  }
}

export function refuse(refused: readonly NoteRefusal[], version: string | null, does: "read" | "write"): Refusal {
  const all = refused.map(one => reason(one, version)), isWrite = does === "write"
  const say = (language: keyof Words, lead: string, nth: (n: number) => string) => lead + (all.length === 1 ? all[0]![language] : all.map((words, i) => "\n\n" + nth(refused[i]!.edit + 1) + words[language]).join(""))
  return new Refusal(refused[0]!.why, {
    en: say("en", isWrite ? "Nothing was written: " : "Not read: ", n => "Edit " + n + ": "),
    zh: say("zh", isWrite ? "没有写入任何内容：" : "未能读取：", n => "第 " + n + " 处："),
  }, { version, refused })
}

type Field = Exclude<keyof NoteEdit, "do">
const NEEDS: Readonly<Record<NoteEdit["do"], readonly Field[]>> = { pin: ["at", "text"], unpin: ["at", "text"], replace: ["at", "text"], remove: ["at"], words: ["at", "find", "text"], insert: ["text"], move: ["at", "to"] }
const MAY: Readonly<Record<NoteEdit["do"], readonly Field[]>> = { pin: [], unpin: [], replace: [], remove: [], words: [], insert: ["at", "where"], move: ["where"] }
const FIELDS: readonly Field[] = ["at", "text", "find", "to", "where"]

/** A field too many may mean another edit: "replace" with "find" would throw the rest of the block away. */
export function mistake(edit: NoteEdit, index: number): Refusal | null {
  const given = FIELDS.filter(field => edit[field] !== undefined), needs = NEEDS[edit.do], n = index + 1
  const lacks = needs.filter(field => !given.includes(field)), extra = given.filter(field => !needs.includes(field) && !MAY[edit.do].includes(field))
  if (!lacks.length && !extra.length) return null
  const isPart = extra.includes("find")
  return new Refusal("invalid", {
    en: "Nothing was written: edit " + n + " (" + edit.do + ") " + [lacks.length ? "lacks " + lacks.join(", ") : "", extra.length ? "takes no " + extra.join(", ") : ""].filter(Boolean).join(" and ") + "." + (isPart ? " To change or delete only some letters use \"words\" with \"find\" and \"text\"." : ""),
    zh: "没有写入任何内容：第 " + n + " 处（" + edit.do + "）" + [lacks.length ? "缺少 " + lacks.join("、") : "", extra.length ? "不接受 " + extra.join("、") : ""].filter(Boolean).join("，") + "。" + (isPart ? "只改或只删其中几个字时，请用 words，并填写 find 和 text。" : ""),
  }, { edit: index, lacks, extra })
}

export const elsewhere = (index: number) => new Refusal("invalid", {
  en: "The place in edit " + (index + 1) + " belongs to another note. One call is about one note. Nothing was written.",
  zh: "第 " + (index + 1) + " 处的位置属于另一篇笔记，一次调用只针对一篇笔记。没有写入任何内容。",
}, { edit: index })

export const noNote = (asked: string | undefined, near: readonly string[]) => new Refusal("no-note", {
  en: (asked === undefined ? absentNote.en : 'There is no note "' + asked + '".') + (near.length ? " Did you mean " + near.map(path => '"' + path + '"').join(" or ") + "?" : ""),
  zh: (asked === undefined ? absentNote.zh : "没有笔记“" + asked + "”。") + (near.length ? "是不是" + near.map(path => "“" + path + "”").join("或") + "？" : ""),
}, asked === undefined ? { near } : { asked, near })
export const onItsWay = () => new Refusal("no-note", { en: "The note has not arrived on this device yet.", zh: "这篇笔记还没有同步到这台设备。" })
export const stale = () => new Refusal("stale", {
  en: "The note has changed too often since the first page of this reading. Read again from the start, without \"after\".",
  zh: "读第一页之后笔记已多次修改。请不带 after，从头重新读取。",
})
