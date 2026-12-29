import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"genui.button","zh":"笔记里的按钮","en":"Button in a note","what":"A button in the note runs one declared operation at the press of a person and says beside it what it will do."},
  {"id":"genui.chart","zh":"表格画成统计图","en":"Chart from a table","what":"Columns of a table in the note, or metrics of the statistics, are drawn as bars, lines or a heatmap."},
  {"id":"genui.complete","zh":"写交互块时的补全","en":"Completion inside a block","what":"Names and values are offered in both languages while the lines of a block are typed."},
  {"id":"genui.contents","zh":"笔记开头的目录","en":"Contents of a note","what":"The headings of the note stand as a list that follows them and jumps to them."},
  {"id":"genui.edit","zh":"不写代码改交互块","en":"Change a block without its lines","what":"A panel with one field for each line changes a block; for lists it is the filter panel of the board."},
  {"id":"genui.form","zh":"笔记里的表单","en":"Form in a note","what":"A few fields add a row to a table in the note, create a task or fill properties; the fields come from the table or the operation."},
  {"id":"genui.insert","zh":"插入交互块","en":"Insert a block","what":"The slash menu lists the kinds of blocks and inserts an example that works."},
  {"id":"genui.numbers","zh":"并排显示几个数","en":"Numbers side by side","what":"Up to six numbers from a table or the statistics stand side by side, each with its definition."},
  {"id":"genui.skill","zh":"教 Agent 写交互块","en":"Skill for writing blocks","what":"A page made from the declarations teaches agents every kind, line and operation that a block may name."},
] as const satisfies readonly Feature<"genui">[];
