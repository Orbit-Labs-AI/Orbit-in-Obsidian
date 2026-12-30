import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"genui.button","zh":"笔记里的按钮","en":"Button in a note","what":"A button in the note runs one declared operation at the press of a person and says beside it what it will do.","platforms":"all"},
  {"id":"genui.chart","zh":"表格画成统计图","en":"Chart from a table","what":"A chart draws up to 120 places from a table or statistics as bars, lines or a heatmap and reports omissions.","platforms":"all"},
  {"id":"genui.complete","zh":"写交互块时的补全","en":"Completion inside a block","what":"In an orbit block, type in English or Chinese to complete the block kind, unused keys and their declared options.","platforms":"all"},
  {"id":"genui.contents","zh":"笔记开头的目录","en":"Contents of a note","what":"The outline follows the headings of the note to the chosen depth and jumps to the selected line.","platforms":"all"},
  {"id":"genui.edit","zh":"不写代码改交互块","en":"Change a block without its lines","what":"Edit the title and block lines, choose a chart style and undo the change.","platforms":"all"},
  {"id":"genui.form","zh":"笔记里的表单","en":"Form in a note","what":"A few fields add a row to a table in the note, create a task or run another operation that its module opens to notes; the fields come from the table or the operation. No submit action appears until the destination is known.","platforms":"all"},
  {"id":"genui.insert","zh":"插入交互块","en":"Insert a block","what":"The slash menu inserts the first readable example of an enabled block kind.","platforms":"all"},
  {"id":"genui.numbers","zh":"并排显示几个数","en":"Numbers side by side","what":"Up to six numbers from a table or the statistics stand side by side, each with its definition and an optional goal for a single number.","platforms":"all"},
  {"id":"genui.skill","code":"src/modules/genui/insert.ts#examples","zh":"教 Agent 写交互块","en":"Skill for writing blocks","what":"Agents learn from a declared example and the available kinds, lines and operations returned by component.list-kinds.","platforms":"all"},
] as const satisfies readonly Feature<"genui">[];
