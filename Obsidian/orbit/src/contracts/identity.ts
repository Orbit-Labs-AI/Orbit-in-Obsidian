import { touching } from "./access-touches.ts";
import {
  checked, collection, command, contract, files, flag, give, list, maybe, one, operation, orNull, named, point, Refusal as InvalidFolder, service, setting, settingsPart, shape, signal, statusItems, text, view, whole, writes,
} from "../kernel/index.ts";
import { dialog, each, json, key as recordKey, moment, way } from "../kernel/index.ts";
import type { AnyOperation, By, Eye, Json, Of, Stamp, Words } from "../kernel/index.ts";
import { waiting } from "./inbox.ts";

export type { By, Stamp };
export type PersonId = By["person"];
export const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;
export const personOfLogin = (login: string): PersonId => `gh-${login.trim().replace(/^@/, "").toLowerCase()}`;
export type AgentId = NonNullable<By["agent"]>["id"];
export type SessionId = NonNullable<NonNullable<By["agent"]>["session"]>;
export type DeviceId = NonNullable<Stamp["device"]>;
export type KeyText = string;
export type GroupId = string;

export type SigningPurpose = "identity" | "delivery";

export interface Signed {
  readonly line: string;
  readonly key: KeyText;
  readonly signature: string;
}

export interface FormerDevice {
  readonly id: DeviceId;
  readonly key: KeyText;
  readonly person?: PersonId | undefined;
  readonly retired?: true | undefined;
}

export type RenewWhy = "removed" | "person" | { readonly person: PersonId };

export interface ThisDevice {
  readonly id: DeviceId;
  readonly previous?: KeyText | undefined;
  readonly former?: readonly FormerDevice[] | undefined;
  readonly others?: readonly KnownPerson[] | undefined;
  readonly key: KeyText | null;
  readonly name?: string;
  readonly form?: "computer" | "phone" | "tablet";
  readonly called?: string;
  sign(purpose: SigningPurpose, line: string): Promise<Signed>;
  renew(why: RenewWhy): Promise<void>;
}

const person = text(80), deviceId = text(64), keyText = text(60), agentId = text(40);

export const heardRoom = { keys: 500, by: 100 } as const;
const heard = named(list(keyText, heardRoom.by), heardRoom.keys);

export const localAgent = shape({ id: agentId, name: text(80), answers: flag() });
export type LocalAgent = Of<typeof localAgent>;

export const card = shape({
  n: whole(1, 1e9),
  key: keyText,
  device: deviceId,
  person,
  name: text(40),
  form: one(["computer", "phone", "tablet"]),
  called: text(80),
  agents: list(localAgent, 20),
  knows: list(keyText, 500),
  gone: list(keyText, 500),
  heard: maybe(heard),
  settles: maybe(list(text(100), 100)),
});
export type Card = Of<typeof card>;

export const devices = collection({
  id: "identity.devices",
  feature: "identity.devices",
  name: { zh: "设备记录", en: "Device records" },
  key: { key: keyText },
  fields: { line: text(60_000), signature: text(100) },
  replaces: ["team/orbit-identity/record/Collaboration/state/devices/<login>--<device>.json"],
});

export type OldName = `old:${string}`;
export type Source = KeyText | OldName;

export const known = collection({
  id: "identity.known",
  feature: "identity.trust",
  name: { zh: "这台设备认识的设备", en: "Devices known here" },
  place: "device",
  key: { source: text<Source>(200) },
  fields: {
    home: maybe(keyText),
    self: flag(),
    autoName: maybe(flag()),
    answer: maybe(one(["yes", "words", "no"])),
    whose: maybe(person),
    gone: flag(),
    card: maybe(card),
    agents: maybe(list(localAgent, 20)),
    heard,
    kept: list(keyText, 500),
    conflict: flag(),
  },
});

const source = text<Source>(200, {
  zh: "设备的签名密钥，或旧记录里的名字，如 old:personal:me",
  en: "The key of a device, or a name in old records such as old:personal:me",
});
const key = text(60, { zh: "设备的签名密钥", en: "The key of the device" });


export const identityRefusals = {
  "person-only": { zh: "只有你本人可以停止信任这台设备。", en: "Only you can stop trusting this device." },
  unknown: { zh: "这台设备的记录还没有到，或者签名对不上", en: "The record of this device hasn’t arrived, or its signature doesn’t fit" },
  gone: { zh: "这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码", en: "This device was removed for good. Start it anew over there; it gets a new comparison code" },
  self: { zh: "这就是你正在使用的设备", en: "This is the device you are using" },
  taken: { zh: "另一台设备已经使用这个编号，请不要确认", en: "Another device already goes by this ID. Don’t say yes to it" },
  over: { zh: "Orbit 正要在这台设备上重新开始，请稍后再试", en: "Orbit is about to start anew on this device. Try again in a moment" },
  "look-again": { zh: "你的另一台设备说它已经不是你的了，请先看一看", en: "Another device of yours says that it isn’t yours any more. Look at that first" },
} as const;

export const knownPerson = shape({
  id: person,
  name: orNull(text(80)),
  lastDay: text(20),
});
export type KnownPerson = Of<typeof knownPerson>;

export const here = shape({
  device: deviceId,
  key: orNull(keyText),
  code: orNull(text(20)),
  person,
  called: text(80),
  name: text(40),
  agents: list(localAgent, 20),
  stoppedBy: list(text(40), 100),
  stoppedKeys: list(keyText, 100),
  restoredConflict: flag(),
  waiting: whole(0, 1000),
  others: list(knownPerson, 50),
});
export type Here = Of<typeof here>;

export const elsewhereEntry = shape({
  source: keyText,
  device: text(40),
  state: one(["stopped", "lets", "unknown"]),
  knowsMe: flag(),
});
export type ElsewhereEntry = Of<typeof elsewhereEntry>;

export const deviceRow = shape({
  source,
  name: text(80),
  form: orNull(one(["computer", "phone", "tablet"])),
  code: orNull(text(20)),
  is: one(["this", "mine", "stopped", "gone", "was-mine", "not-mine", "waiting", "other"]),
  whose: orNull(person),
  stoppedBy: list(keyText, 100),
  knowsMe: flag(),
  removedMe: flag(),
  removedBefore: flag(),
  former: flag(),
  person: orNull(person),
  elsewhere: list(elsewhereEntry, 100),
  lastSeen: orNull(text(40)),
});
export type DeviceRow = Of<typeof deviceRow>;

export const place = shape({
  agent: agentId,
  name: text(80),
  person,
  device: deviceId,
  key: keyText,
  on: text(40),
  mine: flag(),
});
export type Place = Of<typeof place>;

const refreshed = ["home", "self", "autoName", "card", "agents", "heard", "conflict"] as const;
const refreshList = writes(known, { create: true, fields: refreshed });
const creditRecords = writes(known, { create: true, fields: [...refreshed, "whose"], only: { answer: ["words", "no", null] } });
const editList = writes(known, { create: true, fields: ["home", "self", "autoName", "answer", "whose", "gone", "card", "agents", "heard", "kept", "conflict"] });

export const confirmDevice = operation({
  id: "identity.confirm-device",
  feature: "identity.trust",
  does: "write",
  agent: "never",
  name: { zh: "确认这台设备", en: "Confirm this device" },
  what: { zh: "确认这台设备仍然属于你，解除已被移除设备的停用或恢复备份后的暂停。", en: "Confirms this device is still yours, clearing stops from removed devices or a pause after restoring a backup." },
  input: shape({ seen: maybe(list(keyText, 100)) }),
  writes: [editList],
  refuses: { "look-again": identityRefusals["look-again"], over: identityRefusals.over },
  says: (_, language) => language === "zh" ? "确认这台设备仍属于我" : "Confirm this device is still mine",
});

export const getIdentity = operation({
  id: "identity.get",
  feature: "identity.me",
  does: "read",
  agent: "may",
  name: { zh: "我在这里是谁", en: "Who I am here" },
  what: { zh: "这台设备、使用它的人、这台设备上的 Agent，以及有没有设备在等回答。", en: "This device, who uses it, agents on this device, and whether any device is waiting for a reply." },
  input: shape({}),
  output: here,
  replaces: ["team/orbit-identity/operation/identity.get"],
});

export const linkRecords = operation({
  id: "identity.link-records",
  feature: "identity.writer",
  does: "write",
  agent: "may",
  name: { zh: "是我写的", en: "I wrote that" },
  what: { zh: "那里写的内容显示为我写的。只改变名字，不给任何权限。", en: "What was written there shows my name. It changes the name only and gives no right." },
  input: shape({ source }),
  writes: [creditRecords],
  refuses: identityRefusals,
  says: (_, language) => language === "zh" ? "把那里写的显示为我写的" : "Show what was written there under my name",
});

export const listAgents = operation({
  id: "identity.list-agents",
  feature: "identity.agents",
  does: "read",
  agent: "may",
  name: { zh: "列出其他设备的 Agent", en: "List remote agents" },
  what: { zh: "哪些 Agent 在其他已信任的设备上接受这台设备的请求。", en: "Which agents answer this device on other trusted devices." },
  input: shape({}),
  output: list(place, 1000),
  replaces: ["team/orbit-notify/operation/notify.identities"],
});

export const listDevices = operation({
  id: "identity.list-devices",
  feature: "identity.devices",
  does: "read",
  agent: "may",
  name: { zh: "列出设备", en: "List devices" },
  what: { zh: "这个仓库里的设备、归谁，以及其他设备是否还接受它们。", en: "The devices in this vault, whose they are, and whether other devices still let them in." },
  input: shape({}),
  output: list(deviceRow, 1000),
});

const invitationInput = shape({ source: maybe(source), invitedBy: maybe(text(80)) });

export const openIdentity = operation({
  id: "identity.open",
  feature: "identity.overview",
  does: "read",
  agent: "may",
  name: { zh: "打开身份与设备", en: "Open identity and devices" },
  what: { zh: "显示我、我的 Agent 和我的设备。", en: "Shows me, my agents and my devices." },
  input: invitationInput,
});

export const removeDevice = operation({
  id: "identity.remove-device",
  feature: "identity.remove-device",
  does: "write",
  agent: "never",
  name: { zh: "移除设备", en: "Remove a device" },
  what: { zh: "在这台设备上立即停止它；已信任这台设备的其他设备在同步后也会停止它。它写过的内容保留，移除后不能恢复。", en: "Stops it on this device at once; other devices that trust this one stop it after syncing. What it wrote stays. It cannot be undone." },
  input: shape({ key }),
  writes: [editList],
  refuses: identityRefusals,
  says: (_, language) => language === "zh" ? "移除这台设备" : "Remove this device",
});

export const renewDevice = operation({
  id: "identity.renew-device",
  feature: "identity.trust",
  does: "write",
  agent: "never",
  name: { zh: "这台设备重新开始", en: "Start this device anew" },
  what: { zh: "得到新的签名密钥和核对码，其他设备要重新确认。用于被移除之后，或这台设备换人使用时。", en: "It gets a new signing key and comparison code, and other devices have to say yes again. For after a removal, or when somebody else uses this device from now on." },
  input: shape({
    before: one({
      me: { zh: "以前在这里写的是我", en: "I wrote here until now" },
      other: { zh: "以前在这里写的是别人", en: "Somebody else wrote here until now" },
    }),
    person: maybe(person),
  }),
  writes: [editList],
  refuses: { over: identityRefusals.over, unknown: { zh: "这台设备上找不到这位作者。", en: "That person is not in this device’s list." } },
  says: (_, language) => language === "zh" ? "让这台设备重新开始" : "Start this device anew",
});

export const setDevice = operation({
  id: "identity.set-device",
  feature: "identity.devices",
  does: "write",
  agent: "may",
  name: { zh: "更新这台设备的记录", en: "Update this device’s record" },
  what: { zh: "由 Orbit 自己调用：把这台设备的记录签名后写进仓库。", en: "Called by Orbit itself: signs the record of this device and writes it into the vault." },
  input: shape({}),
  writes: [writes(devices, { create: true, fields: ["line", "signature"] })],
  says: (_, language) => language === "zh" ? "更新这台设备的记录" : "Update this device’s record",
});

export const trustDevice = operation({
  id: "identity.trust-device",
  feature: "identity.trust",
  does: "write",
  agent: "never",
  name: { zh: "信任这台设备", en: "Trust this device" },
  what: { zh: "确认这台设备的归属：它可以请这里的 Agent 做事，在它上面写的按该身份标明作者。", en: "Confirms whose device this is: it may ask the agents here, and what is written on it is credited accordingly." },
  input: shape({ key, seen: maybe(list(keyText, 100)), person: maybe(person), also: maybe(list(shape({ key, seen: list(keyText, 100) }), 99)) }),
  writes: [editList],
  refuses: identityRefusals,
  says: (_, language) => language === "zh" ? "信任这台设备" : "Trust this device",
});

export const unlinkRecords = operation({
  id: "identity.unlink-records",
  feature: "identity.writer",
  does: "write",
  agent: "may",
  name: { zh: "不是我写的", en: "I didn’t write that" },
  what: { zh: "那里写的内容不再显示为我写的；如果是一台设备，它也不再受信任。", en: "What was written there no longer shows my name; if it is a device, it isn’t trusted any more either." },
  input: shape({ source, undecided: maybe(flag({ zh: "恢复为尚未认领", en: "Leave the author undecided" })) }),
  writes: [creditRecords],
  refuses: identityRefusals,
  says: (_, language) => language === "zh" ? "那里写的不算我写的" : "What was written there isn’t mine",
});

export const update = operation({
  id: "identity.update",
  feature: "identity.alias",
  does: "write",
  agent: "may",
  name: { zh: "修改名字", en: "Change a name" },
  what: { zh: "修改我的名字，或这台设备的名字。", en: "Changes my name, or the name of this device." },
  input: shape({ called: maybe(text(80)), device: maybe(text(40)) }),
  writes: [refreshList],
  refuses: { over: identityRefusals.over },
  says: ({ called, device }, language) => language === "zh" ? `改名为“${called ?? device ?? ""}”` : `Change the name to "${called ?? device ?? ""}"`,
});

export const updateAgent = operation({
  id: "identity.update-agent",
  feature: "identity.agents",
  does: "write",
  agent: "never",
  name: { zh: "设置这台设备上的 Agent", en: "Set an agent on this device" },
  what: { zh: "它的名字，以及它在这里是否接受其他设备的请求。只影响这台设备。", en: "Its name, and whether it answers other devices here. Concerns this device only." },
  input: shape({ agent: agentId, name: maybe(text(80)), answers: maybe(flag()) }),
  writes: [editList],
  refuses: { unknown: { zh: "请先给它一个名字", en: "Give it a name first" }, over: identityRefusals.over },
  says: ({ agent, name, answers }, language) => {
    const who = name?.trim() || (agent.toLowerCase() === "alphaino" ? "AlphainO" : "Agent");
    return answers === undefined || answers === null
      ? (language === "zh" ? `修改 ${who}` : `Change ${who}`)
      : language === "zh" ? `${who} 在这里${answers ? "开始" : "停止"}接受其他设备的请求` : `${who} ${answers ? "answers" : "no longer answers"} other devices here`;
  },
});

export const updateKnown = operation({
  id: "identity.update-known",
  feature: "identity.trust",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "读取设备记录", en: "Read the device records" },
  what: { zh: "由 Orbit 自己调用。", en: "Called by Orbit itself." },
  input: shape({}),
  writes: [refreshList],
});

export type Verdict =
  | {
      readonly ok: true;
      readonly key: KeyText;
      readonly device: DeviceId;
      readonly person: PersonId;
      readonly mine: boolean;
      readonly agent: AgentId | null;
    }
  | {
      readonly ok: false;
      readonly why: "broken" | "waiting" | "stopped" | "gone" | "other-name";
    };
export type Refusal = Extract<Verdict, { ok: false }>["why"];

export type AskCheck =
  | {
      readonly ok: true;
      readonly key: KeyText;
      readonly device: DeviceId;
      readonly person: PersonId;
      readonly mine: boolean;
      readonly agent: AgentId;
    }
  | {
      readonly ok: false;
      readonly why: Refusal | "elsewhere" | "off";
    };

export interface DeviceOwner {
  readonly key: KeyText;
  readonly device: DeviceId;
  readonly person: PersonId;
  readonly mine: boolean;
  readonly name: string;
  readonly standing: "this" | "alive" | "stopped" | "gone";
}

export interface Byline {
  readonly you: boolean;
  readonly name: string;
  readonly person: PersonId | null;
  readonly agent: { readonly name: string; readonly model: string | null; readonly mine: boolean } | null;
  readonly sure: "known" | "named" | "as-written" | "open";
  /** The colour of a member; without it he has none. */
  readonly hue?: number;
}

export type Wrote = { readonly by?: By | undefined; readonly device: DeviceId | null; readonly old?: unknown };

export interface IdentityReads {
  here(): Here;
  localAgents(): readonly LocalAgent[];
  owner(key: KeyText): DeviceOwner | null;
  byline(wrote: Wrote): Byline;
  who(id: PersonId, written: { readonly device: DeviceId | null; readonly old?: unknown }): PersonId | null;
  author(wrote: Wrote): PersonId | null;
  mine(): readonly PersonId[];
  places(): readonly Place[];
  verify(purpose: string, signed: Signed): Promise<Verdict>;
  isHere(to: { readonly device: DeviceId; readonly key: KeyText }): boolean;
  answers(agent: AgentId): boolean;
  mayAsk(
    purpose: string,
    signed: Signed,
    to: { readonly device: DeviceId; readonly key: KeyText; readonly agent: AgentId },
  ): Promise<AskCheck>;
  vouches(key: KeyText, device: DeviceId, person: PersonId): boolean;
}

export const identityReads = point<Record<string, never>, IdentityReads>({
  id: "identity.reads",
  feature: "identity.me",
  name: { zh: "谁是谁", en: "Who is who" },
  eager: true,
});

export const identityChanged = signal<null>({
  id: "identity.updated",
  feature: "identity.me",
  name: { zh: "身份信息有变化", en: "Identity changed" },
  replaces: ["team/orbit-identity/event/orbit-identity:changed"],
});

export interface IdentityHost {
  readonly id: DeviceId;
  readonly previous?: KeyText | undefined;
  readonly former?: readonly FormerDevice[] | undefined;
  readonly others?: readonly KnownPerson[] | undefined;
  readonly key: KeyText | null;
  sign(purpose: "identity", line: string): Promise<Signed>;
  renew(why: RenewWhy): Promise<void>;
}

export type FirstCard = Pick<Card, "name" | "form" | "called">;
export type IdentityForCore = Pick<IdentityReads, "vouches" | "mine">;

export const thisDevice = service<ThisDevice>(
  "host.this-device",
  { zh: "这台设备没有身份。", en: "This device has no identity." },
  ["identity", "delivery"],
);

export const identitySeed = service<FirstCard>(
  "host.identity-seed",
  { zh: "未提供这台设备的初始名称。", en: "No initial name was provided for this device." },
  ["identity"],
);

export interface AgentRef {
  readonly person: PersonId;
  readonly agent: AgentId;
}

export type Address =
  | { readonly to: "person"; readonly person: PersonId }
  | { readonly to: "agent"; readonly person: PersonId; readonly agent: AgentId }
  | { readonly to: "group"; readonly group: GroupId }
  | { readonly to: "everyone" };

export interface Candidate {
  readonly address: Address;
  readonly name: string;
  readonly also: readonly string[];
  readonly cannot: null | "not-here";
}

export const teamLimits = { people: 1_000, name: 60, names: 100, ids: 100, groups: 200, inGroup: 500 } as const;

const team = { workspace: "team" } as const;
const personName = text(teamLimits.name, { zh: "显示的名字", en: "The name that is shown" });
const who = text<PersonId>(80, { zh: "成员的编号", en: "The ID of a member" });
const groupKey = recordKey("group", { zh: "哪个小组", en: "Which group" });

/** Who the people behind the names are. It only names them: whom a device lets in stands in `known`, and nothing leads from here to there. */
export const people = collection({
  id: "identity.people",
  feature: "identity.members",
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
  what: { zh: "由 Orbit 自己调用：文件夹移动之后记下新的位置。只记位置，不移动文件。", en: "Called by Orbit itself after a folder has moved. It notes the place and moves no file." },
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

export const identityLink = way("link", openIdentity, { id: "identity.link", when: team });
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
  line(of: { readonly ids: readonly PersonId[]; readonly agent: AgentId | null }, eye: Eye): Promise<{ readonly says: Words; readonly input: Json } | null>;
}
export interface CardLineData { readonly opens: AnyOperation }
export const cardLines = point<CardLineData, CardLine>({
  id: "identity.card-lines",
  feature: "identity.member-card",
  name: { zh: "关于某人的一行", en: "A line about somebody" },
});

export const page = view({
  id: "identity.page",
  feature: "identity.overview",
  name: { zh: "身份与设备", en: "Identity and devices" },
  icon: "user-round",
  place: "main",
  input: shape({ source: maybe(source), invitedBy: maybe(text(80)), show: maybe(text(20)) }),
});

export const overview = settingsPart({
  id: "identity.overview",
  feature: "identity.overview",
  name: { zh: "身份概览", en: "Identity overview" },
  icon: "user-round",
});

export const workspacePart = settingsPart({
  id: "identity.workspace",
  feature: "identity.overview",
  name: { zh: "工作空间", en: "Workspace" },
  icon: "user-round",
  at: "general/basics",
  order: 30,
  tells: ({ kind }: { readonly kind: "solo" | "team" }) => kind === "team" ? { zh: "团队空间", en: "Team workspace" } : { zh: "个人空间", en: "Personal workspace" },
});
export const waitingDevices = give(waiting, { id: "identity.waiting", feature: "identity.status", data: {} });

export const statusItem = give(statusItems, {
  id: "identity.status",
  feature: "identity.status",
  data: {
    id: "identity.status",
    feature: "identity.status",
    name: { zh: "身份状态", en: "Identity status" },
    icon: "user-round",
    opens: page,
  },
});

const pathText = text(200);
const teamFolder = {
  feature: "identity.member-folders", for: "team", level: "advanced", agent: "may",
  at: "team/team-ways", when: { workspace: "team" },
} as const;
const folderPath = (weekly: boolean) => checked(pathText.json, (raw, path) => {
  const value = pathText.check(raw, path);
  if (/[\\:*?"<>|\u0000-\u001f]/.test(value) || value.split("/").some(part => !part || part !== part.trim() || part.startsWith("."))) {
    throw new InvalidFolder("invalid", { en: "Enter a folder path inside the vault, without hidden folders.", zh: "请填写仓库内的文件夹路径，不含隐藏文件夹。" });
  }
  if (weekly && (!/\{(?:name|member)\}/.test(value) || value === "{member}")) {
    throw new InvalidFolder("invalid", { en: "Use {name} or a subfolder of {member} for weekly reports.", zh: "请用 {name} 或 {member} 下的子文件夹存放周报。" });
  }
  return value;
});

export const memberFolder = setting({
  ...teamFolder, id: "identity.member-folder", type: folderPath(false), normal: "团队/成员与分工", order: 20,
  name: { zh: "成员文件夹位置", en: "Member folders location" },
  what: { zh: "每位成员在这里有自己的文件夹。", en: "Each member has a folder of his own here." },
  says: { some: { zh: "成员各自的文件夹放在{<text>}。", en: "The folders of the members are in {<text>}." } },
  words: [{ zh: "成员 文件夹 目录 分工 个人目录", en: "member folder root directory people team" }],
  replaces: [{ key: "team/orbit-identity/setting/memberRoot" }, { key: "team/orbit-split-explorer/setting/memberRoot" }],
});

export const weeklyFolder = setting({
  ...teamFolder, id: "identity.weekly-folder", type: folderPath(true), normal: "团队/进展汇报/周报/{name}", order: 30,
  name: { zh: "周报文件夹模板", en: "Weekly report folder" },
  what: { zh: "路径里的 {name} 会换成成员的名字。", en: "{name} in the path becomes the name of the member." },
  says: { some: { zh: "成员的周报放在{<text>}。", en: "The weekly reports of the members are in {<text>}." } },
  words: [{ zh: "周报 汇报 模板 文件夹 路径", en: "weekly report folder template path member" }],
  replaces: [{ key: "team/orbit-identity/setting/weeklyFolder" }],
});

export const rosterNote = setting({
  id: "identity.roster-note", feature: "identity.expected-members", for: "team", level: "advanced", agent: "may", when: team,
  type: text(200), normal: "",
  name: { zh: "写有名单的笔记", en: "Note with member roster" },
  what: { zh: "还没有加入的成员也能先列出来。", en: "So that members who haven't joined yet can be listed." },
  says: {
    none: { zh: "{没有笔记}另外列出团队成员。", en: "{No note} lists further members of the team." },
    some: { zh: "笔记{<text>}另外列出团队成员。", en: "The note {<text>} lists further members of the team." },
  },
  words: [
    { zh: "名单 成员表 通讯录 花名册 找不到成员", en: "roster member list directory expected people" },
    { zh: "艾特时搜不到新加入的成员", en: "new member missing in mention picker" },
  ],
  replaces: [{ key: "team/orbit-board/setting/rosterSource" }],
});

export const identityModule = contract({
  id: "identity",
  fixed: true,
  name: { zh: "身份", en: "Identity" },
  what: { zh: "谁在这里做事：我、我的设备和我的 Agent。", en: "Who acts here: I, my devices and my agents." },
  collections: [devices, folderMoves, memberFolders, groups, known, people],
  settings: [memberFolder, rosterNote, weeklyFolder],
  points: [cardLines, members, identityReads],
  signals: [identityChanged],
  operations: {
    confirmDevice,
    createGroup,
    createMember,
    deleteGroup,
    deleteMember,
    getIdentity,
    getCard,
    invite,
    join,
    keepFolders,
    linkRecords,
    listAgents,
    listDevices,
    openIdentity,
    openCard,
    openMembers,
    planFolder,
    removeDevice,
    renewDevice,
    setDevice,
    takeFolder,
    trustDevice,
    unlinkRecords,
    update,
    updateAgent,
    updateFolders,
    updateGroup,
    updateKnown,
    updateMember,
  },
  gives: [
    cardDialog,
    identityLink,
    give(members, { id: "identity.members", feature: "identity.members", data: {}, when: team }),
    command(openIdentity, { replaces: ["team/orbit-identity/command/open-identity", "team/orbit-identity/command/publish-member-card"] }),
    command(openMembers, { id: "identity.open-groups", input: { groups: true }, name: { zh: "查看小组", en: "Show groups" }, when: team }),
    command(openMembers, { when: team }),
    overview,
    page,
    touching(planFolder, ({ from, to }) => from && to ? [
      { does: "move", path: from, into: to.slice(0, Math.max(0, to.lastIndexOf("/"))) },
      { does: "create", path: to },
    ] : []),
    give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} }),
    statusItem,
    waitingDevices,
    workspacePart,
  ],
});

export const retired = [
  { key: "team/orbit-identity/command/refresh-identity", why: "Nothing waits for Git's username any more." },
] as const;
