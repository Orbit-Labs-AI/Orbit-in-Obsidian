import type { IdentityReads } from "../contracts/identity.ts";
import type { Unconfirmed } from "../kernel/index.ts";

export interface Author {
  readonly person: string;
  readonly agent?: { readonly id: string; readonly program?: string; readonly model?: string; readonly session?: string };
}

export interface Stamped {
  readonly act?: string | undefined;
  readonly by?: Author | undefined;
  readonly at?: string | undefined;
  readonly device?: string | null | undefined;
  readonly key?: string | undefined;
  readonly group?: string | undefined;
  readonly old?: unknown;
}

export type AuthorWords = readonly [zh: string, en: string];

export type AuthorRef = {
  readonly person: string;
  readonly agent?: string | { readonly id: string; readonly program?: string; readonly model?: string; readonly session?: string } | null | undefined;
  readonly program?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly act?: string | undefined;
  readonly device?: string | null | undefined;
  readonly key?: string | undefined;
  readonly group?: string | undefined;
  readonly old?: unknown;
};

export type AuthorInput = Stamped | AuthorRef | null | undefined;

export interface AuthorIdentity {
  readonly byline: IdentityReads["byline"];
  readonly here?: IdentityReads["here"];
  readonly localAgents?: IdentityReads["localAgents"];
  readonly places?: IdentityReads["places"];
  readonly mine?: IdentityReads["mine"];
  readonly proof?: IdentityReads["proof"];
}

export interface AuthorContext {
  readonly me: string;
  readonly workspace: "solo" | "team";
  readonly device?: string | null | undefined;
  readonly identity?: AuthorIdentity | null | undefined;
  readonly nameOf?: ((id: string) => string) | undefined;
}

export interface NamedAuthor {
  readonly kind: "me" | "person" | "agent";
  readonly name: AuthorWords;
  readonly behalf?: AuthorWords | undefined;
  readonly program?: string | undefined;
  readonly model?: string | undefined;
  readonly you: boolean;
  readonly otherDevice: boolean;
  readonly hue?: number | undefined;
}

export function authorOf(stamp: Stamped | null | undefined): Author | null {
  const by = stamp?.by;
  if (!by || !by.person.trim()) return null;
  if (by.agent && !by.agent.id.trim()) return null;
  return by;
}

export const writtenAt = (stamp: Stamped | null | undefined): string | null => stamp?.at ?? null;

export function samePerson(stamp: Stamped | null | undefined, person: string): boolean {
  const known = authorOf(stamp);
  return Boolean(known && person.trim() && known.person === person);
}

export function sameAuthor(stamp: Stamped | null | undefined, by: Pick<Author, "person" | "agent">): boolean {
  const known = authorOf(stamp);
  if (!known || !by.person.trim() || known.person !== by.person) return false;
  return !by.agent || known.agent?.id === by.agent.id;
}

const AGENT_TEXT_MAX = 40;
const AGENT_TEXT_REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@\u{FF20}\u{FE6B}]/u;
const AGENT_TEXT_SPACES = /\p{Zs}+/gu;

export function validAgentText(value: unknown): string | null {
  if (typeof value !== "string" || AGENT_TEXT_REFUSED.test(value)) return null;
  const text = value.normalize("NFC").replace(AGENT_TEXT_SPACES, " ").trim();
  const len = [...text].length;
  return len >= 1 && len <= AGENT_TEXT_MAX && !AGENT_TEXT_REFUSED.test(text) ? text : null;
}

const HEX_ID = /^[0-9a-f]{16,}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ED25519_KEY = /^[A-Za-z0-9_-]{43}$/;
const INTERNAL_PREFIX = /^(?:unsigned|device|person|agent|old|task|file|thread|comment|decision|review|project|view|draft|selection|anchor|mark|clock|group|session|account):/i;

export function isOpaqueId(
  value: string | null | undefined,
  rawIds: readonly (string | null | undefined)[] = [],
): boolean {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return true;
  if (trimmed.toLowerCase() === "unknown") return true;
  for (const raw of rawIds) {
    if (raw && raw.trim() === trimmed) return true;
  }
  return HEX_ID.test(trimmed) || UUID.test(trimmed) || ED25519_KEY.test(trimmed) || INTERNAL_PREFIX.test(trimmed);
}

const ME_WORDS: AuthorWords = ["我", "Me"];
/** The name that an act which doesn't count gives to its own author: his word, and nobody's proof. */
export const saidName = ({ do: changes }: Unconfirmed["act"]): string | undefined => {
  const name = changes.map(({ set }) => set["name"]).find(value => typeof value === "string")?.trim();
  return name && !isOpaqueId(name) ? name : undefined;
};

export const OTHER_DEVICE_WORDS: AuthorWords = ["我（另一台设备）", "Me, on another device"];
const UNKNOWN_TEAM_WORDS: AuthorWords = ["尚未识别的人", "Somebody not known yet"];
const UNKNOWN_SOLO_WORDS: AuthorWords = ["作者未知", "Author unknown"];
const AGENT_WORDS: AuthorWords = ["Agent", "Agent"];
const PERSONAL_OLD_WORDS: AuthorWords = ["早先的个人版", "Earlier Personal version"];

const unknownWords = (workspace: "solo" | "team"): AuthorWords =>
  workspace === "team" ? UNKNOWN_TEAM_WORDS : UNKNOWN_SOLO_WORDS;

const meWords = (
  called: string | null | undefined,
  rawIds: readonly (string | null | undefined)[],
): AuthorWords => {
  const trimmed = called?.trim() ?? "";
  if (!trimmed || trimmed === "Me" || trimmed === "me" || trimmed === "我" || isOpaqueId(trimmed, rawIds)) {
    return ME_WORDS;
  }
  return [trimmed, trimmed];
};

const hostDisplayName = (
  nameOf: ((id: string) => string) | undefined,
  id: string,
  rawIds: readonly (string | null | undefined)[],
): string | null => {
  if (!nameOf) return null;
  const resolved = nameOf(id)?.trim() ?? "";
  if (!resolved || resolved === id || isOpaqueId(resolved, rawIds)) return null;
  return resolved;
};

const resolveAgentWords = (
  agentId: string,
  bylineAgentName: string | null | undefined,
  stamp: Stamped,
  person: string,
  mine: boolean,
  isOld: boolean,
  context: AuthorContext,
  rawIds: readonly (string | null | undefined)[],
): AuthorWords => {
  const bylineName = bylineAgentName?.trim() ?? "";
  if (bylineName && !isOpaqueId(bylineName, isOld ? [person, stamp.device] : [...rawIds, agentId])) {
    return [bylineName, bylineName];
  }
  if (isOld && !context.identity && !isOpaqueId(agentId, [person, stamp.device])) return [agentId, agentId];
  if (context.identity) {
    if ((person === context.me || mine) && context.identity.localAgents) {
      const local = context.identity.localAgents().find(one => one.id === agentId)?.name?.trim() ?? "";
      if (local && !isOpaqueId(local, [...rawIds, agentId])) return [local, local];
    }
    if (context.identity.places) {
      const remote = context.identity
        .places()
        .find(one => one.agent === agentId && (one.person === person || (mine && one.mine)))
        ?.name?.trim() ?? "";
      if (remote && !isOpaqueId(remote, [...rawIds, agentId])) return [remote, remote];
    }
  }
  if (agentId.toLowerCase() === "alphaino") return ["AlphainO", "AlphainO"];
  return AGENT_WORDS;
};

const normalizeInput = (
  input: AuthorInput,
): {
  readonly by: Author;
  readonly device: string | null;
  readonly old: unknown;
  readonly hasDevice: boolean;
  readonly stamp: Stamped;
} | null => {
  if (!input) return null;
  if ("person" in input) {
    const person = input.person.trim();
    if (!person) return null;
    let agent: Author["agent"];
    if (typeof input.agent === "string") {
      const id = input.agent.trim();
      if (id) agent = { id, ...(input.program ? { program: input.program } : {}), ...(input.model ? { model: input.model } : {}) };
    } else if (input.agent) {
      const id = input.agent.id.trim();
      if (!id) return null;
      agent = {
        ...input.agent,
        id,
        ...(input.program && !input.agent.program ? { program: input.program } : {}),
        ...(input.model && !input.agent.model ? { model: input.model } : {}),
      };
    }
    const by: Author = agent ? { person, agent } : { person };
    const hasDevice = input.device !== undefined;
    const device = input.device ?? null;
    const old = input.old;
    const stamp: Stamped = { by, device, ...(input.act !== undefined ? { act: input.act } : {}), ...(input.key !== undefined ? { key: input.key } : {}), ...(input.group !== undefined ? { group: input.group } : {}), ...(old !== undefined ? { old } : {}) };
    return { by, device, old, hasDevice, stamp };
  }
  const by = authorOf(input);
  if (!by) return null;
  return { by, device: input.device ?? null, old: input.old, hasDevice: true, stamp: input };
};

export function nameAuthor(input: AuthorInput, context: AuthorContext): NamedAuthor {
  const parsed = normalizeInput(input);
  if (!parsed) {
    return { kind: "person", name: unknownWords(context.workspace), you: false, otherDevice: false };
  }
  const { by, device, old, hasDevice, stamp } = parsed;
  const isOld = Boolean(old);
  const identity = context.identity ?? null;
  const here = identity?.here?.() ?? null;
  const thisDeviceId = here?.device ?? context.device ?? null;
  const rawIds = [by.person, device, context.me, thisDeviceId];
  const effectiveDevice = hasDevice ? device : !isOld && by.person === context.me ? thisDeviceId : null;
  const line = identity
    ? identity.byline({ by, device: effectiveDevice, ...(stamp.act !== undefined ? { act: stamp.act } : {}), ...(stamp.key !== undefined ? { key: stamp.key } : {}), ...(stamp.group !== undefined ? { group: stamp.group } : {}), ...(old !== undefined ? { old } : {}) })
    : null;

  let mine = false;
  let you = false;
  let otherDevice = false;
  let personName: AuthorWords;

  const personal = by.person === "me" && typeof old === "object" && old !== null && "from" in old &&
    typeof old.from === "string" && old.from.split("/")[0] === "personal";
  if (personal && context.workspace === "solo" && !line?.person) {
    personName = ME_WORDS;
  } else if (line !== null) {
    if (isOld) {
      mine = line.you || Boolean(line.agent?.mine) || line.person === context.me;
      if (mine) {
        you = !by.agent;
        personName = meWords(line.name || here?.called, rawIds);
      } else if (line.name === PERSONAL_OLD_WORDS[0] || line.name === PERSONAL_OLD_WORDS[1]) {
        personName = PERSONAL_OLD_WORDS;
      } else if (!isOpaqueId(line.name, [device, context.me])) {
        const clean = line.name.trim();
        personName = [clean, clean];
      } else {
        personName = unknownWords(context.workspace);
      }
    } else if (line.sure === "known" || line.sure === "named") {
      mine = line.you || Boolean(line.agent?.mine) || line.person === context.me;
      if (mine) {
        you = !by.agent;
        personName = meWords(line.name || here?.called, rawIds);
      } else {
        const clean = line.name.trim();
        if (!isOpaqueId(clean, [device, context.me])) {
          personName = [clean, clean];
        } else {
          const hosted = hostDisplayName(context.nameOf, by.person, rawIds);
          personName = hosted ? [hosted, hosted] : UNKNOWN_TEAM_WORDS;
        }
      }
    } else if (!hasDevice && identity?.mine && identity.mine().includes(by.person)) {
      mine = true;
      you = !by.agent;
      personName = meWords(here?.called, rawIds);
    } else if (!hasDevice && context.workspace === "team") {
      const hosted = hostDisplayName(context.nameOf, by.person, rawIds);
      personName = hosted ? [hosted, hosted] : UNKNOWN_TEAM_WORDS;
    } else {
      const sameDeviceMismatch = hasDevice && device !== null && thisDeviceId !== null && device === thisDeviceId && by.person !== context.me;
      if (context.workspace === "solo" && !sameDeviceMismatch) {
        otherDevice = true;
        const deviceName = line.name.trim();
        personName = !isOpaqueId(deviceName, rawIds)
          ? [`我（${deviceName}）`, `Me, on ${deviceName}`]
          : OTHER_DEVICE_WORDS;
      } else {
        personName = unknownWords(context.workspace);
      }
    }
  } else if (isOld) {
    if (personal) {
      personName = PERSONAL_OLD_WORDS;
    } else {
      const stripped = by.person.startsWith("gh-") ? by.person.slice(3) : by.person.startsWith("old:") ? by.person.slice(4) : "";
      personName = stripped && !isOpaqueId(stripped, [device, context.me]) ? [stripped, stripped] : unknownWords(context.workspace);
    }
  } else if (by.person === context.me) {
    mine = true;
    you = !by.agent;
    personName = meWords(hostDisplayName(context.nameOf, by.person, rawIds), rawIds);
  } else if (context.workspace === "solo") {
    const sameDeviceMismatch = hasDevice && device !== null && thisDeviceId !== null && device === thisDeviceId;
    otherDevice = !sameDeviceMismatch;
    personName = sameDeviceMismatch ? UNKNOWN_SOLO_WORDS : OTHER_DEVICE_WORDS;
  } else {
    const hosted = hostDisplayName(context.nameOf, by.person, rawIds);
    personName = hosted ? [hosted, hosted] : UNKNOWN_TEAM_WORDS;
  }

  if (by.agent) {
    const agentName = resolveAgentWords(by.agent.id, line?.agent?.name, stamp, by.person, mine, isOld, context, rawIds);
    const program = validAgentText(line?.agent?.program) ?? validAgentText(by.agent.program) ?? undefined;
    const model = validAgentText(line?.agent?.model) ?? validAgentText(by.agent.model) ?? undefined;
    const showBehalf = !mine && context.workspace === "team";
    return {
      kind: "agent",
      name: agentName,
      ...(showBehalf ? { behalf: personName } : {}),
      ...(program ? { program } : {}),
      ...(model ? { model } : {}),
      you: false,
      otherDevice,
    };
  }

  const kind = you || (context.workspace === "solo" && otherDevice) ? "me" : "person";
  return { kind, name: personName, you, otherDevice, ...(line?.hue !== undefined ? { hue: line.hue } : {}) };
}

export function agentLabel(owner: AuthorWords, name: AuthorWords): AuthorWords {
  const alreadyNamed = (who: string, what: string): boolean => {
    const prefix = who.trim().normalize("NFKC").toLowerCase();
    const full = what.trimStart().normalize("NFKC").toLowerCase();
    return !!prefix && full.startsWith(prefix) && /^\s*(?:['’]s(?:\s|$)|的)/u.test(full.slice(prefix.length));
  };
  return [
    alreadyNamed(owner[0], name[0]) ? name[0] : `${owner[0]}的 ${name[0]}`,
    alreadyNamed(owner[1], name[1]) ? name[1] : `${owner[1]}’s ${name[1]}`,
  ];
}

export function authorLabel(named: NamedAuthor): AuthorWords {
  if (named.kind !== "agent") return named.name;
  const label = named.behalf ? agentLabel(named.behalf, named.name) : named.name;
  const model = named.model?.trim();
  return model ? [`${label[0]} · ${model}`, `${label[1]} · ${model}`] : label;
}
