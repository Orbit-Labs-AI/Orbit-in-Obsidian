import { repeat } from "../../../contracts/repeat.ts";
import type { Step } from "../../../contracts/tool.ts";
import type { AnyOperation, Key, Name, Type } from "../../../kernel/index.ts";
import { isOpaqueId } from "../../../shared/author.ts";
import { dateWords, isDay, stampText } from "../../../shared/day.ts";
import { repeatWords } from "../../../shared/days/repeat.ts";
import { asWritten, fill, pair, type Words } from "../../../ui/index.ts";
import { agentLabel } from "./words.ts";

type Labels = Readonly<Record<string, Name>>;
/** An operation with the names that its module has declared for the fields of its records. */
export type KnownOperation = AnyOperation & { readonly labels?: Labels };
export type Operations = ReadonlyMap<string, KnownOperation>;

export interface Reader {
  /** The name of a record, or its key where nothing here has one. */
  readonly nameOf?: ((key: Key) => string) | undefined;
  readonly person?: ((id: string) => Words) | undefined;
  /** A team has members to whom something is given; alone there are only the agents. */
  readonly team?: boolean | undefined;
  /** What another change of the same plan does, for a value that only it will bring. */
  readonly change?: ((step: number) => Words | undefined) | undefined;
}

export interface StepField {
  readonly id: string;
  readonly label: Words;
  readonly value: Words;
}

const names = {
  about: ["关于", "About"], abstract: ["摘要", "Abstract"], account: ["账号", "Account"], action: ["操作", "Action"], active: ["当前标签页", "Active tab"],
  add: ["加入", "Add"], added: ["创建时间", "Date added"], after: ["排在它之后", "After"], again: ["重新执行", "Do it anew"], agent: ["Agent", "Agent"], agents: ["Agent", "Agents"],
  all: ["全部", "All"], also: ["一并处理", "Together with"], always: ["每次提问都带上", "Goes along every time"], anchor: ["原文", "Passage"], anchors: ["原文", "Passages"],
  answers: ["填写的内容", "Answers"], anyway: ["仍要重写", "Rewrite anyway"], apply: ["一并落实", "Carried out with it"], arxiv: ["arXiv 编号", "arXiv number"],
  as: ["形式", "Form"], ask: ["交给 Agent 的事", "What the agent does"], askReply: ["请谁回复", "Reply asked of"], assign: ["交办", "Give to"], assignees: ["负责人", "Assignee"],
  at: ["位置", "Place"], attachPaths: ["附上的文件", "Files attached"], authors: ["作者", "Authors"], automation: ["自动化", "Automation"], back: ["撤回", "Taken back"],
  background: ["背景", "Background"], before: ["原来", "Before"], block: ["内容块", "Block"], blocks: ["内容块", "Blocks"], branches: ["分支", "Branches"], called: ["名字", "Name"],
  cancel: ["一并取消", "Canceled with it"], cards: ["卡片", "Cards"], change: ["改动", "Change"], changed: ["修改时间", "Changed"], chat: ["对话", "Chat"], checks: ["核对过的任务", "Tasks checked"],
  cited: ["仍被引用时也删除", "Even if still cited"], clear: ["恢复默认", "Reset"], clearPlaces: ["清除的位置", "Places cleared"], comment: ["评论", "Comment"],
  complete: ["替换这天的统计", "Replaces the whole day"], confirm: ["确认", "Confirm"], conflict: ["冲突", "Conflict"], container: ["所在出版物", "Published in"], content: ["内容", "Content"],
  copy: ["另一份", "Other copy"], count: ["次数", "Times"], create: ["一并新建", "Created with it"], creditMe: ["为自己署名", "Credit me"], day: ["日期", "Day"], days: ["天数", "Days"],
  decision: ["决策", "Decision"], decisions: ["决策", "Decisions"], deleted: ["已删除", "Deleted"], delta: ["增减", "Change in width"], description: ["说明", "Description"], details: ["补充说明", "Details"],
  device: ["设备名称", "Device name"], deviceName: ["设备名称", "Device name"], direction: ["方向", "Direction"], do: ["操作", "Action"], doi: ["DOI", "DOI"], done: ["已完成", "Done"],
  drop: ["去掉", "Taken out"], dryRun: ["只检查，不写入", "Check only"], due: ["截止日期", "Due date"], duty: ["职责", "Responsibility"], earlier: ["较早的内容", "Earlier"],
  edition: ["版次", "Edition"], editors: ["编辑者", "Editors"], edits: ["修改", "Changes"], en: ["英文", "English"], enabled: ["开启", "Turned on"], end: ["结束", "End"],
  enough: ["需要几人通过", "Approvals needed"], entries: ["条目", "Entries"], entry: ["条目", "Entry"], family: ["姓", "Family name"], field: ["字段", "Field"], fields: ["字段", "Fields"],
  file: ["笔记", "Note"], files: ["文件", "Files"], filters: ["筛选", "Filters"], find: ["原文", "Original words"], first: ["默认先显示", "Shown first"], folder: ["文件夹", "Folder"], folders: ["文件夹", "Folders"],
  footnote: ["脚注", "Footnote"], for: ["原因", "Reason"], force: ["忽略缓存", "Ignores the cache"], form: ["设备类型", "Kind of device"], frequency: ["频率", "Frequency"], from: ["原来", "From"],
  given: ["名", "Given names"], group: ["小组", "Group"], handover: ["转交", "Handover"], headings: ["各篇标题成为小标题", "Titles become headings"], hiddenExceptions: ["不隐藏的文件", "Never hidden"],
  hops: ["向外延伸的步数", "Steps further"], host: ["GitHub 地址", "GitHub address"], how: ["方式", "How"], icon: ["图标", "Icon"], ifUnmarked: ["仅限没有标记的", "Only if unmarked"],
  instead: ["替换的文字", "Words replaced"], interval: ["间隔", "Interval"], into: ["放到", "Into"], isbn: ["ISBN", "ISBN"], issue: ["期", "Issue"], issued: ["出版日期", "Published"], item: ["条目", "Item"],
  items: ["条目", "Items"], keep: ["保留", "Kept"], kind: ["类型", "Kind"], kinds: ["类型", "Kinds"], label: ["标签", "Label"], language: ["语言", "Language"], layout: ["布局", "Layout"],
  lead: ["负责人", "Lead"], leave: ["原处留下", "Left in its place"], left: ["已离开", "Has left"], level: ["级别", "Level"], line: ["第几行", "Line"], link: ["关联", "Link"], links: ["其他笔记中的链接", "Links in other notes"],
  login: ["GitHub 账号", "GitHub account"], look: ["外观", "Look"], majority: ["须获过半数选票", "Needs a majority"], marked: ["标记", "Marked"], matchCase: ["区分大小写", "Match case"], matter: ["事由", "Matter"],
  members: ["成员", "Members"], mention: ["提及", "Mention"], merged: ["已合并", "Merged"], message: ["消息", "Message"], missing: ["缺失", "Missing"], mode: ["方式", "Mode"], model: ["模型", "Model"],
  more: ["其他信息", "More"], move: ["移动记录", "Move"], moved: ["已移动", "Moved"], moves: ["移动", "Moves"], name: ["名称", "Name"], names: ["提及", "Mentions"], next: ["接下来", "Next"], note: ["笔记", "Note"],
  notes: ["笔记", "Notes"], notice: ["通知", "Notice"], number: ["编号", "Number"], of: ["范围", "What is shown"], offset: ["位置", "Position"], on: ["位置", "Place"], online: ["允许联网", "Goes online"],
  only: ["只限", "Only"], open: ["立即打开", "Opens right away"], openTeamStartup: ["打开团队的启动视图", "Opens the team’s startup views"], operation: ["操作", "Operation"], options: ["选项", "Options"], order: ["顺序", "Order"],
  own: ["可以写自己的答案", "Own answers allowed"], owners: ["负责人", "In charge"], page: ["页面", "Page"], pages: ["页码", "Pages"], pane: ["分栏", "Pane"], paneFolders: ["分栏的文件夹", "Folders of panes"],
  paragraph: ["段落", "Paragraph"], parent: ["父任务", "Parent task"], passage: ["段落", "Passage"], passages: ["原文", "Passages"], path: ["路径", "Path"], paths: ["文件", "Files"], pattern: ["规则", "Pattern"],
  patterns: ["规则", "Patterns"], people: ["成员", "People"], person: ["成员", "Person"], pixels: ["宽度（像素）", "Width (pixels)"], place: ["位置", "Place"], places: ["位置", "Places"], plan: ["修改", "Changes"], plans: ["修改", "Changes"],
  pmid: ["PubMed 编号", "PubMed number"], position: ["位置", "Position"], preserveKeptCoreTabs: ["保留自己的核心标签页", "Keeps my core tabs"], preserveOwnSizes: ["保留自己的宽度", "Keeps my sizes"], priority: ["优先级", "Priority"],
  private: ["仅自己可见", "Only for me"], privateMoves: ["私密笔记的移动", "Moves of private notes"], project: ["项目", "Project"], publisher: ["出版者", "Publisher"], question: ["问题", "Question"],
  quorum: ["至少几人投票", "Votes needed"], reaction: ["回应", "Reaction"], read: ["读到的原文", "Passage read"], reason: ["原因", "Reason"], reference: ["文献", "Reference"], references: ["文献", "References"], related: ["相关", "Related"],
  reminder: ["提醒", "Reminder"], reminders: ["提醒", "Reminders"], remove: ["移除", "Remove"], removeProperties: ["去掉的属性", "Properties taken out"], removeTags: ["去掉的标签", "Tags taken out"], repeat: ["重复", "Repeat"],
  replace: ["覆盖同名文件", "Replaces the file"], repository: ["GitHub 仓库", "GitHub repository"], request: ["请求", "Request"], resolved: ["已解决", "Resolved"], restored: ["已恢复", "Restored"], reverse: ["倒序", "Reversed"],
  review: ["审阅", "Review"], reviewers: ["审阅人", "Reviewers"], role: ["席位", "Seat"], row: ["一行内容", "Row"], rule: ["规则", "Rule"], rules: ["投票规则", "Voting rules"], run: ["运行", "Run"], scope: ["范围", "Scope"],
  search: ["搜索", "Search"], seats: ["会签席位", "Sign-off seats"], section: ["分区", "Section"], set: ["改为", "Set"], several: ["可以多选", "Several answers"], share: ["与团队共享", "Shared with the team"],
  shared: ["团队可见", "Visible to the team"], sidebars: ["侧边栏", "Sidebars"], snapshot: ["快照", "Snapshot"], source: ["来源", "Source"], sourceNote: ["来源笔记", "Source note"], sources: ["来源", "Sources"], stage: ["步骤", "Stage"],
  start: ["开始", "Start"], startupViews: ["启动视图", "Startup views"], state: ["状态", "State"], status: ["状态", "Status"], stay: ["留在原处的附件", "Attachments left in place"], step: ["步骤", "Step"], style: ["引用样式", "Citation style"],
  subtasks: ["子任务", "Subtasks"], summary: ["总结", "Summary"], table: ["表格", "Table"], tags: ["标签", "Tags"], take: ["采用", "Taken"], target: ["对象", "Target"], task: ["任务", "Task"], tasks: ["任务", "Tasks"], template: ["模板", "Template"],
  templateId: ["布局方案", "Layout"], text: ["内容", "Text"], thinking: ["思考档位", "Thinking level"], thread: ["讨论", "Thread"], ticked: ["勾选", "Ticked"], tieBreaker: ["平票时由谁决定", "Decides a tie"],
  title: ["标题", "Title"], titled: ["带卡片标记", "Marked as a card"], to: ["移到", "To"], types: ["类型", "Types"], undecided: ["恢复为尚未认领", "Author left open"], unfinished: ["未完成", "Unfinished"], until: ["有效期至", "Until"],
  updated: ["修改时间", "Date changed"], url: ["网址", "Address"], username: ["GitHub 用户名", "GitHub username"], value: ["数值", "Value"], version: ["版本", "Version"], view: ["视图", "View"], volume: ["卷", "Volume"],
  voters: ["谁可以投票", "Who may vote"], wait: ["任务等它关闭", "The task waits for it"], waiting: ["等它决定的任务", "Tasks waiting for it"], was: ["原来", "Before"], weekdays: ["星期", "Weekdays"], when: ["触发时间", "When"],
  where: ["放在前面还是后面", "Before or after"], whole: ["已写完", "Finished"], why: ["原因", "Reason"], width: ["宽度（像素）", "Width (pixels)"], with: ["共同发送", "Sent together with"], words: ["文字", "Words"],
  work: ["用途", "Used for"], zh: ["中文", "Chinese"],
  alias: ["原来的登记", "Former entry"], away: ["收起", "Put away"], along: ["一起公开的文件", "Files made public too"], around: ["上下文", "Around it"], blanks: ["要填写的地方", "Blanks"], checkboxes: ["显示复选框", "Checkboxes"], choice: ["处理方式", "What happens"], col: ["列", "Column"], density: ["行距", "Density"],
  example: ["示例", "Example"], foldersOnly: ["只匹配文件夹", "Folders only"], gone: ["来源已不在", "Source is gone"], key: ["本次修改的名称", "Name of this piece of work"], length: ["长度", "Length"], levels: ["层级", "Levels"], maintainers: ["维护者可以会签", "Maintainers may sign off"], metric: ["指标", "Metric"], mine: ["由连接的账号负责", "Assigned to the connected account"],
  months: ["月数", "Months"], negated: ["排除", "Exception"], not: ["不包括", "Not"], now: ["现在的段落", "Passage now"], option: ["选项", "Option"], rank: ["手动排序", "Order by hand"], ready: ["可以审阅", "Ready for review"], ref: ["对象", "Which one"], rest: ["其余部分", "The rest"], ribbonHidden: ["功能区中隐藏的按钮", "Hidden in the ribbon"],
  right: ["右侧边栏", "Right sidebar"], selection: ["选中的原文", "Words selected"], showArchived: ["显示已归档的", "Shows archived ones"], showCanceled: ["显示已取消的", "Shows canceled ones"], side: ["优点或缺点", "For or against"], span: ["文字范围", "Range of the words"], swimlane: ["泳道", "Swimlane"], then: ["旧版本中的段落", "Passage in that version"],
  tool: ["工具", "Tool"], type: ["文件类型", "File type"], weekly: ["周报文件夹", "Folder for weekly notes"], weeks: ["周数", "Weeks"], widget: ["形式", "Shown as"], x: ["横向位置", "Across"], y: ["纵向位置", "Down"],
} as const satisfies Readonly<Record<string, Words>>;

/** The same word means something else in these operations. */
const own: Readonly<Record<string, Words>> = {
  "access.update.edits": ["可以修改", "Can edit"], "cite.create-reference.place": ["出版地", "Place of publication"], "cite.create-reference.seen": ["访问日期", "Accessed"], "cite.create-reference.label": ["引用标记", "Citation label"], "cite.create-reference.version": ["版本", "Version"],
  "cite.update-reference.place": ["出版地", "Place of publication"], "cite.update-reference.seen": ["访问日期", "Accessed"], "cite.update-reference.label": ["引用标记", "Citation label"], "cite.update-reference.version": ["版本", "Version"],
  "cite.merge-references.drop": ["并入的文献", "Merged into it"], "cite.merge-references.keep": ["保留的文献", "Reference kept"], "document.create.path": ["位置", "Place"], "forge.record-publication.ticked": ["一起公开", "Also made public"],
  "message.create.days": ["显示天数", "Days shown"], "message.create-from-orbit.days": ["显示天数", "Days shown"], "metrics.run-count.again": ["从头统计", "Counts from the beginning"], "project.create.again": ["同名也新建", "Even if the name was used"],
  "search.save.question": ["搜索条件", "What is searched"], "split.expand-all.open": ["展开", "Expanded"], "component.add-row.head": ["表头", "Heads"],
  "access.approve-incoming.after": ["之后的版本", "Version after"], "access.attest-push.before": ["之前的版本", "Version before"], "access.attest-push.after": ["之后的版本", "Version after"],
  "anchor.create.before": ["前文", "Words before"], "anchor.create.after": ["后文", "Words after"], "anchor.create.headings": ["所在标题", "Headings above"], "cite.create-reference.id": ["编号", "Number"], "cite.create-reference.whole": ["全名", "Full name"], "cite.update-reference.whole": ["全名", "Full name"], "identity.update-folders.own": ["个人文件夹", "Personal folder"],
  "inbox.update.read": ["已读", "Read"], "inbox.update.until": ["提醒时间", "Reminds at"], "memory.create.since": ["从哪天起", "Since"], "memory.replace.since": ["从哪天起", "Since"], "memory.update.since": ["从哪天起", "Since"],
  "layout.publish-team-layout.id": ["布局方案", "Layout"], "layout.publish-team-layout.left": ["左侧边栏", "Left sidebar"],
  "metrics.page-set.row": ["行", "Row"], "metrics.page-set.span": ["宽度（列数）", "Width (columns)"], "metrics.page-set.version": ["指标版本", "Metric version"],
};

/** Fields in which Orbit gets back what it has given out, to compare it by itself, so that nothing newer is overwritten and nothing is written twice. Where the value is such a sign, a person learns that it is there; anything that he can read is shown to him (`isSign`). */
const versions = new Set(["since", "sourceSince", "toSince", "seen", "seenVersion", "version", "expectedDigest", "descriptionDigest", "detailsDigest", "detailsDigests", "stamp", "if", "review", "wording", "base", "sum", "head", "expect",
  "access.approve-incoming.after", "access.attest-push.before", "access.attest-push.after"]);
const signs = new Set(["key", "id", "turn", "sending", "receipt", "token", "ticket", "snapshotKey", "sourceKey", "round", "entry", "commit", "connection", "schema"]);
/** Where something is, as a program counts it. */
const spots = new Set(["at", "block", "blocks", "position", "offset", "span", "rank", "now", "then"]);
/** Fields that hold people by their ids. */
const persons = new Set(["person", "people", "owners", "editors", "members", "voters", "tieBreaker", "lead", "acceptor", "askedBy", "askReply", "with", "authors", "reviewers"]);

const words = {
  basis: ["依据", "Based on"], basisValue: ["读取时的版本", "The version that was read"],
  sign: ["内部编号", "Internal reference"], signValue: ["由 Orbit 核对", "Checked by Orbit"], spot: ["选定的地方", "The chosen place"], spotIn: ["“{note}”中选定的地方", "The chosen place in “{note}”"],
  version: ["恢复的版本", "Version restored"], versionValue: ["所选的旧版本", "The earlier version that was chosen"],
  yes: ["是", "Yes"], no: ["否", "No"], none: ["无", "None"], empty: ["（空）", "(empty)"], everyone: ["所有人", "Everyone"],
  fromChange: ["来自“{what}”", "From “{what}”"], fromStep: ["来自前面的修改", "From an earlier change"],
  gone: ["已删除或不在这台设备上的{kind}", "{kind}, deleted or not on this device"], nameless: ["没有名称的{kind}", "{kind} without a name"], somebody: ["一位成员", "A member"],
  agentOf: ["{agent}（{person}）", "{agent} ({person})"], named: ["{name}：{value}", "{name}: {value}"],
} as const satisfies Readonly<Record<string, Words>>;

/** What a person can judge stands before what only Orbit compares. */
const compared: ReadonlySet<Words> = new Set([words.basisValue, words.signValue, words.versionValue, words.spot]);
const judgedFirst = <R extends { readonly value: Words }>(rows: readonly R[]): readonly R[] => [...rows.filter(({ value }) => !compared.has(value)), ...rows.filter(({ value }) => compared.has(value))];

const kinds: Readonly<Record<string, Words>> = {
  task: names.task, decision: names.decision, file: names.file, thread: names.thread, comment: names.comment, project: names.project, review: names.review, reference: names.reference, view: names.view,
  group: names.group, message: names.message, memory: ["记忆", "Memory"], chat: names.chat, anchor: names.anchor, search: names.search, automation: names.automation, conflict: names.conflict, request: names.request, "split-snapshot": names.snapshot,
};
const record: Words = ["记录", "Record"];

const isRef = (value: unknown): value is { readonly $step: number; readonly get: string } =>
  typeof value === "object" && value !== null && typeof (value as { $step?: unknown }).$step === "number" && typeof (value as { get?: unknown }).get === "string";
const isPlain = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const pick = <V>(table: Readonly<Record<string, V>> | undefined, name: string): V | undefined => table && Object.hasOwn(table, name) ? table[name] : undefined;
/** The kind of a record key, and nothing for any other text. */
const kindOf = (value: string): Words | undefined => pick(kinds, value.slice(0, Math.max(0, value.indexOf(":"))));

/** What a person calls the field: as this operation or its module names it, or as all do. */
export function nameOfField(field: string, operation?: KnownOperation, team = false): Words {
  const exact = pick(own, `${operation?.id}.${field}`), declared = team && pick(operation?.labels, "team-" + field) || pick(operation?.labels, field);
  return exact ?? (declared ? pair(declared) : pick<Words>(names, field) ?? (versions.has(field) ? words.basis : signs.has(field) ? words.sign : asWritten(field)));
}

const inner = (type: Type<unknown> | undefined): Type<unknown> | undefined => {
  let at = type;
  while (at?.of && ("maybe" in at || !at.fields && !at.either && at.json["type"] !== "array")) at = at.of;
  return at;
};
function fieldsOf(type: Type<unknown> | undefined, input: Readonly<Record<string, unknown>>): Readonly<Record<string, Type<unknown>>> {
  const at = inner(type);
  if (at?.fields) return at.fields;
  const fits = (branch: Type<unknown>) => Object.keys(input).filter(key => Object.hasOwn(branch.fields ?? {}, key)).length;
  return at?.either?.reduce<Type<unknown> | undefined>((best, branch) => branch.fields && (!best || fits(branch) > fits(best)) ? branch : best, undefined)?.fields ?? {};
}

const isKey = (value: string): boolean => /^[a-z-]+:[0-9a-z]{16,}$/.test(value);
/** Letters and digits mixed as in a digest. Words with one number in them, such as "Sprint2027", are none. */
const isCode = (part: string): boolean => /^(\d{10,}|[0-9a-f]{16,})$/.test(part) || part.length > 5 && /\d/.test(part) && /[a-z]/i.test(part) && (part.length > 15 || !/^[a-z]*\d+[a-z]*$/i.test(part));
/** A number, a digest, the mark of a block or another sign that only a program reads. Words, a path, an address and the key of a record that has a name are none. */
function isSign(value: unknown, key = ""): boolean {
  if (typeof value === "number") return true;
  if (typeof value !== "string") { const inside = Array.isArray(value) || isPlain(value) ? Object.values(value) : []; return inside.length > 0 && inside.every(one => isSign(one, key)); }
  if (/[^\x21-\x7e]|:\/\/|\.[a-z]{2,6}$/i.test(value) || isKey(value) && kindOf(value)) return false;
  return key === "rank" || /^\/|^\d+$|^(?=.*\d)[0-9a-z]{8,12}$/.test(value) || versions.has(key) && /^[0-9a-z]{10}$/.test(value) || value.split(/[^0-9a-z]+/i).some(isCode);
}
/** A place in a note, with the name of the note where its key stands before the mark. */
const placeOf = (value: unknown, reader: Reader): Words => {
  const note = typeof value === "string" ? recordName(value.split("/")[0]!, reader) : undefined;
  return note ? fill(words.spotIn, { note }) : words.spot;
};
/** The name of a record. A review has none of its own and is called after its note. */
function recordName(key: string, reader: Reader): Words | undefined {
  const name = reader.nameOf?.(key as Key);
  return !name || name === key ? undefined : key.startsWith("review:") ? recordName(name, reader) : asWritten(name);
}
/** Records without a name of their own, so its absence doesn't tell that one is gone. */
const nameless = new Set(["comment", "thread", "anchor", "request", "review"]);
const missing = (key: string): Words => {
  const kind = kindOf(key);
  return fill(kind && !nameless.has(key.slice(0, key.indexOf(":"))) ? words.gone : words.nameless, { kind: kind ?? record });
};

function textValue(value: string, type: Type<unknown> | undefined, reader: Reader, person: boolean): Words {
  const at = inner(type), option = at?.options?.[value], format = at?.json["format"];
  if (option) return pair(option);
  if (format === "date" && isDay(value)) return dateWords(value);
  if (format === "date-time") return [stampText(value, "zh"), stampText(value, "en")];
  if (at?.privateFile) return words.signValue;
  if (at?.keys || kindOf(value)) {
    const name = recordName(value, reader);
    if (name) return name;
    if (at?.keys || isKey(value)) return missing(value);
  }
  if (!value.trim()) return words.empty;
  return person && (value === "me" || isOpaqueId(value)) ? reader.person?.(value) ?? words.somebody : asWritten(value);
}

const joined = (all: readonly Words[], zh: string, en: string): Words => [all.map(one => one[0]).join(zh), all.map(one => one[1]).join(en)];

/** Somebody to whom something is given or written, said by his name. */
function addressee(value: Readonly<Record<string, unknown>>, reader: Reader): Words | undefined {
  const { to = value["kind"], person, agent, group } = value, more = Object.keys(value).filter(key => !["to", "kind", "person", "agent", "group", "device"].includes(key));
  if (more.length || typeof to !== "string") return undefined;
  const who = typeof person === "string" ? reader.person?.(person) ?? words.somebody : undefined;
  if (to === "everyone") return words.everyone;
  if (to === "person") return who;
  if (to === "agent" && typeof agent === "string") return person === undefined || person === "me" || !reader.team ? agentLabel(agent) : fill(words.agentOf, { agent: agentLabel(agent), person: who! });
  if (to === "group" && typeof group === "string") return recordName(group, reader) ?? missing(group);
  return undefined;
}

function valueOf(value: unknown, type: Type<unknown> | undefined, operation: KnownOperation | undefined, reader: Reader, person = false): Words {
  if (isRef(value)) { const what = reader.change?.(value.$step); return what ? fill(words.fromChange, { what }) : words.fromStep; }
  if (value === null) return words.none;
  if (typeof value === "boolean") return value ? words.yes : words.no;
  if (typeof value === "string") return textValue(value, type, reader, person);
  if (Array.isArray(value)) {
    if (!value.length) return words.none;
    const of = inner(type)?.of, items = value.map(item => valueOf(item, of, operation, reader, person));
    return value.some(item => isPlain(item) && !addressee(item, reader)) ? joined(items, "\n", "\n") : joined(items, "、", ", ");
  }
  if (isPlain(value)) {
    const known = addressee(value, reader), of = fieldsOf(type, value), entries = Object.entries(value).filter(([, one]) => one !== undefined), [only] = entries;
    if (known) return known;
    if (!only) return words.none;
    if (entries.length === 1 && typeof only[1] === "string" && isKey(only[1]) && ["item", only[1].split(":")[0]].includes(only[0])) return valueOf(only[1], of[only[0]], operation, reader);
    const rows = entries.map(([key, one]) => pick(of, key) ? rowOf(key, one, of[key], operation, reader, person) : { label: asWritten(key), value: valueOf(one, undefined, operation, reader) });
    const lines = judgedFirst(rows).map(row => fill(words.named, { name: row.label, value: row.value }));
    return joined(lines.filter(([zh], index) => lines.findIndex(line => line[0] === zh) === index), "；", "; ");
  }
  return asWritten(String(value));
}

/** Whom the words of a comment name: their places in it say nothing to a person. */
function mentioned(value: unknown, reader: Reader): Words | undefined {
  const all = (Array.isArray(value) ? value : isPlain(value) ? Object.values(value) : []).map(one => isPlain(one) && isPlain(one["target"]) ? one["target"] : one);
  const who = all.map(one => isPlain(one) ? addressee(one, reader) ?? [one["file"], one["item"]].flatMap(key => typeof key === "string" ? [recordName(key, reader) ?? missing(key)] : [])[0] : undefined);
  return who.length && who.every(one => one !== undefined) ? joined(who, "、", ", ") : undefined;
}

function rowOf(key: string, value: unknown, type: Type<unknown> | undefined, operation: KnownOperation | undefined, reader: Reader, person = false): Omit<StepField, "id"> {
  const at = inner(type), full = `${operation?.id}.${key}`, kind = typeof value === "string" && isKey(value) ? kindOf(value) : undefined;
  const label = kind && signs.has(key) ? kind : nameOfField(key, operation, reader.team);
  if (!isRef(value) && !at?.json["format"] && (versions.has(full) || !pick(own, full)) && isSign(value, key)) {
    if (key === "version" && operation?.id === "history.restore") return { label: words.version, value: words.versionValue };
    if (versions.has(key) || versions.has(full)) return { label: words.basis, value: words.basisValue };
    if (signs.has(key)) return { label: words.sign, value: words.signValue };
    if (spots.has(key)) return { label, value: placeOf(value, reader) };
  }
  const often = key === "repeat" ? repeat.check(value) : undefined;
  if (often?.ok) return { label, value: [repeatWords(often.value, "zh"), repeatWords(often.value, "en")] };
  return { label, value: key === "names" && mentioned(value, reader) || valueOf(value, type, operation, reader, person || persons.has(key)) };
}

const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800"'“”„‘’«»「」『』]|[^\S ]|(?:^| )\p{M}|^ | $| {2,}/u;
/** In a list of names these stand between them, so a name that holds one could pass for two. */
const PARTS = /[、,，;；]/u;
const ANY = "\u0000";

const isWritten = (type: Type<unknown> | undefined): boolean => {
  const at = inner(type);
  return at?.json["type"] === "string" && !at.options && !at.json["enum"] && !at.keys && !at.prefix && !at.json["format"] && !at.privateFile;
};

/** Whether a sentence follows a pattern in which each ANY stands for any words. */
function follows(text: string, pattern: string): boolean {
  const parts = pattern.split(ANY), first = parts[0]!, last = parts.at(-1)!;
  if (parts.length === 1) return text === pattern;
  if (!text.startsWith(first) || !text.endsWith(last) || text.length < first.length + last.length) return false;
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at);
    if (found < 0 || found + part.length > text.length - last.length) return false;
    at = found + part.length;
  }
  return true;
}

type Says = (input: unknown, language: "zh" | "en", nameOf: (key: string) => string) => string;
type Input = Readonly<Record<string, unknown>>;
const languages = ["zh", "en"] as const;

/** Whether the sentence that is shown names all of these records, each where the operation puts it and by the name that it has now. */
function namesRecords(says: Says, input: Input, shown: Name, value: unknown, reader: Reader): boolean {
  const keys = (Array.isArray(value) ? value : [value]).filter(one => typeof one === "string"), called = keys.map(key => recordName(key, reader)?.[0]);
  if (!keys.length || new Set(keys).size !== (Array.isArray(value) ? value.length : 1) || called.some(name => !name || UNSAFE.test(name) || Array.isArray(value) && PARTS.test(name))) return false;
  return languages.every(language => {
    const probe = (index: number) => `ORBITPROBE${index}X`, text = says(input, language, id => keys.includes(id) ? probe(keys.indexOf(id)) : ANY);
    let pattern = text;
    for (const [index, name] of called.entries()) {
      if (text.split(probe(index)).length !== 2) return false;
      pattern = pattern.replace(probe(index), () => name!);
    }
    return follows(shown[language], pattern);
  });
}

/** Whether the field that the operation declares for its sentence stands there word for word. */
function quotes(says: Says, input: Input, shown: Name, key: string, value: string): boolean {
  if (!value || UNSAFE.test(value) || kindOf(value)) return false;
  const probe = "ORBITPROBEX", probed = { ...input, [key]: probe };
  return !JSON.stringify([input, shown]).includes(probe) && languages.every(language => {
    const plain = says(probed, language, id => id), any = says(probed, language, id => id === probe ? probe : ANY);
    return plain.split(probe).length === 2 && any.split(probe).length === 2
      && plain.replace(probe, () => value) === says(input, language, id => id) && follows(shown[language], any.replace(probe, () => value));
  });
}

/** Whether every value that this field can have gives a sentence of its own, so that reading it tells which one was meant. One that may be missing has to change the sentence too, or nobody would learn that it is there. */
function tellsChoice(says: Says, input: Input, shown: Name, key: string, value: unknown, type: Type<unknown> | undefined): boolean {
  const at = inner(type), choices: readonly unknown[] = typeof value === "boolean" ? [true, false] : typeof value === "string" && Array.isArray(at?.json["enum"]) ? at.json["enum"] : [];
  if (choices.length < 2 || !choices.includes(value)) return false;
  const { [key]: _, ...rest } = input;
  return languages.every(language => {
    const say = (given: Input) => says(given, language, () => ANY), all = choices.map(choice => say({ ...input, [key]: choice })), now = say(input);
    return new Set(all).size === all.length && follows(shown[language], now) && (!type?.optional || say(rest) !== now);
  });
}

const BREAK = { zh: "；", en: "; " } as const;

export interface Change {
  /** What happens and to what, on one line. */
  readonly head: Words;
  /** What the sentence doesn't say. Together with it, everything that the agent has sent. */
  readonly fields: readonly StepField[];
  /** What the operation does beside it, as the kernel has listed it. */
  readonly also: readonly Words[];
}

/** One change as a person reads it. A field stays away from the list only where the sentence above it provably says it. */
export function readChange(step: Step, operations: Operations, reader: Reader = {}): Change {
  const operation = operations.get(step.operation), zh = step.says.zh.split("\n"), en = step.says.en.split("\n"), even = zh.length === en.length;
  const head: Name = even ? { zh: zh[0]!, en: en[0]! } : step.says, also = even ? zh.slice(1).map((line: string, index: number): Words => [line, en[index + 1]!]) : [];
  if (!isPlain(step.input)) return { head: pair(head), fields: [], also };
  const input = Object.fromEntries(Object.entries(step.input).filter(([, value]) => value !== undefined)), types = fieldsOf(operation?.input, input);
  const says = operation && "says" in operation && typeof operation.says === "function" ? operation.says as Says : undefined;
  let shown = head, said: Input = input;
  const told = (key: string, value: unknown): boolean => {
    if (!says || !(key in said)) return false;
    try {
      const of = Array.isArray(value) ? inner(inner(types[key])?.of) : inner(types[key]);
      return typeof value === "string" && operation && "saysField" in operation && operation.saysField === key && isWritten(types[key]) && !recordName(value, reader) && quotes(says, said, shown, key, value)
        || of?.keys !== undefined && namesRecords(says, said, shown, value, reader)
        || tellsChoice(says, said, shown, key, value, types[key]);
    } catch { return false; }
  };
  /** Clauses at its end that only repeat a field go, the last one first; the field itself then stands below. */
  const cut = (say: Says): boolean => Object.keys(said).some(key => {
    const { [key]: _, ...rest } = said, called = (id: string) => reader.nameOf?.(id as Key) ?? id;
    try {
      const short = { zh: say(rest, "zh", called), en: say(rest, "en", called) };
      if (!languages.every(language => short[language] && shown[language].startsWith(short[language] + BREAK[language]))) return false;
      shown = short;
      said = rest;
      return true;
    } catch { return false; }
  });
  if (says) while (cut(says));
  const hidden = step.texts ? new Set(["edits", "dryRun", "file", "key", "since"]) : new Set<string>();
  const fields = Object.entries(input).flatMap(([key, value]): readonly StepField[] => {
    if (hidden.has(key) || told(key, value)) return [];
    const type = types[key], parts = key === "set" && isPlain(value) && !isRef(value) ? Object.entries(value).filter(([, one]) => one !== undefined) : [];
    if (!parts.length) return [{ id: key, ...rowOf(key, value, type, operation, reader) }];
    const inside = fieldsOf(type, value as Input);
    return parts.map(([part, one]) => ({ id: `set.${part}`, ...rowOf(part, one, inside[part], operation, reader) }));
  });
  return { head: pair(shown), fields: judgedFirst(fields), also };
}

/** About three lines of the title; a longer sentence stands below it. */
const TITLE_UNITS = 140;
const wide = (text: string) => [...text].reduce((sum, sign) => sum + (/\p{Script=Han}|[，。：；“”（）]/u.test(sign) ? 2 : 1), 0);
export const fitsTitle = ([zh, en]: Words): boolean => wide(zh) <= TITLE_UNITS && wide(en) <= TITLE_UNITS;

const title = {
  one: ["{agent}想{what}", "{agent} wants to {what}"], count: ["{agent}想做 {n} 项修改", "{agent} wants to make {n} changes"], single: ["{agent}想做 1 项修改", "{agent} wants to make 1 change"],
} as const satisfies Readonly<Record<string, Words>>;
const withoutStop = (text: string) => text.replace(/[。.!！]+$/u, "").trim();
const asVerb = (text: string) => /^[A-Z][a-z]/.test(text) && !/^(Orbit|AlphainO|Claude|Codex|Pi|GitHub|Obsidian)/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;

/** What the window asks: the sentence of the one change, or how many there are. */
export function questionTitle([zh, en]: Words, steps: readonly Step[], operations: Operations, reader?: Reader): Words {
  const agent: Words = [/\p{Script=Han}$/u.test(zh) ? zh : zh + " ", en], [only] = steps;
  if (steps.length !== 1 || !only) return fill(title.count, { agent, n: steps.length });
  const { head } = readChange(only, operations, reader);
  return fitsTitle(head) ? fill(title.one, { agent, what: [withoutStop(head[0]), asVerb(withoutStop(head[1]))] }) : fill(title.single, { agent });
}
