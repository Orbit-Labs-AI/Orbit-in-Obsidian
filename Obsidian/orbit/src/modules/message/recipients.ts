import type { IdentityReads } from "../../contracts/identity.ts";
import { concernOf, type Message, type Recipient } from "../../contracts/message.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { asWritten, fill, type Language, type PickerOption, type Words } from "../../ui/index.ts";
import { mineOf, recipientWords, words, type NamingContext } from "./words.ts";

export interface RecipientChoice {
  readonly id: string;
  readonly recipient: Recipient;
  readonly option: PickerOption;
}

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
    extra: { readonly status?: "ready" | "off"; readonly on?: string } = {},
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
    addAgent(remote.agent, remote.name || remote.agent, { on: remote.on });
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

  if (choices.some(one => one.recipient.to === "agent")) {
    const allAgents: Recipient = { to: "agents-of", person: me };
    const allId = recipientKey(allAgents, true);
    choices.push({
      id: allId,
      recipient: allAgents,
      option: {
        id: allId,
        label: words.allMyAgents,
        person: { name: language === "zh" ? words.allMyAgents[0] : words.allMyAgents[1], kind: "agent" },
        keywords: [words.allMyAgents[0], words.allMyAgents[1], "*"],
      },
    });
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
