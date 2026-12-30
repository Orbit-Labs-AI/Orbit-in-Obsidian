import type { Actor, RecordChange } from "../../contracts/access.ts";
import {
  acknowledgements, coSenderConfirms, coSenderKey, mayWithdraw, messages, replyWaits,
  type CoSender,
} from "../../contracts/message.ts";
import type { May, Stamp } from "../../kernel/index.ts";

const yes: May = { yes: true };
const notYours: May = {
  yes: false,
  code: "not-allowed",
  says: { en: "You cannot change this message record.", zh: "没有权限修改这条消息记录。" },
};

const mineFor = (by: Actor) => (person: string) => by.solo || person === by.person;

const matchesCoSender = (sender: CoSender | null | undefined, by: Actor, invited?: Stamp): boolean => {
  if (!sender) return false;
  const mine = (person: string) => person === by.person || !!invited && by.listed?.(invited)?.get(person) === by.person;
  return sender.to === "agent"
    ? by.agent?.id === sender.agent && mine(sender.person)
    : !by.agent && mine(sender.person);
};

export function mayChangeMessage(change: RecordChange<typeof messages>, by: Actor): May {
  if (change.is === "create") return yes;
  if (change.is === "change") return notYours;
  return mayWithdraw(change.before, by, mineFor(by)) ? yes : notYours;
}

export function mayChangeCoSenderConfirm(change: RecordChange<typeof coSenderConfirms, typeof messages>, by: Actor): May {
  if (by.solo) return notYours;
  if (change.is === "change" && (change.field === "message" || change.field === "sender")) return notYours;
  const { sender, message } = change.is === "create" ? change.set : change.before;
  if (!message || !sender) return notYours;
  if (change.is !== "create" && matchesCoSender(sender, by)) return yes;
  const msg = change.other(messages, message);
  if (!msg) return notYours;
  if (msg === "new") return matchesCoSender(sender, by) ? yes : notYours;
  const invited = msg.before.$.made;
  if (invited.old || !matchesCoSender(sender, by, invited)) return notYours;
  return (msg.before.coSenders ?? []).some(one => coSenderKey(one) === coSenderKey(sender)) ? yes : notYours;
}

export function mayChangeAcknowledgement(change: RecordChange<typeof acknowledgements, typeof messages>, by: Actor): May {
  if (by.solo || by.agent) return notYours;
  if (change.is === "create") {
    const key = change.set.message;
    if (!key || change.set.person !== by.person) return notYours;
    return change.other(messages, key) ? yes : notYours;
  }
  if (change.is === "change") return notYours;
  return change.before.person === by.person ? yes : notYours;
}

export function mayChangeReplyWait(change: RecordChange<typeof replyWaits, typeof messages>, by: Actor): May {
  if (by.solo) return notYours;
  const mine = mineFor(by);
  const key = change.is === "create" ? change.set.message : change.before.message;
  if (!key) return notYours;
  const msg = change.other(messages, key);
  const isAuthor = msg === "new" || (msg !== null && mayWithdraw(msg.before, by, mine));
  if (change.is === "create") return isAuthor ? yes : notYours;
  if (change.is === "change") {
    if (change.field === "message" || change.field === "person") return notYours;
    if (isAuthor) return yes;
    const { person, $ } = change.before;
    return !by.agent && (mine(person) || by.listed?.($.made)?.get(person) === by.person) ? yes : notYours;
  }
  return isAuthor ? yes : notYours;
}
