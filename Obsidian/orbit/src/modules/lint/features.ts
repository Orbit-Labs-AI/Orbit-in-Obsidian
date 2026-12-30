import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"lint.check","zh":"检查一篇笔记","en":"Check a note","what":"Find what is broken in one note, or in a text that stands in no note yet, and give the repairs, to a person and to an agent alike.","platforms":"all"},
  {"id":"lint.conflict-guard","code":"src/modules/lint/rules/structure.ts#conflict","zh":"跳过包含冲突标记的笔记","en":"Skip notes containing merge conflict markers","what":"Neither scan tasks from nor write properties into any note that still holds merge-conflict markers.","platforms":"all"},
  {"id":"lint.in-text","zh":"在笔记里标出问题","en":"Problems marked in the note","what":"Underline what is broken where it stands in the open note, once the typing rests, with the sentence and the repairs one press away.","platforms":"all"},
  {"id":"lint.links","code":"src/modules/lint/rules/links.ts#links","zh":"找出打不开的链接和嵌入","en":"Links and embeds that lead nowhere","what":"Resolve links and embeds through Obsidian, distinguish a possible future note and suggest up to three likely destinations without losing the label.","platforms":"all"},
  {"id":"lint.list","zh":"问题列表","en":"List of findings","what":"List the findings of the open note beside it; one press leads to the place, and the list follows the note as it changes.","platforms":"all"},
  {"id":"lint.repair","code":"src/modules/lint/edits.ts#asEdits","zh":"按要求修好","en":"Repair on request","what":"Mend one finding, or all of one kind in a note, in one step of undo, never without being asked.","platforms":"all"},
  {"id":"lint.rules","zh":"选择检查哪些规则","en":"Choose which rules count","what":"Switch a rule on or off where the findings are listed; other modules bring rules of their own.","platforms":"all"},
  {"id":"lint.set-aside","zh":"不再提示某处问题","en":"Stop showing a finding","what":"Keep a finding quiet that is meant to be so, on this device, and bring it back.","platforms":"all"},
  {"id":"lint.structure","code":"src/modules/lint/rules/structure.ts#structure","zh":"找出写错的结构","en":"Broken structure","what":"Offer a local repair for unclosed code, formulas and comments, repeated IDs, uneven tables, heading jumps or conflicts. Ask the writer for missing image descriptions.","platforms":"all"},
  {"id":"lint.vault","code":"src/modules/lint/desk.ts#createDesk","zh":"检查文件夹或整个仓库","en":"Check a folder or the whole vault","what":"Look through many notes only when somebody asks, with progress, an end at any time and the notes with findings first.","platforms":"all"},
] as const satisfies readonly Feature<"lint">[];
