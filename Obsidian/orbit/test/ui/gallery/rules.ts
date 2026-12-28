import { createElement } from "preact";
import { component, type Child } from "../../../src/ui/component.ts";
import { Button, EditableWord, FilterChip, ItemLink, StateMark, Toolbar, state, type Words } from "../../../src/ui/index.ts";
import { taskActions } from "../../../src/ui/parts/toolbar/examples.ts";

const nothing = () => {};
const sizes = [["title", 26, ["标题", "Title"]], ["part", 19, ["一部分的名字", "Name of a part"]], ["text", 16, ["正文", "Text"]], ["side", 14, ["边上的事", "What stands beside it"]], ["small", 13, ["时间和提示", "Times and hints"]]] as const;

/** What every screen keeps to. The reasons are in library/ui/design/system.md. */
export const Rules = component({ id: "gallery-rules", name: ["规则", "Rules"], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => {
  const e = (tag: string, name: string, ...kids: unknown[]) => createElement(tag, { class: `orbit gallery-${name}` }, ...kids as never[]);
  const on = state(false);
  const rule = (name: Words, says: readonly Words[], shown: Child) => e("section", "rule", e("h2", "section", ui.say(name)), e("div", "rule-says", ...says.map(one => e("p", "rule-line", ui.say(one)))), e("div", "rule-shown", shown));
  const choice = (when: Words, take: Child) => e("li", "choice", e("span", "choice-when", ui.say(when)), e("span", "choice-take", take));
  return () => e("article", "rules",
    e("h1", "title", ui.say(["一页纸的规则", "The rules on one page"])),
    e("p", "purpose", ui.say(["Orbit 是写出来的，不是拼出来的：它知道的事写成一句真话，改一个词，事情就跟着改。", "Orbit is written, not assembled: what it knows stands as a true sentence, and one changes the thing by changing the word."])),
    rule(["字", "Type"], [
      ["一页只用一种字体，就是笔记正文的那种，大小跟着它走。", "One font for a page: that of the note’s text, and its size decides all others."],
      ["行高 1.6；有可改词的句子 1.85。没有比 13 更小的字。", "Lines of 1.6, sentences with editable words 1.85. Nothing is smaller than 13."],
    ], e("div", "sizes", ...sizes.map(([token, size, name]) => createElement("p", { key: token, class: "orbit gallery-size", style: { fontSize: `var(--orbit-${token})`, fontWeight: token === "title" || token === "part" ? 600 : 400 } }, ui.say(name), e("span", "size-number", " ", size))))),
    rule(["位置", "Place"], [
      ["一条左边线。项目、任务、子任务各退 26，列与列隔 16，一部分上面空 22。", "One left edge. Project, task and subtask step in by 26 each; columns stand 16 apart; 22 stay free above a part."],
      ["能按的东西至少 24 高，图标 32；手指用 44。底部给状态栏留 32。", "What can be pressed is at least 24 high, an icon 32, for a finger 44. 32 stay free above the status bar."],
      ["没有框，没有卡片。东西靠对齐和空白归在一起。", "No frames and no cards. Things belong together by their lines and the space between them."],
    ], e("div", "guides", ...[["环志数据库", 0], ["核对缺少环号的记录", 1], ["从照片里认出环号", 2], ["给不能确认的标上“待核”", 2]].map(([title, level], index) => createElement("p", { key: index, class: "orbit gallery-guide", style: { "--gallery-level": level, paddingInlineStart: `calc(var(--orbit-step) * ${level})`, fontWeight: level ? 400 : 600 } }, title as string)))),
    rule(["颜色", "Color"], [
      ["只有四种意思有颜色：能做的，逾期或失败的，在等的，Agent 做的。正常的事没有颜色。", "Only four meanings have a color: what one can do, what is overdue or failed, what waits, what an agent does. What is in order has none."],
      ["形状和词先说，颜色后说：遮住颜色也要看得懂。", "Shape and word say it first, color says it after them. It has to be clear without the color."],
    ], e("div", "row", createElement(Button, { label: ["添加子任务", "Add a subtask"], icon: "plus", onPress: nothing }), createElement(StateMark, { state: "overdue", label: ["逾期 2 天", "2 days overdue"] }), createElement(StateMark, { state: "waiting" }), createElement(StateMark, { state: "running", label: ["AlphainO 正在写", "AlphainO is writing"] }), createElement(StateMark, { state: "done" }))),
    rule(["动", "Movement"], [
      ["文字展开、小纸片打开用 160 毫秒。旁边的东西从不移动，也从不被盖住。", "Words unfold and slips open in 160 ms. What stands beside them never moves and is never covered."],
      ["有人不想要动画，就什么都不动。", "For whoever wants no movement, nothing moves."],
    ], e("div", "row", createElement(Toolbar, { label: ["任务的操作", "Actions of the task"], edge: "start", actions: taskActions() }))),
    rule(["词", "Words"], [
      ["操作用动词加对象：“归档这项任务”，不写“确定”。用词以词汇表为准。", "An action is a verb with its object: “Archive this task”, never “OK”. The glossary decides the words."],
      ["不能做就说为什么，错了就说怎样写才对，空着就说能做什么。", "What cannot be done says why, what is wrong says what would be right, what is empty says what one can do."],
    ], e("div", "row", createElement(Button, { label: ["发起投票", "Start the vote"], tone: "main", blocked: ["至少写两个选项", "Write at least two options"], onPress: nothing }), e("span", "quiet", ui.say(["至少写两个选项。", "Write at least two options."])))),
    e("section", "rule", e("h2", "section", ui.say(["用哪一个", "Which one"])), e("ul", "choices",
      choice(["句子里的值，可以在这里改", "A value in a sentence, changed right here"], createElement(EditableWord, { name: ["截止日期", "Due date"], value: ["1月9日", "9 Jan"], change: { turn: nothing } })),
      choice(["通向别处的名字", "A name that leads somewhere"], createElement(ItemLink, { title: "第三章 鸻鹬类", to: "note", onOpen: nothing })),
      choice(["对这项内容做一件事", "Something one does with this item"], createElement(Toolbar, { label: ["操作", "Actions"], edge: "start", actions: taskActions().slice(0, 3) })),
      choice(["这一处唯一要提交的", "The one thing to commit here"], createElement(Button, { label: ["保存", "Save"], tone: "main", onPress: nothing })),
      choice(["缩小列表的条件", "A condition that narrows a list"], createElement(FilterChip, { label: ["逾期", "Overdue"], count: 1, on, tone: "crit" })),
      choice(["一件事处在哪一步", "Where something stands"], createElement(StateMark, { state: "in-review" })),
      choice(["附带的一句，不能按", "A fact in passing, not to be pressed"], e("span", "quiet", "#正文")))));
});
