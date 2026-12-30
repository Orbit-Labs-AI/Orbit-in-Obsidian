import { touching } from "./access-touches.ts";
import { startsWithOrbit } from "./config.ts";
import { docmodelModule, managedNotes, noteEdit } from "./docmodel.ts";
import { triggers } from "./editor.ts";
import {
  collection, command, contract, day, dialog, either, files, flag, give, key, list, maybe, moment, named, one, operation, orNull, service, setting, shape,
  text, way, whole, writes,
} from "../kernel/index.ts";
import type { Of, Words } from "../kernel/index.ts";

export const templateLimits = { path: 1_100, folder: 1_000, folders: 200, title: 300, blanks: 60, answer: 20_000, tasks: 100, text: 500_000, depth: 5 } as const;
const limits = templateLimits;

export const templateProperties = { about: "template-about", folder: "template-folder", title: "template-title" } as const;

export interface TemplateHost {
  readonly folders: readonly string[];
  readonly dayFormat: string;
  readonly timeFormat: string;
  readonly ofFolders: Readonly<Record<string, string>>;
  takeLocalCreation?(path: string): boolean;
  write(at: number, format: string): string;
}
export const templateHost = service<TemplateHost>("template.host", { zh: "这里读不到 Obsidian 的模板设置。", en: "Obsidian's settings for templates can't be read here." }, ["template"]);

const path = (says: Words) => text(limits.path, says);
const template = path({ zh: "哪个模板：名称，如“会议纪要”，或在仓库中的路径", en: "Which template: its name, such as Meeting notes, or its path in the vault" });
const noteAt = path({ zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" });
const version = (says: Words = { zh: "读到的笔记版本", en: "The version of the note that was read" }) => text(40, says);
const run = text(80, { zh: "哪一次套用", en: "Which use of a template" });

export const blankKinds = {
  text: { zh: "一行文字", en: "One line" },
  long: { zh: "一段文字", en: "Several lines" },
  day: { zh: "日期", en: "Day" },
  choice: { zh: "几项中的一项", en: "One of several" },
  person: { zh: "一个人", en: "A person" },
  yes: { zh: "是或否", en: "Yes or no" },
} as const satisfies Record<string, Words>;
const blank = shape({
  name: text(200, { zh: "空的名称；同名的空只问一次", en: "Name of the blank; the same name is asked for once" }),
  as: one(blankKinds, { zh: "填什么", en: "What goes in" }),
  choices: maybe(list(text(500), 100, { zh: "可选的内容", en: "What can be chosen" })),
  start: maybe(text(limits.answer, { zh: "预先填好的内容", en: "What stands there at first" })),
  needed: flag({ zh: "必须填写", en: "Whether it has to be filled in" }),
}, { zh: "模板里要填的一处", en: "One blank of a template" });
export type Blank = Of<typeof blank>;

const plannedTask = shape({
  line: whole(1, 1_000_000, { zh: "在模板里的第几行", en: "Its line in the template" }),
  title: text(1_000, { zh: "任务标题", en: "Its title" }),
  due: maybe(day({ zh: "截止日期", en: "Its due date" })),
  assignees: maybe(list(text(200), 20, { zh: "由谁做", en: "Who does it" })),
}, { zh: "会创建的一个任务", en: "One task that will be made" });
export type PlannedTask = Of<typeof plannedTask>;

const left = shape({
  text: text(5_000, { zh: "原文", en: "Its words" }),
  why: one({
    program: { zh: "这是 Templater 的程序，Orbit 不运行它", en: "This is a program for Templater. Orbit doesn't run it" },
    unknown: { zh: "认不出这种写法", en: "This way of writing isn't known" },
    missing: { zh: "找不到要放进来的模板", en: "The template that belongs here isn't there" },
  }, { zh: "为什么没有处理", en: "Why it was left alone" }),
}, { zh: "没有处理的一处", en: "A part that was left alone" });
export type LeftAlone = Of<typeof left>;

const noTemplate = { zh: "没有这个模板。", en: "There is no such template." };
const busy = { zh: "暂时无法写入这篇笔记。", en: "The note can't be written at this moment." };
const answers = named(text(limits.answer), limits.blanks, text(200), { zh: "每个空填什么，按名称", en: "What goes into each blank, by its name" });
const leftList = list(left, 200, { zh: "没有处理的部分，原样留在笔记外", en: "Parts that were left alone and don't go into the note" });

export const listTemplates = operation({
  id: "template.list", feature: "template.choose", does: "read", agent: "may", uses: [files, templateHost],
  name: { zh: "列出模板", en: "List the templates" },
  what: { zh: "列出模板文件夹里的模板，以及各有几处要填、会创建几个任务。", en: "Lists the templates in the template folder, with how many blanks each has and how many tasks it makes." },
  input: shape({ words: maybe(text(300, { zh: "要找的文字，支持拼音", en: "Words to look for" })) }),
  output: shape({
    folder: orNull(path({ zh: "模板文件夹；没有时为空", en: "The template folder; null if there is none" })),
    templates: list(shape({
      template, name: text(limits.title), about: maybe(text(1_000, { zh: "什么时候用它", en: "When to use it" })),
      blanks: whole(0, limits.blanks), tasks: whole(0, limits.tasks),
      left: whole(0, 1_000, { zh: "有几处不会处理", en: "How many parts will be left alone" }),
    }), 2_000),
  }),
  example: { input: {} },
});

export const getTemplate = operation({
  id: "template.get", feature: "template.questions", does: "read", agent: "may", uses: [files, templateHost],
  name: { zh: "查看模板", en: "Look at a template" },
  what: { zh: "说明一个模板要填什么、会创建哪些任务、哪些部分不会处理。带上填写的内容，就给出将要写入的全文；不写入任何内容。", en: "Says what a template asks for, which tasks it makes and which parts are left alone. With answers it also gives the whole text that would be written. Nothing is written." },
  input: shape({ template, answers: maybe(answers), title: maybe(text(limits.title, { zh: "新笔记的标题", en: "Title of the new note" })) }),
  output: shape({
    template, name: text(limits.title), about: maybe(text(1_000)), version: version({ zh: "模板的版本", en: "The version of the template" }),
    folder: maybe(path({ zh: "新笔记放在哪个文件夹", en: "The folder in which new notes go" })),
    title: maybe(text(limits.title, { zh: "新笔记的标题", en: "Title of the new note" })),
    blanks: list(blank, limits.blanks, { zh: "要填的空，按出现的顺序", en: "The blanks in their order" }),
    tasks: list(plannedTask, limits.tasks), left: leftList,
    text: maybe(text(limits.text, { zh: "填好后的全文", en: "The whole text, filled in" })),
  }),
  refuses: { "no-template": noTemplate },
  example: { input: { template: "Meeting notes", answers: { Topic: "Harbour survey" } } },
});

const writtenOut = {
  run, version: version({ zh: "写入后的版本", en: "The version after writing" }), saved: flag({ zh: "是否已存入文件；false 表示随打开的笔记一起保存", en: "Whether it is in the file; false: it is saved with the open note" }),
  tasks: list(key("task"), limits.tasks, { zh: "创建的任务", en: "The tasks that were made" }), left: leftList,
} as const;
const chosenTasks = maybe(list(whole(1, 1_000_000), limits.tasks, { zh: "只创建这些行的任务；不写就是全部", en: "Make only the tasks of these lines; all unless given" }));
const refusals = {
  "no-template": noTemplate, busy,
  private: {
    zh: "模板或引用的笔记不是共享内容。请选择私密笔记，并取消勾选要创建的团队任务。",
    en: "The template or an included note is not shared. Choose a private note and deselect team tasks.",
  },
  several: { zh: "有几个同名模板，请写路径。", en: "Several templates have this name; give the path." },
  blanks: { zh: "还有必须填写的空。", en: "A blank that has to be filled in is empty." },
  tasks: { zh: "笔记已写好，任务没有创建。再试一次只补上任务。", en: "The note is there, but its tasks weren't made. Trying again only adds the tasks." },
} as const;
const nameOfTemplate = (which: string) => which.replace(/^.*\//, "").replace(/\.md$/, "");
const withTasks = (tasks: readonly number[] | undefined, language: keyof Words) =>
  !tasks ? "" : language === "zh" ? `，创建 ${tasks.length} 个任务` : `, with ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;

export const createNote = operation({
  id: "template.create-note", feature: "template.note", does: "reach", stays: "here", agent: "may", inNotes: true, uses: [files, templateHost], resumes: true,
  name: { zh: "从模板新建笔记", en: "New note from a template" },
  what: { zh: "用模板新建一篇笔记，并创建模板里标明的任务。中途中断时再次调用会接着完成，不会重复。template.undo 一步撤回全部。", en: "Makes a note from a template, and the tasks that the template names. After an interruption the same call goes on where it stopped and does nothing twice. template.undo takes all of it back in one step." },
  input: shape({
    template, answers: maybe(answers),
    title: maybe(text(limits.title, { zh: "新笔记的标题；不写就按模板", en: "Title of the new note; as the template says unless given" })),
    folder: maybe(path({ zh: "新笔记放在哪个文件夹；不写就按模板", en: "Folder of the new note; as the template says unless given" })),
    tasks: chosenTasks,
  }),
  output: shape({ path: path({ zh: "新笔记的路径", en: "Where the new note is" }), ...writtenOut }),
  says: ({ template: which, title, tasks }, language) => language === "zh"
    ? `用模板“${nameOfTemplate(which)}”新建笔记${title ? `“${title}”` : ""}${withTasks(tasks, language)}`
    : `New note${title ? ` "${title}"` : ""} from the template "${nameOfTemplate(which)}"${withTasks(tasks, language)}`,
  saysField: "title",
  refuses: { ...refusals, title: { zh: "请给新笔记写标题。", en: "The new note needs a title." }, exists: { zh: "已有同名笔记。", en: "A note of that name exists." } },
  example: { input: { template: "Meeting notes", title: "Harbour survey", folder: "Meetings", answers: { Topic: "Harbour survey" } } },
});

export const insertTemplate = operation({
  id: "template.insert", feature: "template.insert", does: "reach", stays: "here", agent: "may", uses: [files, templateHost], resumes: true,
  name: { zh: "插入模板", en: "Insert a template" },
  what: { zh: "把模板的内容写进一篇笔记，并创建模板里标明的任务。模板的属性只补上笔记里没有的。template.undo 一步撤回全部。", en: "Writes a template into a note, and makes the tasks that the template names. Of its properties only those are added that the note lacks. template.undo takes all of it back in one step." },
  input: shape({
    template, file: noteAt, since: version(),
    at: maybe(text(2_000, { zh: "写在哪个块后面，照抄 docmodel.get 给出的位置；不写就是笔记末尾", en: "The block behind which it goes, as docmodel.get named it; the end of the note unless given" })),
    answers: maybe(answers), tasks: chosenTasks,
  }),
  output: shape({ path: path({ zh: "写到了哪篇笔记", en: "The note that was written" }), ...writtenOut }),
  says: ({ template: which, file, tasks }, language, nameOf) => {
    const note = file.startsWith("file:") ? nameOf(file) : file;
    return language === "zh" ? `把模板“${nameOfTemplate(which)}”写进“${note}”${withTasks(tasks, language)}` : `Write the template "${nameOfTemplate(which)}" into "${note}"${withTasks(tasks, language)}`;
  },
  saysField: "file",
  refuses: {
    ...refusals, "no-note": { zh: "没有这篇笔记。", en: "There is no such note." },
    changed: { zh: "笔记在读取之后有修改，什么也没有写。", en: "The note has changed since it was read. Nothing was written." },
  },
  example: { input: { template: "Meeting notes", file: "Projects/Delta.md", since: "k3f9x2ab01", at: "/7mq2c1xd", answers: { Topic: "Harbour survey" } } },
});

export const undoTemplate = operation({
  id: "template.undo", feature: "template.undo", does: "reach", stays: "here", agent: "asks", uses: [files],
  name: { zh: "撤回套用的模板", en: "Take a used template back" },
  what: { zh: "一步撤回一次套用：新建的笔记移到回收站，写入的内容取出，创建的任务撤销。之后有人改过的笔记或任务不动，并会说明。", en: "Takes one use of a template back in one step: a new note goes to the trash, what was written into a note comes out, and the tasks are undone. A note or task that somebody has changed since stays, and is named." },
  input: shape({ run, path: path({ zh: "写到了哪篇笔记，照抄当时的回答", en: "The note that was written, as the answer gave it" }) }),
  output: shape({
    path: path({ zh: "哪篇笔记", en: "Which note" }),
    note: one({ gone: { zh: "已撤回", en: "Taken back" }, kept: { zh: "之后有人改过，没有动", en: "Changed since, so it stays" } }),
    tasks: whole(0, limits.tasks, { zh: "撤销了几个任务", en: "How many tasks were undone" }),
    kept: list(key("task"), limits.tasks, { zh: "之后有人改过、保留的任务", en: "Tasks that were changed since and stay" }),
  }),
  says: ({ path: note }, language) => language === "zh" ? `撤回套用在“${note}”的模板和它创建的任务` : `Take back what a template wrote to "${note}", with its tasks`,
  saysField: "path",
  refuses: { "no-run": { zh: "这台设备上没有这次套用的记录。", en: "This device doesn't know of this use." }, busy },
  example: { input: { run: "8f2k0c", path: "Meetings/Harbour survey.md" } },
});

export const examples = {
  meeting: { zh: "会议纪要", en: "Meeting notes" },
  design: { zh: "设计方案", en: "Design proposal" },
  decision: { zh: "决策请求", en: "Decision request" },
  weekly: { zh: "周报", en: "Weekly report" },
  log: { zh: "带表单的记录表", en: "Log with a form" },
} as const satisfies Record<string, Words>;
export type ExampleTemplate = keyof typeof examples;

export const createTemplate = operation({
  id: "template.create", feature: "template.save", does: "reach", stays: "here", agent: "may", uses: [files],
  name: { zh: "新建模板", en: "Make a template" },
  what: { zh: "把一篇笔记存为模板，或放入一个现成的模板。原来的笔记不变。", en: "Saves a note as a template, or puts a ready-made one into the template folder. The note itself stays as it is." },
  input: shape({
    from: either(shape({
      file: noteAt,
      blanks: maybe(named(text(200), limits.blanks, text(1_000), { zh: "笔记里的哪些文字改成空，以及空的名称", en: "Which words of the note become blanks, and their names" })),
    }), shape({ example: one(examples, { zh: "哪个现成的模板", en: "Which ready-made template" }) })),
    name: maybe(text(limits.title, { zh: "模板的名称", en: "Name of the template" })),
  }),
  output: shape({ template }),
  says: ({ from, name }, language) => {
    const what = name ?? ("example" in from ? examples[from.example][language] : from.file);
    return language === "zh" ? `新建模板“${what}”` : `Make the template "${what}"`;
  },
  saysField: "name",
  refuses: {
    "no-note": { zh: "没有这篇笔记。", en: "There is no such note." }, exists: { zh: "已有同名模板。", en: "A template of that name exists." }, busy,
    private: { zh: "无法确认这篇笔记可共享。请选择私密模板文件夹。", en: "This note is not known to be shared. Choose a private template folder." },
  },
  example: { input: { from: { example: "meeting" } } },
});

export const openTemplates = operation({
  id: "template.open", feature: "template.choose", does: "read", agent: "may",
  name: { zh: "打开模板", en: "Open the templates" },
  what: { zh: "打开选择模板的弹窗；此时还没有写入任何内容。使用者正在看别的内容时只给出提示。", en: "Shows the dialog in which a template is chosen; nothing is written yet. While the person looks at something else it is only offered." },
  input: shape({
    as: one({ note: { zh: "新建笔记", en: "A new note" }, insert: { zh: "写进当前笔记", en: "Into the open note" }, save: { zh: "把当前笔记存为模板", en: "Save the open note as a template" } }, { zh: "要做什么", en: "What for" }),
    path: maybe(path({ zh: "写进哪篇笔记，或新笔记放在哪个文件夹", en: "The note to write into, or the folder of the new note" })),
    template: maybe(template), answers: maybe(answers),
  }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: { as: "note" } },
});

export const templateRuns = collection({
  id: "template.runs", feature: "template.undo", name: { zh: "套用过的模板", en: "Used templates" }, place: "device", most: 100,
  key: { run }, shownAs: "path",
  fields: {
    template, path: path({ zh: "写到了哪篇笔记", en: "The note that was written" }), isNew: flag({ zh: "是否新建的笔记", en: "Whether the note was made" }),
    was: maybe(version({ zh: "写入前的版本；新建的笔记没有", en: "The version before; a new note has none" })), version: version({ zh: "写入后的版本", en: "The version after writing" }),
    beforeMarks: maybe(text(80, { zh: "写入任务编号前的笔记指纹", en: "Fingerprint of the note before task IDs were added" })),
    back: list(noteEdit, 100, { zh: "取出写入内容所需的修改", en: "What takes the written part out" }),
    acts: list(text(200), limits.tasks, { zh: "创建任务的各步", en: "The acts that made the tasks" }), tasks: list(key("task"), limits.tasks),
    state: one({ meant: { zh: "即将写入", en: "About to be written" }, noted: { zh: "笔记已写好", en: "The note is written" }, done: { zh: "已完成", en: "Done" }, back: { zh: "已撤回", en: "Taken back" } }),
    at: maybe(moment({ zh: "什么时候", en: "When" })),
  },
});

export const keepRun = operation({
  id: "template.keep-run", feature: "template.undo", does: "write", silent: true, agent: "never",
  name: { zh: "记住这次套用", en: "Keep a use of a template" },
  what: { zh: "在这台设备上记下写到哪一步，中断后接着完成，也用来撤回。", en: "Notes on this device how far a use of a template got, to finish it after an interruption and to take it back." },
  input: shape({
    run, template, path: path({ zh: "写到了哪篇笔记", en: "The note that was written" }), isNew: flag(), was: maybe(version()), version: version(),
    beforeMarks: maybe(text(80)), back: list(noteEdit, 100), acts: list(text(200), limits.tasks), tasks: list(key("task"), limits.tasks), state: one(["meant", "noted", "done", "back"]), at: moment(),
  }),
  writes: [writes(templateRuns, { create: true, fields: ["template", "path", "isNew", "was", "version", "beforeMarks", "back", "acts", "tasks", "state", "at"] })],
});

export const folderSetting = setting({
  id: "template.folder", feature: "template.folder", agent: "may", type: { ...text(limits.folder), placeholder: { zh: "模板", en: "Templates" } }, normal: "", for: "team", level: "main", at: "writing/everyday", order: 70,
  name: { zh: "模板文件夹", en: "Template folder" },
  what: { zh: "指定模板所在的文件夹，其中的每篇笔记都可以用作模板。留空时沿用 Obsidian 或 Templater 中设置的模板文件夹。", en: "Every note in this folder can be used as a template, falling back to the folder set in Obsidian or Templater when left blank." },
  words: [{ zh: "模板 文件夹 Templater 位置", en: "template folder templater location" }],
  says: { none: { zh: "模板放在 {Obsidian 或 Templater 设置的文件夹}里。", en: "Templates are in {the folder that Obsidian or Templater uses}." }, some: { zh: "模板放在{你选的文件夹}里。", en: "Templates are in {the folder you chose}." } },
});

export const folderTemplates = setting({
  id: "template.for-folders", feature: "template.for-folder", agent: "may", type: { ...named(text(limits.path), limits.folders, text(limits.folder)), kind: "folder-templates" as const, max: limits.folders },
  normal: {}, for: "team", level: "advanced", at: "writing/templates", order: 10,
  name: { zh: "文件夹的默认模板", en: "Templates of folders" },
  what: { zh: "在指定文件夹里新建空白笔记时，Orbit 会打开对应的模板，供你预览并插入。请填写从仓库根目录开始的文件夹路径和模板路径。", en: "When you create an empty note in a folder, Orbit opens its template for you to preview and insert. Enter both paths from the vault root." },
  words: [{ zh: "新建笔记 自动 模板 文件夹 默认", en: "new note automatic template folder default" }],
  says: {
    none: { zh: "已指定默认模板的文件夹：{无}。", en: "Default templates apply to {no folders}." },
    one: { zh: "已为 {1 个文件夹}指定默认模板。", en: "A default template applies to {1 folder}." },
    some: { zh: "已为 {<n> 个文件夹}指定默认模板。", en: "Default templates apply to {<n> folders}." },
  },
});

export const templateDialog = dialog({ id: "template.use", feature: "template.choose", name: { zh: "模板", en: "Templates" }, icon: "layout-template", size: "medium", input: openTemplates.input, main: createNote });
export const insertByTyping = give(triggers, { id: "template.typing", feature: "template.insert", data: { opens: "/", where: ["note"], order: 220 } });

export const templateModule = contract({
  id: "template", needs: [docmodelModule],
  name: { zh: "模板", en: "Templates" },
  what: { zh: "用模板新建笔记或插入内容，要填的先问你，任务一起创建，一步就能撤回。", en: "Makes notes or parts of notes from templates, asks for the blanks first, makes the tasks along with them, and takes everything back in one step." },
  collections: [templateRuns],
  operations: { createTemplate, createNote, getTemplate, insertTemplate, keepRun, listTemplates, openTemplates, undoTemplate },
  settings: [folderSetting, folderTemplates],
  gives: [
    way("menu", openTemplates, { id: "template.in-folder", at: "file", input: { as: "note" }, name: { zh: "从模板新建笔记…", en: "New note from a template…" }, icon: "layout-template", group: "open", menuGroup: 2, menuOrder: 10 }),
    command(openTemplates, { id: "template.insert-here", name: { zh: "插入模板…", en: "Insert a template…" }, input: { as: "insert" }, icon: "layout-template", needs: "note" }),
    command(openTemplates, { id: "template.new-note", name: { zh: "从模板新建笔记…", en: "New note from a template…" }, input: { as: "note" }, icon: "layout-template" }),
    give(managedNotes, { id: "template.notes", feature: "template.insert", data: {} }),
    command(openTemplates, { id: "template.save-note", name: { zh: "将当前笔记存为模板…", en: "Save this note as a template…" }, input: { as: "save" }, icon: "copy-plus", needs: "note" }),
    give(startsWithOrbit, { id: "template.start", feature: "template.for-folder", data: null }),
    insertByTyping, touching(undoTemplate, ({ path }) => [{ does: "delete", path }]), templateDialog,
  ],
  skill: {
    zh: "需要按固定结构写笔记时，先用 template.list 看有没有合适的模板，用 template.get 查看要填什么，再用 template.create-note 或 template.insert 一次写好内容和任务。不要自己编造必填的内容，缺少时先问用户。模板里的写法：{{title}}、{{date}}、{{time}} 自动填写，{{date+7d}} 是七天后，其他 {{名称}} 是要填的空，{{名称: 选项一 | 选项二}} 是选项；行首复选框后写 {{task}} 的一行会成为任务。",
    en: "When a note should have a fixed shape, see with template.list whether a template fits, with template.get what it asks for, and make text and tasks at once with template.create-note or template.insert. Don't make up what has to be filled in; ask the user. How a template is written: {{title}}, {{date}} and {{time}} fill themselves in, {{date+7d}} is in seven days, any other {{name}} is a blank, {{name: a | b}} offers a choice, and a checkbox line that begins with {{task}} becomes a task.",
  },
});
