import type { IdentityReads, Member, Place } from "../../contracts/identity.ts";
import { concernOf, type CoSender, type Message, type Recipient } from "../../contracts/message.ts";
import type { Somebody } from "../../contracts/ui.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { creditedAuthor } from "../../shared/record-credit.ts";
import { asWritten, fill, type Language, type PickerOption, type Words } from "../../ui/index.ts";
import { mineOf, nameOfWords, recipientWords, words, type NamingContext } from "./words.ts";

export interface RecipientChoice {
  readonly id: string;
  readonly recipient: Recipient;
  readonly option: PickerOption;
  readonly place?: Place | undefined;
  /** No device of theirs is confirmed yet. An invitation under the listed key would never count for the person who joins later. */
  readonly unconfirmed?: true;
}

export type TeamChoice<T extends CoSender = CoSender> = RecipientChoice & { readonly recipient: T };

export interface SoloRecipientInput {
  readonly me: string;
  readonly identity?: IdentityReads | undefined;
  readonly history?: readonly Message[] | undefined;
  readonly nameOf?: ((key: string) => string) | undefined;
  readonly language?: Language | undefined;
}

export function recipientKey(one: Recipient, alone: boolean): string {
  if (one.to === "everyone") return "everyone";
  if (one.to === "agents-of") return `agents-of:${alone ? "" : one.person}`;
  if (one.to === "person") return `person:${alone ? "" : one.person}`;
  return `agent:${alone ? "" : one.person}:${one.agent}`;
}

export function dedupeRecipients(list: readonly Recipient[], alone: boolean): Recipient[] {
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const one of list) {
    const k = recipientKey(one, alone);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(one);
  }
  return out;
}

function agentDisplayName(
  me: string,
  agentId: string,
  identity: IdentityReads | undefined,
  nameOf: ((key: string) => string) | undefined,
): string {
  const named = nameAuthor(
    { person: me, agent: agentId },
    { me, workspace: "solo", identity, nameOf },
  );
  const label = authorLabel(named)[1].trim();
  return label || agentId;
}

export function discoverSoloRecipients({
  me,
  identity,
  history = [],
  nameOf,
  language = "en",
}: SoloRecipientInput): readonly RecipientChoice[] {
  const choices: RecipientChoice[] = [];
  const seen = new Set<string>();

  const addAgent = (
    agentId: string,
    displayName: string,
    extra: { readonly status?: "ready" | "off"; readonly on?: string; readonly place?: Place } = {},
  ) => {
    const trimmed = agentId.trim();
    if (!trimmed) return;
    const recipient: Recipient = { to: "agent", person: me, agent: trimmed };
    const id = recipientKey(recipient, true);
    if (seen.has(id)) return;
    seen.add(id);
    const labelName = displayName.trim() || trimmed;
    const note = extra.on?.trim() ? fill(words.onDevice, { device: extra.on.trim() }) : undefined;
    choices.push({
      id,
      recipient,
      ...(extra.place ? { place: extra.place } : {}),
      option: {
        id,
        label: asWritten(labelName),
        ...(note ? { note } : {}),
        person: {
          name: labelName,
          kind: "agent",
          ...(extra.status ? { status: extra.status } : {}),
        },
        keywords: [trimmed, labelName, ...(extra.on?.trim() ? [extra.on.trim()] : [])],
      },
    });
  };

  for (const local of identity?.localAgents() ?? []) {
    addAgent(local.id, local.name || local.id, { status: local.answers ? "ready" : "off" });
  }

  for (const remote of identity?.places() ?? []) {
    if (!remote.mine) continue;
    addAgent(remote.agent, remote.name || remote.agent, { on: remote.on, place: remote });
  }

  const mine = mineOf("solo", me, identity);
  const meBy = { person: me };
  for (const row of history) {
    if (row.$.private || row.$.made.old) continue;
    if (concernOf(row, meBy, mine) === null) continue;
    const authorAgent = row.$.made.by?.agent?.id;
    if (authorAgent) {
      addAgent(authorAgent, agentDisplayName(me, authorAgent, identity, nameOf));
    }
    for (const one of row.to) {
      if (one.to === "agent") {
        addAgent(one.agent, agentDisplayName(me, one.agent, identity, nameOf));
      }
    }
  }



  const selfRecipient: Recipient = { to: "person", person: me };
  const selfId = recipientKey(selfRecipient, true);
  const called = identity?.here().called?.trim() ?? "";
  const selfName = called || (language === "zh" ? words.me[0] : words.me[1]);
  choices.push({
    id: selfId,
    recipient: selfRecipient,
    option: {
      id: selfId,
      label: words.me,
      person: { name: selfName, kind: "me" },
      keywords: [words.me[0], words.me[1], ...(called ? [called] : [])],
    },
  });

  return choices;
}

type ListedMember = Pick<Member, "key" | "name" | "left"> & Partial<Pick<Member, "ids" | "stands" | "me">>;

export function discoverTeamRecipients({
  me,
  identity,
  members,
  history = [],
  nameOf,
  language = "en",
}: SoloRecipientInput & { readonly members?: readonly ListedMember[] | undefined }): readonly RecipientChoice[] {
  const choices: RecipientChoice[] = [];
  const seen = new Set<string>();

  const everyoneRec: Recipient = { to: "everyone" };
  choices.push({
    id: "everyone",
    recipient: everyoneRec,
    option: {
      id: "everyone",
      label: words.everyoneTeam,
      keywords: [words.everyone[0], words.everyone[1]],
    },
  });
  seen.add("everyone");

  const departed = new Set<string>();
  const address = new Map<string, string>(), unconfirmed = new Set<string>();
  for (const member of members ?? []) {
    const ids = member.ids ?? [];
    if (member.left || member.stands === "disputed") {
      departed.add(member.key);
      for (const id of ids) departed.add(id);
    } else if (member.stands === "confirmed") {
      // A prelisted key can name a roster entry rather than the person who will sign the reply.
      const person = member.me ? me : ids.find(id => id !== member.key) ?? member.key;
      address.set(member.key, person);
      for (const id of ids) address.set(id, person);
    } else if (member.stands) {
      for (const id of [member.key, ...ids]) unconfirmed.add(id);
    }
  }
  const people = new Map<string, { label: string; key: string }>();
  const addPerson = (personId: string, called?: string) => {
    const key = personId.trim();
    const person = address.get(key) ?? key;
    if (!key || departed.has(key) || departed.has(person) || people.has(person)) return;
    const label = called?.trim() || nameOf?.(person) || person;
    people.set(person, { label, key });
  };

  const addAgent = (personId: string, agentId: string, displayName: string, extra: { readonly status?: "ready" | "off"; readonly on?: string; readonly place?: Place } = {}) => {
    const p = personId.trim(), a = agentId.trim();
    if (!p || !a || departed.has(p)) return;
    const recipient: Recipient = { to: "agent", person: p, agent: a };
    const id = recipientKey(recipient, false);
    if (seen.has(id)) return;
    seen.add(id);
    const note = extra.on?.trim() ? fill(words.onDevice, { device: extra.on.trim() }) : undefined;
    choices.push({
      id,
      recipient,
      ...(extra.place ? { place: extra.place } : {}),
      ...(unconfirmed.has(p) ? { unconfirmed: true } : {}),
      option: {
        id,
        label: asWritten(displayName.trim() || a),
        ...(note ? { note } : {}),
        person: { name: displayName.trim() || a, kind: "agent", ...(extra.status ? { status: extra.status } : {}) },
        keywords: [p, a, displayName.trim() || a],
      },
    });
  };

  addPerson(me, identity?.here().called);
  for (const member of members ?? []) addPerson(member.key, member.name);
  for (const local of identity?.localAgents() ?? []) {
    addAgent(me, local.id, local.name || local.id, { status: local.answers ? "ready" : "off" });
  }
  for (const remote of identity?.places() ?? []) {
    addPerson(remote.person);
    addAgent(remote.person, remote.agent, remote.name || remote.agent, { on: remote.on, place: remote });
  }
  for (const row of history) {
    if (row.$.private || row.$.made.old) continue;
    const writer = creditedAuthor(row.$.made, row.$.last, { workspace: "team", identity });
    if (writer && !departed.has(writer.person)) {
      addPerson(writer.person);
      if (writer.agent) addAgent(address.get(writer.person) ?? writer.person, writer.agent, writer.agent);
    }
    for (const one of row.to) {
      if (one.to === "person") addPerson(one.person);
      else if (one.to === "agent") { addPerson(one.person); addAgent(one.person, one.agent, one.agent); }
      else if (one.to === "agents-of") addPerson(one.person);
    }
  }

  const counts = new Map<string, number>();
  for (const { label } of people.values()) counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const [person, { label, key }] of people) {
    const recipient: Recipient = { to: "person", person };
    const id = recipientKey(recipient, false);
    const name = counts.get(label)! > 1 ? `${label} · ${key.startsWith("gh-") ? "@" + key.slice(3) : key}` : label;
    choices.push({
      id, recipient,
      ...(unconfirmed.has(person) ? { unconfirmed: true } : {}),
      option: {
        id, label: person === me ? words.me : asWritten(name),
        person: { name, kind: person === me ? "me" : "person" },
        keywords: [person, key, label],
      },
    });
  }

  return choices;
}

export function teamParticipants(choices: readonly RecipientChoice[], me: string, identity?: IdentityReads) {
  const mine = new Set([me, ...(identity?.mine() ?? [])]);
  const senders = choices.filter((one): one is TeamChoice =>
    one.recipient.to === "agent" || one.recipient.to === "person" && !mine.has(one.recipient.person));
  const people = senders.filter((one): one is TeamChoice<Extract<CoSender, { to: "person" }>> => one.recipient.to === "person");
  return { people, senders };
}

/** Whom the picker of co-senders shows, by the name that NAMEOF gives. Who can't be invited yet stands there with the reason. */
export function invitees<T extends CoSender>(options: readonly TeamChoice<T>[], nameOf: (one: T) => string): readonly Somebody<T>[] {
  return options.map(({ recipient, unconfirmed }) => ({
    value: recipient, name: nameOf(recipient), face: { kind: recipient.to },
    ...(unconfirmed ? { refused: nameOfWords(words.confirmFirst) } : {}),
  }));
}

export function defaultRecipients(choices: readonly RecipientChoice[]): readonly Recipient[] {
  const agents = choices.filter(one => one.recipient.to === "agent");
  return agents.length === 1 ? [agents[0]!.recipient] : [];
}

export function describeSavedRecipient(
  id: string,
  saved: ReadonlyMap<string, Recipient>,
  ctx: NamingContext,
): Words | undefined {
  const found = saved.get(id);
  if (!found) return undefined;
  return recipientWords(found, { act: "", n: 0, device: null, at: "" }, ctx);
}
