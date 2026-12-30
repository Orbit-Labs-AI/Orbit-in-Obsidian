import { touching } from "./access-touches.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import {
  checked, collection, command, contract, flag, give, kernelProof, list, maybe, one, operation, orNull, named, point, Refusal as InvalidFolder, service, setting, settingsPart, shape, signal, statusItems, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { By, Of, Stamp, Unconfirmed } from "../kernel/index.ts";
import type { AgentId, DeviceId, GroupId, KeyText, OldName, PersonId, Source } from "./identity-team.ts";
export { GITHUB_LOGIN, personOfLogin, type AgentId, type DeviceId, type GroupId, type KeyText, type OldName, type PersonId, type Source } from "./identity-team.ts";
import { waiting } from "./inbox.ts";

export type { By, Stamp, Unconfirmed };
export type SessionId = NonNullable<NonNullable<By["agent"]>["session"]>;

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
  /** Why this device itself no longer holds the key. Only its own store outside the vault says so, and only while the person stays the same. */
  readonly held?: "copied" | "lost" | undefined;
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

/** What had counted of a device when it was removed: digests of its team acts and of those that counted by its word, and, for the names beside all else, the runs of acts that it had signed. `late`: its person confirmed here what came afterwards. */
export const seenRoom = { acts: 100_000, sums: 5_000 } as const;
export const seenActs = shape({ acts: text(seenRoom.acts), sums: list(text(32), seenRoom.sums), late: maybe(flag()) });
export type SeenActs = Of<typeof seenActs>;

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
  listed: maybe(named(person, 500)),
  gone: list(keyText, 500),
  heard: maybe(heard),
  until: maybe(named(seenActs, heardRoom.keys)),
  /** Devices among `gone` that had been confirmed here. Only of these does `until` also vouch for what it names; of any other it just says what had been seen. */
  knew: maybe(list(keyText, 500)),
  /** Unsigned 20-char seal.sums present in the founder's solo vault at team founding, bound once under this device's signature. */
  brought: maybe(list(text(20), 50_000)),
  settles: maybe(list(text(100), 100)),
});
export type Card = Of<typeof card>;

export const devices = collection({
  id: "identity.devices",
  feature: "identity.devices",
  name: { zh: "设备记录", en: "Device records" },
  key: { key: keyText },
  fields: { line: text(2_000_000), signature: text(100) },
  replaces: ["team/orbit-identity/record/Collaboration/state/devices/<login>--<device>.json"],
});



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
    broughtChecked: maybe(flag()),
    beforeJoin: maybe(text(80)),
    answer: maybe(one(["yes", "words", "no"])),
    whose: maybe(person),
    gone: flag(),
    until: maybe(seenActs),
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
  trusted: { zh: "这台设备仍受信任，不能标为不是我写的；请移除它。", en: "This device is still trusted and can’t be marked as not mine. Remove it instead." },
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
  remembered: flag({ zh: "这台设备自己用过这个密钥，本人可以在这里确认", en: "This device held the key itself, so its person can confirm it here" }),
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

const refreshed = ["home", "self", "autoName", "broughtChecked", "beforeJoin", "until", "card", "agents", "heard", "conflict"] as const;
const refreshList = writes(known, { create: true, fields: [...refreshed, "whose"], only: { answer: ["words", null] } });
const creditRecords = writes(known, { create: true, fields: [...refreshed, "whose"], only: { answer: ["words", "no", null] } });
const editList = writes(known, { create: true, fields: ["home", "self", "autoName", "broughtChecked", "beforeJoin", "answer", "whose", "gone", "until", "card", "agents", "heard", "kept", "conflict"] });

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
  opens: "page",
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
  what: { zh: "在这台设备上立即停止它；已信任这台设备的其他设备在同步后也会停止它。已到达这里的内容继续有效，之后从它到达的不再算数，除非你在这里确认。移除后不能恢复。", en: "Stops it on this device at once; other devices that trust this one stop it after syncing. What has arrived here from it keeps its effect; what arrives later counts only if you confirm it here. It cannot be undone." },
  input: shape({ key, late: maybe(flag({ zh: "确认移除之后才到达的内容是移除之前写的", en: "Confirm that what arrived after the removal was written before it" })) }),
  writes: [editList],
  refuses: identityRefusals,
  says: ({ late }, language) => late
    ? language === "zh" ? "确认这台已移除设备迟到的内容" : "Confirm what arrived late from this removed device"
    : language === "zh" ? "移除这台设备" : "Remove this device",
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
  what: { zh: "那里写的内容不再显示为我写的；一台仍受信任的设备不能这样取消，移除它才会停止信任；这台设备自己以前的密钥除外，收回时信任一并撤销。", en: "What was written there no longer shows my name. A device that is still trusted can’t be unlinked this way; removing it stops the trust. Only for a former key of this device itself does taking back withdraw the trust as well." },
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
  saysField: "called",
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
  readonly agent: { readonly name: string; readonly program?: string; readonly model: string | null; readonly mine: boolean } | null;
  readonly sure: "known" | "named" | "as-written" | "open";
  /** The colour of a member; without it he has none. */
  readonly hue?: number;
}

export type WroteBy = {
  readonly person: PersonId;
  readonly agent?: { readonly id: AgentId; readonly program?: string; readonly model?: string; readonly session?: string };
};

export type Wrote = { readonly act?: string; readonly by?: WroteBy | undefined; readonly device: DeviceId | null; readonly key?: KeyText | undefined; readonly group?: string | undefined; readonly old?: unknown };

export type ProofState = "proven" | "unknown" | "unproven";
export type ProofReason = "unsigned" | "old" | "before-team" | "device" | "loading" | "mismatch" | "removed";

export interface RecordProof {
  readonly state: ProofState;
  readonly why?: ProofReason | undefined;
  readonly device: DeviceId | null;
  readonly deviceName: string | null;
  readonly signer: KeyText | null;
  readonly person: PersonId | null;
}

export interface IdentityReads {
  here(): Here;
  localAgents(): readonly LocalAgent[];
  owner(key: KeyText): DeviceOwner | null;
  byline(wrote: Wrote): Byline;
  /** With its act, a record is credited as it was written: a device that was removed since still wrote what had been seen of it. Without, the question is who writes now. */
  who(id: PersonId, written: Wrote): PersonId | null;
  /** Listed recipients the writer confirmed, in the reader’s local person IDs. */
  listed?(written: Wrote): ReadonlyMap<PersonId, PersonId> | undefined;
  author(wrote: Wrote): PersonId | null;
  mine(): readonly PersonId[];
  /** Every device that has ever counted as this person's here, removed ones too. */
  devicesOf?(person: PersonId): readonly DeviceId[];
  places(): readonly Place[];
  verify(purpose: string, signed: Signed): Promise<Verdict>;
  isHere(to: { readonly device: DeviceId; readonly key: KeyText }): boolean;
  answers(agent: AgentId): boolean;
  mayAsk(
    purpose: string,
    signed: Signed,
    to: { readonly device: DeviceId; readonly key: KeyText; readonly agent: AgentId },
  ): Promise<AskCheck>;
  /** Whether the key stands for this person now, or, with the digest of a signed team act, whether that act counts as hers: it does until a removal that had not seen it. */
  vouches(key: KeyText, device: DeviceId, person: PersonId, act?: { readonly sum: string }): boolean;
  wasVouched?(key: KeyText, device: DeviceId, person: PersonId): boolean;
  /** Whether every device card that is here has been heard. If not, `identityChanged` tells when: what can't be taken back waits for that. */
  isCurrent?(): boolean;
  /** Acts on the proven collections that do not count, each with why. */
  unconfirmed?(): readonly Unconfirmed[];
  /** Cryptographic proof status of a record or field stamp (`row.$.made`, `row.$.last`, or `look.wrote(...)`). */
  proof?(wrote: Wrote): RecordProof;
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
export type IdentityForCore = Pick<IdentityReads, "vouches" | "wasVouched" | "isCurrent" | "mine">;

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

import {
  cardDialog, cardLines, createGroup, createMember, deleteGroup, deleteMember, folderMoves, getCard, groups, invite, join, keepFolders,
  memberFolders, members, openCard, openMembers, people, planFolder, takeFolder, updateFolders, updateGroup, updateMember,
} from "./identity-team.ts";
export {
  cardDialog, cardFor, cardInput, cardLines, createGroup, createMember, deleteGroup, deleteMember, folderMoves, getCard, groups, idOfName,
  idOfUsername, invite, join, keepFolders, memberFolders, memberRefusals, members, openCard, openMembers, people, planFolder, takeFolder,
  teamLimits, updateFolders, updateGroup, updateMember, whichFolder,
  type CardLine, type CardLineData, type CardOf, type CardShown, type Member, type MemberGroup, type Members, type Standing, type WhichFolder,
} from "./identity-team.ts";
const team = { workspace: "team" } as const;
export const identityLink = way("link", openIdentity, { id: "identity.link", when: team });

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
  at: "general",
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
  what: { zh: "指定存放各成员文件夹的位置，每位成员在其中有自己的文件夹。", en: "Sets where the folders of the members are. Each member has a folder of their own there." },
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

export const earlierNames = collection({
  id: "identity.earlier-names", feature: "identity.alias", oldRights: {}, place: "device",
  name: { zh: "旧版作者名", en: "Earlier bylines" }, key: { login: text(40) },
  fields: { label: text(80), aliases: list(text(80), 100), device: maybe(text(64)), own: maybe(text(1_000)), weekly: maybe(text(1_000)) },
  replaces: [
    "team/orbit-identity/record/<member folder>/orbit-member-folder.json",
    "team/orbit-identity/record/Collaboration/team/folders/<login>.json",
    "team/orbit-identity/record/Collaboration/team/members.json",
  ],
});
export const oldNameWriter = oldWriter(earlierNames, "identity.alias");
export const rosterNote = setting({
  id: "identity.roster-note", feature: "identity.expected-members", for: "team", level: "advanced", agent: "may", when: team,
  type: { ...text(200), placeholder: { zh: "留空则按团队记录识别", en: "Leave blank to use team records" } }, normal: "", at: "team/team-ways", order: 40,
  name: { zh: "写有名单的笔记", en: "Note with member roster" },
  what: { zh: "指定写有成员名单的笔记，尚未加入的成员也会列出。", en: "Names the note that holds the roster, so that members who haven't joined yet are listed too." },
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
  collections: [devices, earlierNames, folderMoves, memberFolders, groups, known, people],
  uses: [kernelProof],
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
    importNames: oldNameWriter.team,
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
    give(oldKinds, { id: "identity.old", feature: "identity.alias", data: { feature: "identity.alias" }, when: team }),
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
