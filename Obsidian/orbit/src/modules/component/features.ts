import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"component.add-row","zh":"给笔记里的表格加一行","en":"Add a row to a table in a note","what":"Puts one row at the end of a table in a note, from a form or by an agent, in one step that can be undone.","platforms":"all"},
  {"id":"component.block","zh":"笔记里的交互块","en":"Interactive blocks in a note","what":"A few readable lines in a note become a list, chart, button or form that one can use, in every place where Obsidian shows a note.","platforms":"all"},
  {"id":"component.check","zh":"检查交互块","en":"Check interactive blocks","what":"Names every line of a block that can't be understood and says how to write it, on the block itself and for agents.","platforms":"all"},
  {"id":"component.columns","code":"src/modules/component/styles.css#.callout[data-callout=\"multi-column\"] > .callout-content","zh":"并排的提示块","en":"Callouts side by side","what":"Callouts inside a callout named multi-column stand beside each other where there is room.","platforms":"all"},
  {"id":"component.decision-block","zh":"在笔记里投票和选择","en":"Vote and choose inside a note","what":"A decision stands in a note with its options and is answered there; the blocks orbit-decision and orbit-choice show the same.","solo":"changed: one settles the decision oneself, without voters","platforms":"all"},
  {"id":"component.drafts","zh":"没填完的表单会保留","en":"Half-filled forms are kept","what":"A form draft stays on this device and is hidden from agents. Submitting an older copy cannot erase newer words.","platforms":"all"},
  {"id":"component.frozen","zh":"交互块的静态形式","en":"Frozen form of a block","what":"On paper, in Word, in Markdown for others and for agents a block shows its content with its day and without controls.","platforms":"all"},
  {"id":"component.kinds","zh":"由模块添加的块","en":"Blocks added by modules","what":"A module adds a kind of block by one declaration, from which its checks, words, pictures, paper form and skill page follow.","level":"advanced","platforms":"all"},
  {"id":"component.old-blocks","zh":"旧的代码块照常显示","en":"Older blocks keep working","what":"Blocks written by earlier versions of Team and Personal are read for ever and changed only on request.","platforms":"all"},
  {"id":"component.to-text","zh":"把交互块转成文字","en":"Turn a block into text","what":"The block menu replaces the selected block with its current Markdown, with Undo.","platforms":"all"},
] as const satisfies readonly Feature<"component">[];
