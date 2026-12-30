import {
  collection, command, contract, dialog, each, event, files, flag, give, key, list, maybe, moment, one, operation, orNull, point, Refusal, service, setting, settings, settingsPart, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { AnyCollection, By, KeyOf, Of, Rec, Revision, Stamp, Watch, Words } from "../kernel/index.ts";
import { recordAccess, recordRule, recordRules, type Known } from "./access-records.ts";
import { placeRules, touches, touching, type Deed, type Touch } from "./access-touches.ts";
import { ensureFile, fileKey } from "./document.ts";
import { decisions } from "./decision.ts";
import { kinds } from "./component.ts";
import type { IncomingHoldInfo, Moving, OutgoingBatch, SentChange } from "./guard.ts";
import { known, type IdentityReads } from "./identity.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import { pathRules } from "./reference.ts";
import { createTask, tasks } from "./task.ts";

export { placeRules, touches, touching, type Deed, type PlaceRule, type Touch, type Touches } from "./access-touches.ts";

export interface Actor extends By {
  readonly listed?: IdentityReads["listed"];
  readonly device: NonNullable<Stamp["device"]>;
  readonly maintains: boolean;
  readonly solo: boolean;
  readonly now: number;
  readonly restores: boolean;
  readonly beginning?: boolean;
  /** An import-only write: the gate refuses it unless every change takes over a record of an older Orbit. */
  readonly imports?: boolean;
  /** An agent never has the rights of a maintainer. Its person has them, and the gate asks her before anything of this act is written. */
  readonly proposes?: boolean;
}

export function localRights(here: Pick<Watch, "workspace" | "me" | "role">, by: By) {
  const local = by.person === here.me;
  const solo = local && here.workspace.kind === "solo";
  return { solo, maintains: solo || !by.agent && local && here.role() === "maintainer" };
}

export { recordAccess, recordRule, recordRules, type Known, type MayChange, type RecordChange, type RecordRule } from "./access-records.ts";

declare const readsOf: unique symbol;

/* ---- Who may see a record ---- */

export interface Seen<C extends AnyCollection, R extends AnyCollection = never> extends Known<C> {
  readonly [readsOf]?: (of: R) => void;
  readonly key: KeyOf<C>;
  readonly other: <O extends C | R>(of: O, key: KeyOf<O>) => Known<O> | null;
}
/** Pure and at once, like `MayChange`. A record that he may not see isn't there for him: not in a list, not by its key, not in search, for an agent or in the Inbox. It keeps nothing secret from whoever has the files. */
export type MaySee<C extends AnyCollection, R extends AnyCollection = never> = (record: Seen<C, R>, by: Actor) => boolean;
export interface SightRule<C extends AnyCollection = AnyCollection, R extends AnyCollection = AnyCollection> { readonly of: C; readonly reads: readonly R[]; readonly may: MaySee<C, R>; readonly solo?: boolean }
export const sightRules = point<SightRule>({ id: "access.sight-rules", feature: "access.sight", name: { zh: "谁可以看到记录", en: "Who may see a record" } });
/** At most one for a collection, in `gives` of the module that declares it. Without one everybody of the workspace sees its records. */
export const sightRule = <const C extends AnyCollection, const R extends AnyCollection = never>(of: C, may: MaySee<C, NoInfer<R>>, reads: readonly R[] = [], options: { readonly solo?: boolean } = {}) =>
  give(sightRules, { id: of.id, feature: of.feature, data: { of, reads, may, ...options } });

/* ---- Places: folders and notes ---- */

const MOST = 100;
const person = text(80, { zh: "成员编号", en: "ID of a person" });
const place = text(1_100, {
  zh: "文件夹或笔记：仓库中的路径，如“财务”或“财务/预算.md”，或笔记的持久编号（file:…）",
  en: "A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…)",
});
export const priorities = {
  low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" }, high: { zh: "高", en: "High" }, urgent: { zh: "紧急", en: "Urgent" },
} as const satisfies Record<string, Words>;
export const edits = {
  everyone: { zh: "所有成员", en: "Every member" },
  chosen: { zh: "负责人和选定的人", en: "Whoever is in charge, and chosen people" },
  owners: { zh: "仅负责人", en: "Only whoever is in charge" },
} as const satisfies Record<string, Words>;
export type Edits = keyof typeof edits;
const asAbove = { zh: "沿用上级文件夹", en: "As the folder above" } as const;
const agentsWords = { may: { zh: "Agent 可以修改", en: "Agents may change it" }, never: { zh: "Agent 不能修改", en: "Agents may not change it" } } as const;

/**
 * What somebody has set for a folder or a note. Nothing set is no record. A note keeps its record wherever it is moved, and a new note at the old path begins without one;
 * a folder's record gets another `path` when the folder is moved. Who owns a note stands in the note itself (`propertyReads`), never here.
 */
export const places = collection({
  id: "access.places", teamRight: "member", feature: "access.rules", name: { zh: "文件夹和笔记的权限", en: "Permissions for folders and notes" },
  key: { place: key("place") }, shownAs: "path",
  fields: {
    path: text(1_000, { zh: "文件夹路径；笔记则为上次设置时的路径", en: "The folder; for a note, where it was when this was last set" }),
    note: maybe(fileKey),
    owners: each(person, MOST, { zh: "负责人；对笔记来说是所有者之外的负责人", en: "Who is in charge; for a note, further people beside its owner" }),
    edits: maybe(one(edits, { zh: "谁能修改；不写则沿用上级文件夹", en: "Who can edit; without it as the folder above says" })),
    editors: each(person, MOST, { zh: "选定的人", en: "The chosen people" }),
    duty: text(200, { zh: "负责人在这里负责什么", en: "What whoever is in charge takes care of here" }),
    agents: maybe(one(agentsWords, { zh: "Agent 能否修改；不写则沿用上级文件夹", en: "Whether agents may change it; without it as the folder above says" })),
    oldEnforced: maybe(flag({ zh: "曾在旧版强制执行编辑规则", en: "The older version enforced edit rules" })),
    locked: flag({ zh: "已锁定，解锁前谁都不能修改或删除", en: "Locked: nobody changes or deletes it until it is unlocked" }),
    priority: maybe(one(priorities, { zh: "笔记的优先级", en: "Priority of the note" })),
  },
  oldRights: { owners: "remove", editors: "remove", edits: [null, "everyone", "chosen", "owners"], locked: [false, true], agents: ["may", null, "never"], oldEnforced: [null, false, true], note: [], path: [] },
  quiet: ["path", "oldEnforced"], signed: ["owners", "edits", "editors"],
});
export type Place = Rec<typeof places>;

export const refusals = {
  "in-charge": { zh: "由{ask}负责“{from}”，请先申请修改权限。", en: "{ask} is in charge of “{from}”. Ask for the right to edit it." },
  nobody: { zh: "只有选定的人能修改“{from}”，目前没有负责人，请联系维护者。", en: "Only chosen people can edit “{from}”, and nobody is in charge. Ask a maintainer." },
  locked: { zh: "“{from}”已锁定，请先解锁。", en: "“{from}” is locked. Unlock it first." },
  agents: { zh: "已设置 Agent 不能修改“{from}”。", en: "Agents may not change “{from}”." },
  maintainers: { zh: "只有维护者可以进行这项操作。", en: "Only a maintainer can do this." },
  "hand-over": { zh: "只有笔记的所有者或维护者可以转交；没有所有者时，作者也可以。", en: "Only the owner of the note or a maintainer can hand it over, or an author while nobody owns it." },
  "owner-only": { zh: "只有笔记的所有者或维护者可以设置谁能修改。", en: "Only the owner of the note or a maintainer sets who can edit it." },
  "not-ready": { zh: "编辑规则尚未读取完成，请稍后重试。", en: "The edit rules are still being read. Try again in a moment." },
  outside: { zh: "这个路径不在仓库内。", en: "This path is not inside the vault." },
} as const satisfies Record<string, Words>;
export type PlaceCode = keyof typeof refusals | "protected";
export interface Why {
  readonly code: PlaceCode;
  readonly says: Words;
  /** Whom to ask, the first one first. */
  readonly ask: readonly By["person"][];
  /** The folder or note whose rule it is. */
  readonly from: string | null;
}
/** `reminds`: he may, because the team only shows its rules for now, and this is what he should know. */
export type PlaceMay = { readonly yes: true; readonly reminds?: Why } | ({ readonly yes: false } & Why);

const from = text(1_000, { zh: "规则所在的文件夹或笔记", en: "The folder or note that says so" });
const about = shape({
  path: text(1_000),
  owners: list(shape({ person, from }), 1_000, { zh: "负责人：笔记的所有者，加上沿途各级文件夹的负责人", en: "Who is in charge: the owner of the note, and those of all folders above it" }),
  edits: shape({ is: one(edits), from: orNull(from) }, { zh: "谁能修改，以最近的一级为准", en: "Who can edit, as the nearest rule says" }),
  editors: list(person, MOST),
  duty: orNull(shape({ says: text(200), from })),
  agents: shape({ may: flag(), from: orNull(from) }),
  locked: orNull(from),
  priority: orNull(one(priorities)),
  enforced: flag({ zh: "规则已强制执行；否则只提醒", en: "The rules hold; otherwise they only remind" }),
  unconfirmed: flag({ zh: "有来自旧版、尚未确认的人名；确认前只有维护者能修改", en: "Names from an older version wait for a maintainer; until then only maintainers edit here" }),
});
export type About = Of<typeof about>;

export interface AccessReads {
  may(touch: Touch, by: By): PlaceMay;
  sets(path: string, isFolder: boolean, by: By): PlaceMay;
  nameOf(person: string): Words;
  about(path: string): About | null;
  watch(changed: () => void): () => void;
}
export const accessReads = point<Record<string, never>, AccessReads>({ id: "access.reads", feature: "access.check", eager: true, name: { zh: "编辑权限", en: "Rights to edit" } });

/** A destination known only at write time, such as a numbered name after a collision. */
export function checkCreation(context: Watch, path: string, by: By) {
  if (!context.isOn(accessModule)) return;
  let access: AccessReads | undefined;
  const stop = context.items(accessReads, items => { access = items.find(item => item.module === accessModule.id)?.code; });
  stop();
  if (!access) throw new Refusal("not-ready", refusals["not-ready"]);
  const answer = access.may({ does: "create", path }, by);
  if (!answer.yes) throw new Refusal(answer.code, answer.says, answer);
}

const deeds = {
  edit: { zh: "修改", en: "Edit" }, create: { zh: "新建", en: "Create" }, move: { zh: "移动或改名", en: "Move or rename" }, copy: { zh: "复制", en: "Copy" },
  delete: { zh: "删除", en: "Delete" }, "hand-over": { zh: "转交", en: "Hand over" },
} as const satisfies Record<Exclude<Deed, "look-after">, Words>;
const says = shape({ zh: text(600), en: text(600) });
export const checkAccess = operation({
  id: "access.check", feature: "access.check", does: "read", agent: "may",
  name: { zh: "查询能否修改", en: "Check who can edit" },
  what: {
    zh: "说明一个文件夹或笔记由谁负责、谁能修改、规则写在哪里，以及现在能否进行这项操作；不能时给出原因和可以询问的人。修改笔记前先查询。",
    en: "Says who is in charge of a folder or note, who can edit it, where the rule stands, and whether this can be done now; if not, why and whom to ask. Ask before you change a note.",
  },
  input: shape({
    path: place, does: maybe(one(deeds, { zh: "要做什么；不写则为修改", en: "What is to be done; editing unless said otherwise" })),
    into: maybe(text(1_000, { zh: "移动或复制到哪个文件夹", en: "The folder it is moved or copied to" })),
    person: maybe(text(80, { zh: "假设由哪位成员操作；不写则为自己", en: "As if this person did it; oneself unless said otherwise" })),
  }),
  output: shape({
    may: flag(), code: orNull(text(40)), says: orNull(says, { zh: "不能的原因，或应当知道的提醒", en: "Why not, or what he should know" }),
    ask: list(person, MOST, { zh: "可以向谁申请", en: "Whom to ask" }), about,
  }),
  replaces: ["team/orbit-identity/operation/access.check"],
  example: { input: { path: "Finance/Budget.md" } },
});

const row = shape({
  path: text(1_000), folder: flag(), gone: flag({ zh: "文件夹或笔记已不存在", en: "The folder or note is no longer there" }),
  owners: list(person, MOST), edits: orNull(one(edits)), editors: list(person, MOST), duty: text(200),
  agents: orNull(one(agentsWords)), locked: flag(), priority: orNull(one(priorities)), unconfirmed: flag(),
});
export type PlaceRow = Of<typeof row>;
export const listPlaces = operation({
  id: "access.list-places", feature: "access.rules", does: "read", agent: "may",
  name: { zh: "列出权限设置", en: "List permission settings" },
  what: { zh: "列出已设置规则的文件夹和笔记，可只看某个文件夹之内。", en: "Lists the folders and notes for which something is set, all or only those in one folder." },
  input: shape({ sharedOnly: maybe(flag({ zh: "仅显示可以共享的规则", en: "Only rules safe to share" })), under: maybe(text(1_000, { zh: "只看这个文件夹之内", en: "Only in this folder" })), after: maybe(text(1_000, { zh: "从上一页最后一个路径继续", en: "Go on after this path, the last one of the page before" })) }),
  output: shape({ rows: list(row, 200), all: whole(0, 1_000_000), enforced: flag() }),
  replaces: ["team/orbit-identity/operation/access.get"],
  example: { input: { under: "Finance" } },
});

const people = (words: Words) => maybe(shape({ add: maybe(list(person, MOST)), remove: maybe(list(person, MOST)) }, words));
const named = (path: string, nameOf: (key: string) => string) => `“${path.startsWith("file:") ? nameOf(path) : path}”`;
const noRule = { zh: "整个仓库、隐藏文件夹和 Orbit 自己的文件夹不能设置规则，请选择一个文件夹或一篇笔记。", en: "The whole vault, hidden folders and Orbit's own folder take no rule. Choose a folder or a note." } as const;
export const updateRule = operation({
  id: "access.update", feature: "access.change-rule", does: "write", agent: "asks", when: { workspace: "team" }, with: [ensureFile],
  name: { zh: "设置谁能修改", en: "Set who can edit" },
  what: {
    zh: "设置文件夹或笔记的负责人、谁能修改和职责，只改写出的部分。文件夹由维护者设置，笔记由所有者或维护者设置。更换所有者请用 property.hand-over。",
    en: "Sets who is in charge of a folder or note, who can edit it and what they take care of, and changes only what is named. Maintainers do it for a folder, the owner or a maintainer for a note. Another owner comes by property.hand-over.",
  },
  input: shape({
    path: place, owners: people({ zh: "增减负责人", en: "Add or remove people in charge" }),
    edits: maybe(one({ ...edits, above: asAbove }, { zh: "谁能修改", en: "Who can edit" })), editors: people({ zh: "增减选定的人", en: "Add or remove chosen people" }), duty: maybe(places.fields.duty),
  }),
  writes: [writes(places, { create: true, fields: ["path", "note", "owners", "edits", "editors", "duty"] })],
  uses: [files],
  refuses: { "no-place": noRule, "no-file": { zh: "找不到这个文件夹或这篇笔记。", en: "There is no such folder or note." } },
  says: ({ path }, language, nameOf) => language === "zh" ? `设置谁能修改${named(path, nameOf)}` : `Set who can edit ${named(path, nameOf)}`,
  saysField: "path",
  replaces: ["team/orbit-identity/operation/access.set"],
  example: { input: { path: "Finance", edits: "owners", duty: "Budget and invoices" } },
});
export const deleteRule = operation({
  id: "access.delete-rule", feature: "access.change-rule", does: "write", agent: "asks", when: { workspace: "team" },
  name: { zh: "移除规则", en: "Remove the rule" },
  what: { zh: "移除一个文件夹或笔记的负责人、编辑权限和职责，之后沿用上级文件夹；锁定、Agent 限制和优先级不变。", en: "Takes away who is in charge, who can edit and the duty of one folder or note, which then follows the folder above. A lock, the limit for agents and the priority stay." },
  input: shape({ path: place }), writes: [writes(places, { fields: ["owners", "edits", "editors", "duty"] })], uses: [files],
  refuses: { missing: { zh: "这里没有设置规则。", en: "No rule is set here." } },
  says: ({ path }, language, nameOf) => language === "zh" ? `移除${named(path, nameOf)}的规则` : `Remove the rule of ${named(path, nameOf)}`,
  saysField: "path",
  replaces: ["team/orbit-identity/operation/access.remove"],
});
export const protectPlace = operation({
  id: "access.protect", feature: "access.protect", does: "write", agent: "never", with: [ensureFile],
  name: { zh: "锁定或限制 Agent", en: "Lock, or keep agents out" },
  what: { zh: "锁定后，解锁前谁都不能修改或删除；也可以只让 Agent 不能修改。文件夹对其中所有内容有效。", en: "Locked, it is changed or deleted by nobody until it is unlocked; or only agents may not change it. A folder means all that lies in it." },
  input: shape({ path: place, locked: maybe(places.fields.locked), agents: maybe(one({ ...agentsWords, above: asAbove })) }),
  writes: [writes(places, { create: true, fields: ["path", "note", "locked", "agents"] })],
  uses: [files],
  refuses: { "no-place": noRule, "no-file": updateRule.refuses!["no-file"]!, unavailable: { zh: "已经是这样了。", en: "It is so already." } },
  says: ({ path, locked, agents }, language, nameOf) => {
    const on = named(path, nameOf);
    if (locked !== undefined && locked !== null) return language === "zh" ? `${locked ? "锁定" : "解锁"}${on}` : `${locked ? "Lock" : "Unlock"} ${on}`;
    return language === "zh" ? `${agents === "never" ? "不让" : "允许"} Agent 修改${on}` : `${agents === "never" ? "Keep agents out of" : "Let agents change"} ${on}`;
  },
});
export const setPriority = operation({
  id: "access.set-priority", feature: "access.note-policy", does: "write", agent: "may", with: [ensureFile],
  name: { zh: "设置笔记优先级", en: "Set the priority of a note" },
  what: { zh: "设置或清除一篇笔记的优先级。能修改笔记的人都可以设置。", en: "Sets or clears the priority of a note. Whoever may edit the note may do it." },
  input: shape({ path: place, priority: one({ none: { zh: "无", en: "None" }, ...priorities }) }),
  writes: [writes(places, { create: true, fields: ["path", "note", "priority"] })],
  uses: [files],
  refuses: { "no-place": { zh: "只有笔记有优先级。", en: "Only notes have a priority." }, "no-file": updateRule.refuses!["no-file"]! },
  says: ({ path }, language, nameOf) => language === "zh" ? `设置${named(path, nameOf)}的优先级` : `Set the priority of ${named(path, nameOf)}`,
  saysField: "path",
  replaces: ["team/orbit-identity/operation/document.update"],
  example: { input: { path: "Projects/Delta.md", priority: "high" } },
});

/** Asked by access itself when folders were renamed or moved on this device, so that their rules don't stay behind. Nobody else may call it. All moves of one moment come together, so that two folders can swap their names. */
export const carryRules = operation({
  id: "access.carry-rules", feature: "access.rule-rename", does: "write", agent: "may",
  name: { zh: "让规则跟随文件夹", en: "Take the rules along with a folder" },
  what: { zh: "文件夹在本机改名或移动后，更新其中各条规则的路径，规则内容不变。移入私人文件夹时，规则改为私密记录。", en: "After folders were renamed or moved on this device, gives the rules in them their new path and changes nothing else. A rule that goes into a private folder becomes a private record." },
  input: shape({ moves: list(shape({ from: text(1_000), to: text(1_000) }), 5_000), private: flag({ zh: "处理私密记录", en: "The private records, not the shared ones" }) }),
  output: shape({ carried: whole(0, 1_000_000) }), writes: [writes(places, { create: true, fields: ["path", "locked", "agents"] })], uses: [files],
  says: ({ moves: [first, ...more] }, language) => {
    const one = first ? language === "zh" ? `让“${first.from}”的规则跟随到“${first.to}”` : `Take the rules of “${first.from}” along to “${first.to}”` : "";
    return !more.length ? one : language === "zh" ? `${one}等 ${more.length + 1} 处` : `${one} and ${more.length} more`;
  },
});

export const enforceRules = setting({
  id: "access.enforce-rules", feature: "access.enforce", for: "team", level: "main", agent: "asks", at: "team/rules", order: 10, type: flag(), normal: false, unverified: true, when: { workspace: "team", role: "maintainer" },
  name: { zh: "强制执行编辑规则", en: "Enforce folder edit rules" },
  replaces: [{ key: "team/orbit-identity/setting/access.enforce", read: was => typeof was === "boolean" ? was : undefined }],
  what: { zh: "不让修改时，笔记以只读打开，同步也会拦下越权的修改。", en: "When edits are stopped, such notes open read-only and sync holds back edits against the rules." },
  says: {
    on: { zh: "成员修改受保护的文件夹时，Orbit {不让修改}。", en: "When a member edits a protected folder, Orbit {stops the edit}." },
    off: { zh: "成员修改受保护的文件夹时，Orbit {只提醒，不阻止}。", en: "When a member edits a protected folder, Orbit {reminds him and lets it through}." },
  },
  words: [
    { zh: "权限 只读 锁定 编辑规则 保护 维护者 禁止修改", en: "permissions read only lock edit rules enforce protect maintainer" },
    { zh: "笔记被锁住不能编辑 为什么提示只读", en: "note is read only cannot edit locked" },
  ],
});

const protectWay = (id: string, input: { readonly locked?: boolean; readonly agents?: "never" | "may" }, name: Words, icon: string, order: number) =>
  way("menu", protectPlace, { id: `access.${id}-file`, at: "file", group: "open", input, name, icon, order, menuGroup: 3 });

export const editRequests = collection({
  id: "access.requests", feature: "access.ask", name: { zh: "修改申请", en: "Requests to edit" },
  key: { request: key("edit-request") },
  fields: { task: maybe(key("task")) },
});

export const askToEdit = operation({
  id: "access.ask", feature: "access.ask", does: "write", agent: "may", when: { workspace: "team" }, with: [createTask, ensureFile],
  name: { zh: "申请修改", en: "Ask to edit" },
  what: { zh: "为负责人新建一个任务，说明谁想修改哪些笔记。这不会授予权限；同一申请未处理时不会重复新建。", en: "Makes a task for whoever is in charge that says who would like to edit which notes. It gives no right, and the same request isn't made twice while it is open." },
  input: shape({ paths: list(place, 50), why: maybe(text(500, { zh: "想修改什么", en: "What he would like to change" })) }),
  output: shape({ tasks: list(key("task"), 50), open: list(key("task"), 50, { zh: "此前已申请、尚未处理", en: "Asked before and still open" }) }), writes: [writes(editRequests, { create: true, fields: ["task"] })],
  refuses: { nobody: { zh: "这里没有负责人，也不知道维护者是谁。", en: "Nobody is in charge here, and no maintainer is known." }, "may-already": { zh: "你可以直接修改。", en: "You can edit it already." } },
  says: ({ paths }, language, nameOf) => {
    const first = named(paths[0] ?? "", nameOf);
    return language === "zh" ? `申请修改${first}${paths.length > 1 ? `等 ${paths.length} 处` : ""}` : `Ask to edit ${first}${paths.length > 1 ? ` and ${paths.length - 1} more` : ""}`;
  },
});

const whichPlace = shape({ path: maybe(place), review: maybe(flag()) });
export const openAccess = operation({
  id: "access.open", feature: "access.rules", does: "read", agent: "may",
  name: { zh: "查看谁能修改这篇笔记", en: "Show who can edit this note" },
  what: { zh: "打开一个文件夹或笔记的权限窗口。", en: "Opens the window that says who can edit a folder or note." },
  input: shape({ path: place }), output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
});
export const accessWindow = dialog({
  id: "access.window", feature: "access.rules", name: { zh: "谁能修改", en: "Who can edit" }, icon: "lock-keyhole", size: "medium", input: whichPlace,
});
export const foldersPart = settingsPart({
  id: "access.folders", feature: "access.change-rule", at: "team/rules", name: { zh: "文件夹的编辑规则", en: "Edit rules of folders" }, icon: "folder-lock", when: { workspace: "team" },
});
/** Names that came from an older version give no right until a maintainer has said once that they are these people. */
export const confirmPeople = operation({
  id: "access.confirm-people", feature: "access.previous-assignments", does: "write", agent: "never", when: { workspace: "team", role: "maintainer" },
  name: { zh: "确认旧规则中的人", en: "Confirm the people in old rules" },
  what: { zh: "确认从旧版带来的负责人和编辑者就是现在的这些成员，之后他们可以修改。", en: "Says that the people named in rules from an older version are these members. From then on they can edit." },
  input: shape({ paths: list(place, 200) }), writes: [writes(places, { fields: ["owners", "editors", "edits"] })],
  refuses: {
    unclear: { zh: "有人尚未识别或重名。请先核对身份，再确认权限。", en: "A name is unknown or shared by two people. Check their identities before confirming access." },
    changed: { zh: "规则已更改，请重新查看。", en: "The rule changed. Read it again." },
  },
  says: ({ paths }, language) => language === "zh" ? `确认 ${paths.length} 条规则中的人` : `Confirm the people in ${paths.length} ${paths.length === 1 ? "rule" : "rules"}`,
});

export interface HeldBack extends Why {
  readonly path: string;
  readonly because: string | null;
}

export const pushAttestations = collection({
  id: "access.push-attestations",
  feature: "access.enforce",
  name: { zh: "推送作者证明", en: "Push author attestations" },
  key: { attestation: key("attest") },
  fields: {
    base: text(80),
    files: list(shape({ path: text(1_000), before: orNull(text(80)), after: orNull(text(80)) }), 5_000),
  },
});
export const attestPush = operation({
  id: "access.attest-push",
  feature: "access.enforce",
  does: "write",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "记录推送作者证明", en: "Record push author attestation" },
  what: { zh: "推送共享文件前写入由本机密钥签名的作者证明。", en: "Writes a device-signed author attestation before pushing shared files." },
  input: shape({
    base: text(80),
    files: list(shape({ path: text(1_000), before: orNull(text(80)), after: orNull(text(80)) }), 5_000),
  }),
  writes: [writes(pushAttestations, { create: true, fields: ["base", "files"] })],
  says: ({ files }, language) =>
    language === "zh" ? `记录 ${files.length} 个文件的推送作者证明` : `Record push author attestation for ${files.length} files`,
});
export const incomingApprovals = collection({
  id: "access.incoming-approvals",
  teamRight: "member",
  feature: "access.enforce",
  name: { zh: "已核准的到达修改", en: "Approved incoming changes" },
  key: { approval: key("approve") },
  fields: {
    commit: text(80),
    path: text(1_000),
    after: maybe(text(80)),
    target: text(1_000),
  },
});
export const approveIncoming = operation({
  id: "access.approve-incoming",
  feature: "access.enforce",
  does: "write",
  agent: "asks",
  when: { workspace: "team" },
  name: { zh: "采用到达的修改", en: "Keep an arriving change" },
  what: { zh: "负责人决定采用被拦下的到达修改，使团队其他设备同步接受这一版本。", en: "Records that whoever looks after a place chose to keep a held incoming change so every device accepts it." },
  input: shape({
    entries: list(shape({ commit: text(80), path: text(1_000), after: orNull(text(80)), target: text(1_000) }), 200),
  }),
  writes: [writes(incomingApprovals, { create: true, fields: ["commit", "path", "after", "target"] })],
  says: ({ entries }, language) => {
    const first = entries[0]?.path ?? "";
    return language === "zh" ? `采用到达修改“${first}”` : `Keep arriving change "${first}"`;
  },
});

export interface IncomingCheck {
  readonly against: readonly IncomingHoldInfo[];
  /** Whose rules count isn't proven on this device yet, so these can't be judged. That never counts as allowed. */
  readonly pending: readonly string[];
  /** Nothing readable forbids these, but the record of the rules at their commit is missing or can't be read. That never counts as allowed either. */
  readonly unread: readonly string[];
}
export interface Going {
  send(files: readonly Moving[], signal: AbortSignal): Promise<readonly HeldBack[]>;
  receive?(files: readonly Moving[], signal: AbortSignal): Promise<IncomingCheck>;
  attest?(batch: OutgoingBatch, signal: AbortSignal): Promise<{ readonly device: string } | null>;
  incomingInfo?(path: string): IncomingHoldInfo | null;
  watch(changed: () => void): () => void;
  readonly audit: ((commit: SentChange) => Promise<void>) | undefined;
}
export const goingRule = point<Record<string, never>, Going>({ id: "access.going", feature: "access.commit-hold", eager: true, name: { zh: "哪些修改暂不发出", en: "Which changes wait on this device" } });

export const crossings = collection({
  id: "access.crossings", feature: "access.crossings", place: "device", most: 200, key: { crossing: key("crossing") }, shownAs: "path",
  fields: { path: text(1_000), person: maybe(person), at: maybe(moment()), rule: from, commit: text(80) },
});
const crossing = shape({ crossing: key("crossing"), path: text(1_000), person: orNull(person), at: moment(), rule: from, commit: text(80) });
export const listCrossings = operation({
  id: "access.list-crossings", feature: "access.crossings", does: "read", agent: "may", when: { workspace: "team", role: "maintainer" },
  name: { zh: "列出越过规则的修改", en: "List changes against the rules" },
  what: { zh: "列出从别处到达、违反编辑规则的修改；可前往同步页对比、退回或采用。", en: "Lists changes that arrived from elsewhere against the edit rules; review, compare, take back or keep them on the Sync page." },
  input: shape({}), output: shape({ rows: list(shape({ ...crossing.fields, revision: text<Revision>(1_600) }), 200) }),
});
export const clearCrossings = operation({
  id: "access.clear-crossings", feature: "access.crossings", does: "write", silent: true, agent: "never", when: { workspace: "team", role: "maintainer" },
  name: { zh: "清空已看过的列表", en: "Clear the list" }, what: { zh: "清空越过规则的修改列表，文件不变。", en: "Clears the list of changes against the rules. No file changes." },
  input: shape({ seen: list(key("crossing"), 200) }), writes: [writes(crossings, { delete: true })],
});

export const noteCrossings = operation({
  id: "access.note-crossings", feature: "access.crossings", does: "write", silent: true, agent: "may", when: { workspace: "team", role: "maintainer" },
  name: { zh: "记录越过规则的修改", en: "Record changes against the rules" },
  what: { zh: "同步时在本机记录需要维护者核对的提交，不更改文件。", en: "During sync, keep a local record of commits to review without changing files." },
  input: shape({ rows: list(crossing, 200) }),
  writes: [writes(crossings, { create: true })],
});

export const ruleCreated = event({ id: "access.rule-created", feature: "access.history", of: places, is: "created",
  name: { zh: "已设置权限", en: "Permissions set" } });
export const ruleChanged = event({ id: "access.rule-changed", feature: "access.history", of: places, is: "changed",
  name: { zh: "已修改权限", en: "Permissions changed" }, replaces: ["team/orbit-identity/event/orbit-access:changed"] });

export const oldPlaceWriter = oldWriter(places, "access.policy-lines");

export const accessModule = contract({
  id: "access", fixed: true, guards: true,
  name: { zh: "权限", en: "Permissions" },
  what: { zh: "说明谁能修改文件夹、笔记和记录，并在写入、撤销或选择版本之前按同一规则检查。", en: "Says who may change a folder, a note or a record, and asks the same rules before a change, an undo or a choice between versions." },
  events: [ruleChanged, ruleCreated],
  collections: [crossings, incomingApprovals, places, pushAttestations, editRequests], reads: [known, settings], writeReads: [tasks, decisions], settings: [enforceRules], points: [goingRule, accessReads, placeRules, recordRules, sightRules, touches],
  operations: { approveIncoming, askToEdit, attestPush, carryRules, checkAccess, clearCrossings, confirmPeople, deleteRule, importTeamPlaces: oldPlaceWriter.team, importSoloPlaces: oldPlaceWriter.solo, listCrossings, listPlaces, noteCrossings, openAccess, protectPlace, setPriority, updateRule },
  gives: [
    give(kinds, { id: "access.block", feature: "access.rules-block", order: 68, data: {
      name: "access", icon: "folder-lock", words: { zh: "编辑权限", en: "Edit permissions" }, teamOnly: true,
      when: { zh: "显示共享文件夹和笔记的负责人、职责与编辑规则。", en: "Show who looks after shared folders and notes, their responsibilities and who can edit." },
      examples: [{ zh: "access: 编辑权限\nunder: 财务", en: "access: Edit permissions\nunder: Finance" }],
    } }),
    foldersPart,
    give(goingRule, { id: "access.going", feature: "access.commit-hold", data: {} }),
    { ...recordRule(incomingApprovals, "owner"), id: "access.incoming-approvals" as const },
    protectWay("keep-agents-out", { agents: "never" }, { zh: "不让 Agent 修改", en: "Keep agents out" }, "bot-off", -1),
    protectWay("let-agents-in", { agents: "may" }, { zh: "允许 Agent 修改", en: "Let agents change it" }, "bot", -1),
    command(protectPlace, { id: "access.lock", needs: "note", input: { locked: true }, icon: "lock", name: { zh: "锁定这篇笔记", en: "Lock this note" } }),
    protectWay("lock", { locked: true }, { zh: "锁定", en: "Lock" }, "lock", -2),
    give(oldKinds, { id: "access.old", feature: "access.read-recovery", data: { feature: oldPlaceWriter.team.feature } }),
    command(openAccess, { needs: "note", when: { workspace: "team" }, icon: "lock-keyhole", replaces: ["team/orbit-identity/command/open-access", "team/orbit-identity/command/set-document-policy"] }),
    way("menu", openAccess, { id: "access.open-file", at: "file", group: "open", when: { workspace: "team" }, icon: "lock-keyhole", name: { zh: "谁能修改…", en: "Who can edit…" }, menuGroup: 3 }),
    give(pathRules, { id: "access.path-rule", feature: "access.lifecycle-right", data: {} }),
    { ...recordRule(places, "owner"), id: "access.places" as const },
    way("menu", openAccess, { id: "access.protection", at: "file", when: { workspace: "solo" }, group: "open", icon: "lock-keyhole", name: { zh: "编辑权限…", en: "Editing permissions…" }, menuGroup: 3 }),
    recordRule(pushAttestations, (change, by) => recordAccess(!by.agent && change.is === "create")),
    give(accessReads, { id: "access.reads", feature: "access.check", data: {} }),
    recordRule(editRequests, (change, by) => change.is === "create" || change.before.$.made.by?.person === by.person
      ? { yes: true }
      : { yes: false, code: "not-yours", says: { zh: "只有申请人才能更改申请。", en: "Only the requester can change this request." } }),
    touching(setPriority, ({ path }) => [{ does: "edit", path }]),
    command(protectPlace, { id: "access.unlock", needs: "note", input: { locked: false }, icon: "lock-open", name: { zh: "解锁这篇笔记", en: "Unlock this note" } }),
    protectWay("unlock", { locked: false }, { zh: "解锁", en: "Unlock" }, "lock-open", -2),
    accessWindow,
  ],
  skill: {
    zh: "修改笔记前可用 access.check 查询能否修改。被拒绝时不要换一种方式写入：告诉本人原因和可以询问的人。锁定和对 Agent 的限制只能由本人解除。",
    en: "Before you change a note, access.check says whether you may. If it is refused, don't look for another way to write: tell your person why and whom to ask. Only a person takes away a lock or lets agents in again.",
  },
});

/** The panes of one open note. The host treats editor, properties and title alike, also in a second window. */
export interface LockPane {
  path(): string;
  /** The text can still be read, selected and copied. */
  lock(on: boolean): void;
}
export interface NoteLock {
  /** For each pane that shows a note, and again when the note in it changes. What it returns runs when the pane goes. */
  watch(shown: (pane: LockPane) => () => void, hint?: (path: string) => string | null): () => void;
}
export const noteLock = service<NoteLock>("host.note-lock", { zh: "此处无法锁定笔记。", en: "Notes can’t be locked here." }, ["access"]);
