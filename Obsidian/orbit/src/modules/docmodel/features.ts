import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"docmodel.block-id","zh":"给块写入 ID","en":"Give a block an ID","what":"A line that a person makes a task, or a block that its author names, gets an ID at a place where Markdown keeps its form, or the change is refused with a reason."},
  {"id":"docmodel.block-parse","zh":"按 Obsidian 的显示效果读取笔记","en":"Read a note as Obsidian shows it","what":"Tasks, mentions, anchors, comments and search use the same ordered blocks as Obsidian. Skip code, formulas, hidden comments and Excalidraw drawings. Read properties, byte order marks and Windows line ends without changing them."},
  {"id":"docmodel.drafts","zh":"回答先在原处显示","en":"An answer grows in its place before it enters","what":"Preview the text below the chosen block while it grows, outside the saved note. On completion let the requesting operation commit it once in one undo step."},
  {"id":"docmodel.excerpt","zh":"引文与摘录","en":"Excerpt of a note","what":"A line or passage is widened to whole blocks and shortened without broken code or formulas, for comments, notifications and activity."},
  {"id":"docmodel.insert","zh":"在指定位置插入内容块","en":"Insert a block at a place","what":"A block is put before or after another one, or at the end of a section, an item, a quote or a table, with the right quote and list prefix, never inside code or properties."},
  {"id":"docmodel.managed-regions","zh":"受保护的模块区域","en":"Parts of a note that a module keeps","what":"The lines in which a vote, a review or a task page keeps its data are changed only by their own operation, even from a note button. Anyone who tries otherwise is told which operation to use."},
  {"id":"docmodel.patch","zh":"只改指定的块","en":"Change only the blocks that are named","what":"An agent or a module changes a block only if it is certainly the one that was read; other blocks stay as they are, and the change can be taken back."},
  {"id":"docmodel.places","zh":"指向笔记中的位置","en":"Point at a place in a note","what":"A link, an @, a comment or a task points at a section, a paragraph, a row or some words, and finds them again after the text or the name of the note has changed, without anything written into the note."},
  {"id":"docmodel.read-by-places","zh":"按大纲和块读取笔记","en":"Read a note by outline and blocks","what":"An agent reads the outline first and then the blocks it needs, from one version, and is told what was left out."},
  {"id":"docmodel.render-guard","zh":"渲染失败隔离","en":"A failing block doesn't stop the note","what":"When one Orbit block fails while a note is rendered, the rest of the note still appears and the failure is recorded."},
  {"id":"docmodel.safe-render","zh":"安全显示他人的 Markdown","en":"Safe rendering of Markdown","what":"Text of other people is shown as Markdown without HTML, scripts, remote pictures or unsafe links."},
  {"id":"docmodel.told-once","zh":"只通知有修改的块","en":"Tell only what changed in a note","what":"Search, comments and tasks hear once, when the typing rests, which blocks came, went, changed or moved, and look at nothing else."},
  {"id":"docmodel.undo-own","zh":"撤销只撤你输入的内容","en":"Undo takes back only what you typed","what":"What Orbit writes into an open note by itself (author, date, properties, a changed link) is no step of the person's undo."},
] as const satisfies readonly Feature<"docmodel">[];
