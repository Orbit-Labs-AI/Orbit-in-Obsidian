import type { Feature } from "../../shared/registry.ts"

export const features = [
  {"id":"docmodel.block-parse","zh":"按 Obsidian 的显示效果读取笔记","en":"Read a note as Obsidian shows it","what":"Tasks, mentions, comments and search find the same blocks that Obsidian shows, and nothing inside code, formulas or hidden comments."},
  {"id":"docmodel.drafts","zh":"回答先在原处显示","en":"An answer grows in its place before it enters","what":"What an agent writes appears under its block while it is written and becomes part of the note once, when it is finished, in one step of undo."},
  {"id":"docmodel.insert","zh":"在指定位置插入内容块","en":"Insert a block at a place","what":"A block is put before or after another one, or at the end of a section, an item, a quote or a table, with the right quote and list prefix, never inside code or properties."},
  {"id":"docmodel.managed-regions","zh":"受保护的模块区域","en":"Parts of a note that a module keeps","what":"The lines in which a vote, a review or a task page keeps its data are changed only by their own operation, and whoever tries otherwise is told which one."},
  {"id":"docmodel.patch","zh":"只改指定的块","en":"Change only the blocks that are named","what":"An agent or a module changes a block only if it is certainly the one that was read; other blocks stay as they are, and the change can be taken back."},
  {"id":"docmodel.places","zh":"指向笔记中的位置","en":"Point at a place in a note","what":"A link, an @, a comment or a task points at a section, a paragraph, a row or some words, and finds them again after the text or the name of the note has changed, without anything written into the note."},
  {"id":"docmodel.read-by-places","zh":"按大纲和块读取笔记","en":"Read a note by outline and blocks","what":"An agent reads the outline first and then the blocks it needs, from one version, and is told what was left out."},
  {"id":"docmodel.undo-own","zh":"撤销只撤你输入的内容","en":"Undo takes back only what you typed","what":"What Orbit writes into an open note by itself (author, date, properties, a changed link) is no step of the person's undo."},
] as const satisfies readonly Feature[]
