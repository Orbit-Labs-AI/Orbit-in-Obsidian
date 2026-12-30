import {
  collection, either, flag, key, list, maybe, moment, one, shape, text, whole,
  type By, type Key, type Of, type Rec, type Stamp,
} from "../kernel/index.ts";
import type { Actor } from "./access.ts";
import { said, sourceOf } from "./comment-items.ts";

export type MessageKey = Key<"message">;
export const limits = { title: 120, to: 50, coSenders: 9, about: 20, days: 90, usualDays: 30, start: 300, page: 100 } as const;

export const messagePerson = text<By["person"]>(80);
export const messageAgent = text<NonNullable<By["agent"]>["id"]>(80);
export const recipient = either(
  shape({ to: one(["person"]), person: messagePerson }),
  shape({ to: one(["agent"]), person: messagePerson, agent: messageAgent }),
  shape({ to: one(["agents-of"]), person: messagePerson }),
  shape({ to: one(["everyone"]) }),
);
export type Recipient = Of<typeof recipient>;
export const coSender = either(
  shape({ to: one(["person"]), person: messagePerson }),
  shape({ to: one(["agent"]), person: messagePerson, agent: messageAgent }),
);
export type CoSender = Of<typeof coSender>;
export function recipientKey(one: Recipient, alone: boolean, listed?: ReadonlyMap<string, string>): string {
  if (one.to === "everyone") return "everyone";
  const person = alone ? "" : listed?.get(one.person) ?? one.person;
  return one.to === "agent" ? `agent:${person}:${one.agent}` : `${one.to}:${person}`;
}

export const coSenderKey = (one: CoSender): string => recipientKey(one, false);

export function dedupeRecipients<T extends Recipient>(list: readonly T[], alone: boolean, listed?: ReadonlyMap<string, string>): T[] {
  const seen = new Set<string>();
  return list.filter(one => {
    const key = recipientKey(one, alone, listed);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const messageDays = whole(1, limits.days, { zh: "在消息板上显示几天；不写则为 30 天", en: "For how many days it stands on the board; 30 without it" });

export const messages = collection({
  oldRights: {},
  id: "message.messages", feature: "message.write", name: { zh: "消息", en: "Messages" }, key: { message: key("message") }, shownAs: "title",
  fields: {
    to: list(recipient, limits.to),
    title: text(limits.title),
    said,
    about: list(text<Key>(400), limits.about),
    days: maybe(messageDays),
    automatic: flag(),
    coSenders: maybe(list(coSender, limits.coSenders)),
    askReply: maybe(list(messagePerson, limits.to)),
    asWritten: maybe(shape({
      to: list(text(300), limits.to), sure: flag(), late: flag(), with: list(text(300), 9), about: list(text(1_024), 60),
      until: maybe(moment()), read: maybe(flag()), delivery: maybe(one(["pending", "submitted", "failed", "read"])),
    })),
  },
  replaces: ["team/orbit-notify/record/Collaboration/records/notices/<uuid>.json", "team/orbit-notify/record/Collaboration/records/notice-addresses/<uuid>.json"],
});
export type Message = Rec<typeof messages>;

export const messageRef = text<MessageKey>(200);
export const waitOf = (message: MessageKey, who: string): string => `${message}/${who}`;
export const replyWaits = collection({
  id: "message.reply-waits", feature: "message.ask-people", name: { zh: "等待回复", en: "Waiting for replies" },
  key: { wait: text(300) },
  fields: { message: messageRef, person: messagePerson, status: one(["waiting", "replied", "ended"]), endedBy: maybe(messagePerson), at: text(40) },
});
export type ReplyWait = Rec<typeof replyWaits>;

export const messageOf = (sending: string, { person, agent }: By, alone: boolean): MessageKey =>
  sourceOf("message", JSON.stringify([alone ? "" : person, agent?.id ?? "", sending]));

export type Mine = (person: string, written: Stamp) => boolean;
export type Concern = "to-me" | "to-my-agents" | "from-me";
export function concernOf(
  { to, automatic, coSenders, askReply, $: { made } }: Pick<Message, "to" | "automatic" | "$"> & Partial<Pick<Message, "coSenders" | "askReply">>,
  by: By,
  mine: Mine,
): Concern | null {
  const own = made.by !== undefined && mine(made.by.person, made), wrote = made.by?.agent?.id, reads = by.agent?.id;
  const toAgent = (id?: string) => to.some(one => (one.to === "agent" && mine(one.person, made) && (id === undefined || one.agent === id)) || (one.to === "agents-of" && mine(one.person, made)));
  const coAgent = (id?: string) => Boolean(coSenders?.some(one => one.to === "agent" && mine(one.person, made) && (id === undefined || one.agent === id)));
  const coPerson = Boolean(coSenders?.some(one => one.to === "person" && mine(one.person, made)));
  const asked = Boolean(askReply?.some(one => mine(one, made)));
  if (reads !== undefined) return made.old ? null : own && wrote === reads ? "from-me" : (toAgent(reads) || coAgent(reads)) ? "to-me" : null;
  if (own && wrote === undefined && !automatic && !made.old) return "from-me";
  if (coPerson || asked || to.some(one => one.to === "everyone" || one.to === "person" && mine(one.person, made))) return "to-me";
  return own || toAgent() || coAgent() ? "to-my-agents" : null;
}

export function addressKeys(person: string, listed?: ReadonlyMap<string, string>): string[] {
  const keys = [person];
  if (listed) for (const [id, target] of listed) if (target === person && id !== person) keys.push(id);
  return keys;
}

export const seesMessage = (msg: Message, by: Actor, waitingFor: (person: string) => boolean): boolean => {
  const origin = msg.$.made.old;
  if (origin) {
    if (by.agent) return false;
    if (origin.edition === "personal") return by.solo && msg.$.private;
    return origin.edition === "team" && !by.solo && !msg.$.private && msg.asWritten?.sure === true &&
      msg.to.some(one => one.to === "everyone" || one.to === "person" && one.person === by.person);
  }
  const listed = !by.solo ? by.listed?.(msg.$.made) : undefined;
  const mine: Mine = by.solo ? () => true : person => person === by.person || listed?.get(person) === by.person;
  if (concernOf(msg, by, mine) !== null) return true;
  return !by.agent && !by.solo && addressKeys(by.person, listed).some(waitingFor);
};
