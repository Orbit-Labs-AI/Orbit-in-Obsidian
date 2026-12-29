import { kinds } from "./component.ts";
import { triggers } from "./editor.ts";
import { contract, dialog, give, shape, text } from "../kernel/index.ts";

export const chartKind = give(kinds, {
  id: "genui.chart", feature: "genui.chart", order: 100,
  data: {
    name: "chart", icon: "chart-column", words: { zh: "统计图", en: "Chart" },
    when: { zh: "把笔记里的表格画成柱形、折线或热力图。", en: "Bars, lines or a heatmap from a table in the note." },
    examples: [
      { zh: "chart: 每月记录到的只数", en: "chart: Birds seen each month" },
      { zh: "chart: 每月记录到的只数\nshow: 黑腹滨鹬, 大滨鹬\nby: 月份\nfrom: table above\nas: lines", en: "chart: Birds seen each month\nshow: Dunlin, Great knot\nby: Month\nfrom: table above\nas: lines" },
    ],
  },
});
export const numbersKind = give(kinds, {
  id: "genui.numbers", feature: "genui.numbers", order: 110,
  data: {
    name: "numbers", icon: "hash", words: { zh: "数字", en: "Numbers" },
    when: { zh: "并排几个数，从笔记里的表格算出，最多六个。", en: "Up to six numbers side by side, counted from a table in the note." },
    examples: [
      { zh: "numbers: 记录数\nshow: rows", en: "numbers: Records\nshow: rows" },
      { zh: "numbers: 这一季\nshow: rows, sum of 数量, latest 日期", en: "numbers: This season\nshow: rows, sum of Count, latest Date" },
      { zh: "numbers: 预算\nshow: sum of 金额\ngoal: at most 6000", en: "numbers: Budget\nshow: sum of Amount\ngoal: at most 6000" },
    ],
  },
});
export const contentsKind = give(kinds, {
  id: "genui.contents", feature: "genui.contents", order: 120,
  data: {
    name: "contents", icon: "table-of-contents", words: { zh: "目录", en: "Contents" },
    when: { zh: "列出这篇笔记的标题，点一下就跳过去。", en: "The headings of this note, each a way to its place." },
    examples: [{ zh: "contents: 目录\ndepth: 2", en: "contents: Contents\ndepth: 2" }],
  },
});
export const buttonKind = give(kinds, {
  id: "genui.button", feature: "genui.button", order: 130,
  data: {
    name: "button", icon: "square-mouse-pointer", words: { zh: "按钮", en: "Button" },
    when: { zh: "点一下就做一件写明的事。", en: "One press does the one thing that is written beside it." },
    examples: [{ zh: "button: 记一项校对\ndoes: task.create\ntitle: 校对第三章", en: "button: Note a proofreading\ndoes: task.create\ntitle: Proofread chapter three" }],
  },
});
export const formKind = give(kinds, {
  id: "genui.form", feature: "genui.form", order: 140,
  data: {
    name: "form", icon: "text-cursor-input", words: { zh: "表单", en: "Form" },
    when: { zh: "填几格，给表格加一行，或新建一个任务。", en: "A few fields that add a row to a table or make a task." },
    examples: [{ zh: "form: 记一次观察\ninto: table above", en: "form: Note a sighting\ninto: table above" }],
  },
});

export const completeBlock = give(triggers, { id: "genui.complete", feature: "genui.complete", data: { opens: "", where: ["orbit-fence"] } });
export const insertBlock = give(triggers, { id: "genui.insert", feature: "genui.insert", data: { opens: "/", where: ["note"], order: 200 } });
export const editBlock = dialog({
  id: "genui.edit", feature: "genui.edit", name: { zh: "改交互块", en: "Change a block" }, icon: "sliders-horizontal", size: "small",
  input: shape({ file: text(1_100), since: text(40), at: text(2_000), text: text(8_192) }),
});

export const genuiModule = contract({
  id: "genui",
  name: { zh: "交互块", en: "Interactive blocks" },
  what: { zh: "笔记里的统计图、数字、目录、按钮和表单，以及插入和修改它们的办法。", en: "Charts, numbers, contents, buttons and forms in a note, and ways to insert and change them." },
  skill: {
    en: `Use component.list-kinds to see the available lines and their examples. Under a table, try this block and check it with component.check:\n\`\`\`orbit\n${chartKind.data.examples[0].en}\n\`\`\``,
    zh: `用 component.list-kinds 查看可用的行和例子。可以在表格下方试用这个块，再用 component.check 检查：\n\`\`\`orbit\n${chartKind.data.examples[0].zh}\n\`\`\``,
  },
  gives: [buttonKind, chartKind, completeBlock, contentsKind, editBlock, formKind, insertBlock, numbersKind],
});
