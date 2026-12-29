import type { Actor, RecordChange } from "../../contracts/access.ts";
import {
  acknowledgements, coSenderConfirms, coSenderKey, mayWithdraw, messages, replyWaits,
  type CoSender,
} from "../../contracts/message.ts";
import type { May } from "../../kernel/index.ts";

const yes: May = { yes: true };
const notYours: May = {
  yes: false,
  code: "not-allowed",
  says: { en: "You cannot change this message record.", zh: "没有权限修改这条消息记录。" },
};

const mineFor = (by: Actor) => (person: string) => by.solo || person === by.person;

const matchesCoSender = (sender: CoSender | null | undefined, by: Actor): boolean => {
  if (!sender) return false;
  const mine = mineFor(by);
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
  if (change.is === "create") {
    const sender = change.set.sender;
    const key = change.set.message;
    if (!key || !matchesCoSender(sender, by)) return notYours;
    const msg = change.other(messages, key);
    if (!msg) return notYours;
    if (msg !== "new") {
      if (msg.before.$.made.old) return notYours;
      const invited = (msg.before.coSenders ?? []).some(one => coSenderKey(one) === coSenderKey(sender!));
      if (!invited) return notYours;
    }
    return yes;
  }
  if (change.is === "change") {
    if (change.field === "message" || change.field === "sender") return notYours;
    return matchesCoSender(change.before.sender, by) ? yes : notYours;
  }
  return matchesCoSender(change.before.sender, by) ? yes : notYours;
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
    return !by.agent && mine(change.before.person) ? yes : notYours;
  }
  return isAuthor ? yes : notYours;
}
