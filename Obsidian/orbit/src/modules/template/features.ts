import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"template.choose","zh":"选择模板","en":"Choose a template","what":"A dialog lists the templates of the template folder with what they are for, how many blanks they have and which tasks they make.","platforms":"all"},
  {"id":"template.dates","zh":"日期、时间和标题自动填写","en":"Dates, time and title fill themselves in","what":"{{title}}, {{date}} and {{time}} work as in Obsidian with the same formats, and {{date+7d}} counts on from today.","platforms":"all"},
  {"id":"template.examples","zh":"现成的模板","en":"Templates to begin with","what":"Meeting notes, design proposal, decision request, weekly report and a log with a form can be put into the template folder and changed like any note.","platforms":"all"},
  {"id":"template.folder","zh":"模板文件夹","en":"Template folder","what":"One folder holds the templates; without a choice the one that Obsidian or Templater uses counts.","platforms":"all"},
  {"id":"template.for-folder","zh":"文件夹的默认模板","en":"A folder's own template","what":"In Writing and export, pair a folder with a template. A new empty note there opens the template for preview and insertion.","platforms":"all"},
  {"id":"template.form","zh":"带表单的模板","en":"Templates with a form","what":"A template can hold an interactive form with its table; blanks inside the block are filled in before it is written.","platforms":"all"},
  {"id":"template.insert","zh":"插入模板","en":"Insert a template","what":"A template is inserted as one step of undo. If the result exceeds 500,000 characters, the answers stay editable and nothing is written.","platforms":"all"},
  {"id":"template.note","zh":"从模板新建笔记","en":"New note from a template","what":"A note is made with title, folder, properties, text and tasks in one go; an interruption is finished later and nothing happens twice.","platforms":"all"},
  {"id":"template.questions","zh":"填写模板里的空","en":"Fill in the blanks of a template","what":"Every {{name}} is asked for once, as a line, several lines, a day, a choice, a person or yes and no, beside a preview of the note.","platforms":"all"},
  {"id":"template.save","zh":"将笔记存为模板","en":"Save a note as a template","what":"A note becomes a template; the words that a person marks become blanks and the note itself stays as it is.","platforms":"all"},
  {"id":"template.tasks","zh":"连同任务一起创建","en":"Tasks of a template","what":"A checkbox that begins with {{task}} becomes a task with its date and assignee and keeps its line in the note; each can be left out first.","solo":"changed: only his agents can be assignees","platforms":"all"},
  {"id":"template.templater","zh":"读取 Templater 的模板","en":"Templates written for Templater","what":"Dates, title, questions and choices are read as text. Programs stay out. Private includes cannot be copied into shared notes or team tasks.","platforms":"all"},
  {"id":"template.undo","zh":"一步撤回套用的模板","en":"Take a used template back","what":"One press takes the new note, the inserted text and the tasks back; what somebody changed since stays and is named.","platforms":"all"},
] as const satisfies readonly Feature<"template">[];
