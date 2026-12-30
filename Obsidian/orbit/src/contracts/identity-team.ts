import {
  collection, dialog, each, files, flag, json, key as recordKey, list, maybe, moment, one, operation, orNull, point, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { AnyOperation, By, Eye, Json, Of, Stamp, Words } from "../kernel/index.ts";

export type PersonId = By["person"];
export const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;
export const personOfLogin = (login: string): PersonId => `gh-${login.trim().replace(/^@/, "").toLowerCase()}`;
export type AgentId = NonNullable<By["agent"]>["id"];
export type DeviceId = NonNullable<Stamp["device"]>;
export type KeyText = string;
export type GroupId = string;
export type OldName = `old:${string}`;
export type Source = KeyText | OldName;

const deviceId = text(64), agentId = text(40);
const source = text<Source>(200, {
  zh: "设备的签名密钥，或旧记录里的名字，如 old:personal:me",
  en: "The key of a device, or a name in old records such as old:personal:me",
});

export const teamLimits = { people: 1_000, name: 60, names: 100, ids: 100, groups: 200, inGroup: 500 } as const;

const team = { workspace: "team" } as const;
const personName = text(teamLimits.name, { zh: "显示的名字", en: "The name that is shown" });
const who = text<PersonId>(80, { zh: "成员的编号", en: "The ID of a member" });
const groupKey = recordKey("group", { zh: "哪个小组", en: "Which group" });

/** Who the people behind the names are. It only names them: whom a device lets in stands in `known`, and nothing leads from here to there. */
export const people = collection({
  id: "identity.people",
  feature: "identity.members", proven: true,
  name: { zh: "成员名单", en: "List of members" },
  key: { person: who },
  shownAs: "name",
  quiet: ["hue"],
  fields: {
    name: personName,
    was: each(text(teamLimits.name), teamLimits.names),
    /** Person IDs that say "this is me". One counts only if he wrote it himself. */
    ids: each(text<PersonId>(80), teamLimits.ids),
    hue: maybe(whole(0, 359)),
    left: maybe(moment()),
  },
});

export const groups = collection({
  id: "identity.groups",
  feature: "identity.groups",
  name: { zh: "小组", en: "Member groups" },
  key: { group: groupKey },
  shownAs: "name",
  fields: { name: personName, members: each(text<PersonId>(80), teamLimits.inGroup) },
});

export const memberFolders = collection({
  id: "identity.folders",
  feature: "identity.member-folders",
  name: { zh: "成员文件夹", en: "Member folders" },
  key: { person: who },
  fields: { own: maybe(text(1_000)), weekly: maybe(text(1_000)) },
});

export const whichFolder = one({ own: { zh: "成员文件夹", en: "His own folder" }, weekly: { zh: "周报文件夹", en: "His folder for weekly reports" } });
export type WhichFolder = Of<typeof whichFolder>;
const folderAt = text(1_000);

/** A move of my own folder that this device has begun. It is written down first, so that a start after a crash knows of it. Without `to` nothing is on its way. */
export const folderMoves = collection({
  id: "identity.folder-moves",
  feature: "identity.member-folders",
  name: { zh: "这台设备正在移动的文件夹", en: "Folders that this device is moving" },
  place: "device",
  key: { which: text<WhichFolder>(10) },
  fields: { person: maybe(text(80)), from: maybe(folderAt), to: maybe(folderAt) },
});

const byOrbit = { feature: "identity.member-folders", agent: "may", when: team } as const;
export const keepFolders = operation({
  ...byOrbit, id: "identity.keep-folders", does: "reach", uses: [files],
  name: { zh: "整理我的文件夹", en: "Keep my folders in place" },
  what: { zh: "由 Orbit 自己调用：记下我的文件夹，改名后把它们移到新名字下。只移动本人的文件夹。", en: "Called by Orbit itself: notes where my folders are and moves them when my name has changed. It moves nobody else’s." },
  input: shape({}),
  says: (_, language) => language === "zh" ? "整理我的文件夹" : "Keep my folders in place",
});
export const planFolder = operation({
  ...byOrbit, id: "identity.plan-folder", does: "write", silent: true,
  name: { zh: "记下要移动的文件夹", en: "Note a folder move" },
  what: { zh: "由 Orbit 自己调用。", en: "Called by Orbit itself." },
  input: shape({ which: whichFolder, person: who, from: maybe(folderAt), to: maybe(folderAt) }),
  writes: [writes(folderMoves, { create: true, fields: ["person", "from", "to"] })],
});
export const updateFolders = operation({
  ...byOrbit, id: "identity.update-folders", does: "write",
  name: { zh: "记下文件夹的位置", en: "Note where folders are" },
  what: { zh: "记录自己的文件夹位置，或跟踪已观察到的成员文件夹移动，不移动文件。", en: "Record your own folder paths or follow an observed move of a member’s folder. This moves no files." },
  input: shape({ folders: list(shape({ person: who, own: maybe(folderAt), weekly: maybe(folderAt) }), teamLimits.people) }),
  writes: [writes(memberFolders, { create: true, fields: ["own", "weekly"] })],
  says: (_, language) => language === "zh" ? "记下成员文件夹的位置" : "Note where the folders of members are",
});
export const takeFolder = operation({
  id: "identity.take-folder", feature: "identity.member-folders", does: "write", agent: "never", when: team,
  name: { zh: "这是我的文件夹", en: "This folder is mine" },
  what: { zh: "那里已经有一个文件夹：说明它就是我的。文件不变。", en: "A folder stands there already: say that it is mine. No file changes." },
  input: shape({ which: whichFolder, path: folderAt }),
  writes: [writes(memberFolders, { create: true, fields: ["own", "weekly"] })],
  refuses: {
    "not-there": { zh: "请先加入团队。", en: "Join the team first." },
    theirs: { zh: "这是另一位成员的文件夹。", en: "This is the folder of another member." },
  },
  says: ({ path }, language) => language === "zh" ? `把“${path}”作为我的文件夹` : `Use "${path}" as my folder`,
});

/** The ID of somebody who hasn't joined carries his name, so every device makes the same one, and it can be read when his entry is gone. */
export const idOfUsername = personOfLogin;
export const idOfName = (name: string): PersonId => `name:${name.trim().normalize("NFKC").toLowerCase()}`;

/** What stands behind a name: a device that I confirmed; his own word; several devices that say it while I confirmed only another one; nobody yet; only a line in a note. */
export type Standing = "confirmed" | "says-so" | "disputed" | "nobody" | "in-a-note";

export interface Member {
  readonly key: PersonId;
  readonly name: string;
  /** Earlier names and the GitHub username: they find him, nothing is written with them. */
  readonly also: readonly string[];
  /** Every ID under which he has written or been named, the key among them. */
  readonly ids: readonly PersonId[];
  readonly hue: number;
  readonly me: boolean;
  readonly left: boolean;
  readonly stands: Standing;
}
export interface MemberGroup {
  readonly key: GroupId;
  readonly name: string;
  readonly members: readonly PersonId[];
}
export interface Members {
  /** Everybody one can choose, by name; who has left stands at the end. Alone it is empty. */
  list(): readonly Member[];
  of(id: PersonId): Member | null;
  groups(): readonly MemberGroup[];
  folder(id: PersonId, which: "own" | "weekly"): string | null;
}
/** Whom one can choose, mention or give something to. `identityChanged` says when to ask again. */
export const members = point<Record<string, never>, Members>({
  id: "identity.members",
  feature: "identity.members",
  name: { zh: "成员", en: "Members" },
  eager: true,
});

export const memberRefusals = {
  shape: {
    zh: "名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。",
    en: "A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end.",
  },
  username: { zh: "GitHub 用户名只有字母、数字和单个连字符。", en: "A GitHub username has only letters, digits and single hyphens." },
  everyone: { zh: "这个名字用来提及所有人，请换一个。", en: "This name is for mentioning everyone. Choose another one." },
  taken: { zh: "另一位成员现在或以前用这个名字，请换一个。", en: "Another member has this name now or had it before. Choose another one." },
  "his-own": { zh: "他已经自己加入，名字由他自己修改。", en: "He has joined himself, so only he changes his name." },
  maintainer: { zh: "只有本人或维护者可以这样做。", en: "Only he himself or a maintainer can do this." },
  joined: { zh: "已经有人以这个名字加入，不能从名单中删除。", en: "Somebody has joined under this name, so it can’t be deleted from the list." },
  "joined-elsewhere": {
    zh: "已经有人在另一台设备上以这个名字加入。如果那也是你，请先说明那台设备是你的。",
    en: "Somebody has joined under this name on another device. If that is you too, say first that the device is yours.",
  },
  "not-there": { zh: "名单里没有这个人，或者记录还没有到。", en: "Nobody of that ID is in the list, or the record hasn’t arrived." },
  "no-group": { zh: "没有这个小组，或者记录还没有到。", en: "There is no such group, or its record hasn’t arrived." },
} as const;

export const invite = operation({
  id: "identity.invite",
  feature: "identity.invite",
  does: "read",
  agent: "may",
  when: team,
  name: { zh: "获取邀请链接", en: "Get invitation link" },
  what: { zh: "用本机的公钥和名字生成链接，只打开核对窗口，不会授权。", en: "Make a link with this device’s public key and name. It opens the question and grants nothing." },
  input: shape({}),
  output: shape({ address: text(4096) }),
});

export const join = operation({
  id: "identity.join",
  feature: "identity.join",
  does: "write",
  agent: "never",
  when: team,
  name: { zh: "用这个名字加入", en: "Join under this name" },
  what: {
    zh: "说明我在这个团队里是谁。只改变显示的名字，不会信任任何设备。再次使用就是改名，以前的名字仍然能找到我。",
    en: "Says who I am in this team. It changes the name that is shown and trusts no device. Used again it renames me, and my earlier names still find me.",
  },
  input: shape({
    name: personName,
    as: maybe(who, { zh: "名单里已有的我，例如旧版里的名字；不写就新加一位", en: "Myself as the list has me already, such as a name from the earlier version; without it I am added" }),
  }),
  output: shape({ person: who }),
  writes: [writes(people, { create: true, fields: ["name", "was", "ids", "hue", "left"] })],
  refuses: {
    shape: memberRefusals.shape, everyone: memberRefusals.everyone, taken: memberRefusals.taken,
    "joined-elsewhere": memberRefusals["joined-elsewhere"], "not-there": memberRefusals["not-there"],
  },
  says: ({ name }, language) => language === "zh" ? `以“${name}”加入` : `Join as "${name}"`,
  example: { input: { name: "Mei" } },
});

export const openMembers = operation({
  id: "identity.open-members",
  feature: "identity.members",
  does: "read",
  agent: "may",
  opens: "page",
  when: team,
  name: { zh: "查看团队成员", en: "Show team members" },
  what: { zh: "打开成员名单：谁在这个团队里，谁还没有加入；或者打开小组。", en: "Opens the list of members: who is in this team and who hasn’t joined yet. Or opens the groups." },
  input: shape({ groups: maybe(flag({ zh: "打开小组，而不是成员名单", en: "The groups instead of the list of members" })) }),
});

export const createMember = operation({
  id: "identity.create-member",
  feature: "identity.members",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "把名字加入名单", en: "Add names to the list" },
  what: {
    zh: "加入还没有自己加入的人。只用来显示和选择，不给任何权限；已经在名单里的保持不变。",
    en: "Adds people who haven’t joined themselves. It is for showing and choosing only and gives no right. Who is in the list already stays as he is.",
  },
  input: shape({
    members: list(shape({
      name: personName,
      username: maybe(text(39, { zh: "GitHub 用户名", en: "GitHub username" })),
      was: maybe(list(text(teamLimits.name), teamLimits.names, { zh: "以前的名字", en: "Earlier names" })),
    }), teamLimits.people, { zh: "要加入的人", en: "Whom to add" }),
  }),
  output: shape({ added: list(who, teamLimits.people) }),
  writes: [writes(people, { create: true, fields: ["name", "was", "hue"] })],
  refuses: { shape: memberRefusals.shape, username: memberRefusals.username, everyone: memberRefusals.everyone, taken: memberRefusals.taken },
  says: ({ members }, language) => {
    const [first] = members;
    if (members.length === 1 && first) return language === "zh" ? `把“${first.name}”加入名单` : `Add "${first.name}" to the list`;
    return language === "zh" ? `把 ${members.length} 个名字加入名单` : `Add ${members.length} names to the list`;
  },
  example: { input: { members: [{ name: "Bob", username: "bob" }] } },
});

export const updateMember = operation({
  id: "identity.update-member",
  feature: "identity.members",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "修改名单里的人", en: "Change somebody in the list" },
  what: {
    zh: "修改还没有自己加入的人的名字，或说明某人已经离开、又回来了。只改变显示；要停止他的设备，请移除设备。",
    en: "Changes the name of somebody who hasn’t joined himself, or says that somebody has left or is back. It changes what is shown only. To stop his devices, remove them.",
  },
  input: shape({ person: who, name: maybe(personName), left: maybe(flag({ zh: "已经离开", en: "Whether he has left" })) }),
  writes: [writes(people, { fields: ["name", "was", "left"] })],
  refuses: {
    shape: memberRefusals.shape, everyone: memberRefusals.everyone, taken: memberRefusals.taken,
    "his-own": memberRefusals["his-own"], maintainer: memberRefusals.maintainer, "not-there": memberRefusals["not-there"],
  },
  says: ({ person, name, left }, language, nameOf) => name
    ? language === "zh" ? `把“${nameOf(person)}”改名为“${name}”` : `Rename "${nameOf(person)}" to "${name}"`
    : language === "zh" ? `说明“${nameOf(person)}”${left ? "已离开" : "又回来了"}` : `Say that "${nameOf(person)}" ${left ? "has left" : "is back"}`,
  saysField: "name",
});

export const deleteMember = operation({
  id: "identity.delete-member",
  feature: "identity.members",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "从名单中删除名字", en: "Delete a name from the list" },
  what: { zh: "删除没有人以它加入的名字，例如写错的。他写过和负责的内容不变。", en: "Deletes a name that nobody has joined under, such as a mistyped one. What he wrote and what he was given stays." },
  input: shape({ person: who }),
  writes: [writes(people, { delete: true })],
  refuses: { joined: memberRefusals.joined, "not-there": memberRefusals["not-there"] },
  says: ({ person }, language, nameOf) => language === "zh" ? `从名单中删除“${nameOf(person)}”` : `Delete "${nameOf(person)}" from the list`,
});

const some = (zh: string, en: string) => maybe(list(who, teamLimits.inGroup, { zh, en }));
export const createGroup = operation({
  id: "identity.create-group",
  feature: "identity.groups",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "新建小组", en: "New group" },
  what: { zh: "把几位成员放在一个名字下，用一个 @ 提及他们。", en: "Puts several members under one name, so that one @ mentions them." },
  input: shape({ name: personName, members: list(who, teamLimits.inGroup, { zh: "谁在小组里", en: "Who is in it" }) }),
  output: shape({ group: groupKey }),
  writes: [writes(groups, { create: true, fields: ["name", "members"] })],
  refuses: { shape: memberRefusals.shape, everyone: memberRefusals.everyone, taken: memberRefusals.taken },
  says: ({ name }, language) => language === "zh" ? `新建小组“${name}”` : `Create the group "${name}"`,
  saysField: "name",
  example: { input: { name: "Design", members: ["gh-bob"] } },
});

export const updateGroup = operation({
  id: "identity.update-group",
  feature: "identity.groups",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "修改小组", en: "Change a group" },
  what: { zh: "修改小组的名字，加入或移出成员。已经发出的提及不变。", en: "Changes the name of a group, or who is in it. Mentions that were sent stay as they were." },
  input: shape({ group: groupKey, name: maybe(personName), add: some("加入谁", "Whom to add"), remove: some("移出谁", "Whom to take out") }),
  writes: [writes(groups, { fields: ["name", "members"] })],
  refuses: { shape: memberRefusals.shape, everyone: memberRefusals.everyone, taken: memberRefusals.taken, "no-group": memberRefusals["no-group"] },
  says: ({ group }, language, nameOf) => language === "zh" ? `修改小组“${nameOf(group)}”` : `Change the group "${nameOf(group)}"`,
});

export const deleteGroup = operation({
  id: "identity.delete-group",
  feature: "identity.groups",
  does: "write",
  agent: "may",
  when: team,
  name: { zh: "删除小组", en: "Delete a group" },
  what: { zh: "小组不再出现在 @ 列表里。成员和已经发出的提及不变。", en: "The group no longer stands in the @ list. Its members and the mentions that were sent stay." },
  input: shape({ group: groupKey }),
  writes: [writes(groups, { delete: true })],
  refuses: { "no-group": memberRefusals["no-group"] },
  says: ({ group }, language, nameOf) => language === "zh" ? `删除小组“${nameOf(group)}”` : `Delete the group "${nameOf(group)}"`,
});

/** Whose card opens. With `device` and `at` it is the name on one record, and the card can say why it stands there. */
const cardOf = {
  person: text<PersonId>(80, { zh: "谁的编号", en: "The ID of the person" }),
  agent: maybe(agentId, { zh: "他的哪个 Agent；不写就是他本人", en: "Which agent of his; without it he himself" }),
  model: maybe(text(200)),
  device: maybe(deviceId, { zh: "写下这条记录的设备", en: "The device that wrote the record" }),
  at: maybe(moment()),
  old: maybe(text(200), { zh: "旧版记录的来源", en: "Where a record of an earlier version came from" }),
};
export const cardInput = shape(cardOf);
export type CardOf = Of<typeof cardInput>;

export const openCard = operation({
  id: "identity.open-card",
  feature: "identity.member-card",
  does: "read",
  agent: "may",
  name: { zh: "看看这是谁", en: "Show who this is" },
  what: { zh: "显示一个人或一个 Agent 是谁，手上有什么。", en: "Shows who a person or an agent is and what is in his hands." },
  input: cardInput,
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
});

const said = text(400);
export const getCard = operation({
  id: "identity.get-card",
  feature: "identity.member-card",
  does: "read",
  agent: "may",
  name: { zh: "这是谁", en: "Who this is" },
  what: {
    zh: "一个人或一个 Agent 是谁、手上有什么，以及记录上为什么写着这个名字。",
    en: "Who a person or an agent is, what is in his hands, and why a record shows this name.",
  },
  input: cardInput,
  output: shape({
    name: text(200),
    kind: one(["me", "person", "agent"]),
    says: orNull(said),
    /** What other modules know about him, each with the operation and the input that show it. */
    lines: list(shape({ id: text(80), says: said, opens: text(80), input: json(20_000) }), 20),
    /** What could not be read, so that nobody takes the lines for all there is. */
    missing: list(shape({ source: text(80), why: text(2_000) }), 20),
    because: list(said, 10),
    /** The device that wrote it, as the page of devices knows it; null for this one and where none is known. */
    source: orNull(source),
  }),
});
export type CardShown = Of<typeof getCard.output>;

/** The card of whoever wrote this; null where nobody is known. */
export const cardFor = ({ by, device, at, old }: Pick<Stamp, "by" | "device" | "at" | "old">): CardOf | null => by?.person ? {
  person: by.person,
  ...(by.agent ? { agent: by.agent.id, ...(by.agent.model ? { model: by.agent.model } : {}) } : {}),
  ...(device ? { device } : {}),
  ...(at ? { at } : {}),
  ...(old ? { old: old.from } : {}),
} : null;

export const cardDialog = dialog({
  id: "identity.card",
  feature: "identity.member-card",
  name: { zh: "这是谁", en: "Who this is" },
  icon: "contact-round",
  size: "small",
  input: cardInput,
});

/** One line on a card from the module that owns the matter: what there is, in words, and the input with which its operation shows it. Null where there is nothing. */
export interface CardLine {
  line(of: { readonly person: PersonId; readonly name: string; readonly ids: readonly PersonId[]; readonly agent: AgentId | null }, eye: Eye): Promise<{ readonly says: Words; readonly input: Json } | null>;
}
export interface CardLineData {
  readonly opens: AnyOperation;
  readonly confirm?: { readonly title: Words; readonly says: Words };
}
export const cardLines = point<CardLineData, CardLine>({
  id: "identity.card-lines",
  feature: "identity.member-card",
  name: { zh: "关于某人的一行", en: "A line about somebody" },
});
