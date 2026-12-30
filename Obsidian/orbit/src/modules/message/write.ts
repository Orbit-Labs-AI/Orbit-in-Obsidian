import { namesFit, sourceOf } from "../../contracts/comment.ts";
import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { ensureFile, pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import {
  ackOf, acknowledgeMessage, acknowledgements, askPeople, coSenderConfirmOf, coSenderConfirms, coSenderKey, confirmCoSender, createFromOrbit, createMessage, drafts, endWaiting, itemsOf, limits, messageFields, messageOf, messageRefusals, messages, replyWaits, setDraft, waitOf, withdrawMessage,
  type CoSender, type Message, type MessageKey, type Recipient,
} from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Key, type Name, type Of, type Tx } from "../../kernel/index.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import { replyWaitCounts } from "./proof.ts";
import { dedupeRecipients, recipientKey } from "./recipients.ts";
import { deriveTitle, mayWithdrawBy, messageConcern, mineOf } from "./words.ts";

export interface WriteDeps {
  readonly context: Context;
  readonly register: () => FileRegister | undefined;
  readonly identity: () => IdentityReads | undefined;
}

const fieldLabels: Readonly<Record<string, Name>> = {
  author: messageFields.from,
  to: messageFields.to,
  title: messageFields.title,
  text: messageFields.said,
  names: messageFields.said,
  about: messageFields.about,
  days: messageFields.days,
  coSenders: messageFields.from,
  askReply: messageFields.to,
};



function canonicalRecipients(list: readonly Recipient[], alone: boolean): string {
  return JSON.stringify(list.map(one => recipientKey(one, alone)).sort());
}

function validateCoSenders(
  raw: readonly CoSender[] | undefined,
  by: By,
  alone: boolean,
): CoSender[] | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  if (alone) throw new Refusal("team-only", messageRefusals["team-only"]);
  if (raw.length > limits.coSenders) throw new Refusal("too-many-senders", messageRefusals["too-many-senders"]);
  const posterKey = by.agent ? `agent:${by.person}:${by.agent.id}` : `person:${by.person}`;
  const seen = new Set<string>([posterKey]);
  const out: CoSender[] = [];
  for (const one of raw) {
    if (!one.person.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (one.to === "agent" && !one.agent.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    const k = coSenderKey(one);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(one);
  }
  if (out.length > limits.coSenders) throw new Refusal("too-many-senders", messageRefusals["too-many-senders"]);
  return out.length ? out : undefined;
}

function validateAskReply(
  raw: readonly By["person"][] | undefined,
  alone: boolean,
): By["person"][] | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  if (alone) throw new Refusal("team-only", messageRefusals["team-only"]);
  const seen = new Set<By["person"]>();
  const out: By["person"][] = [];
  for (const one of raw) {
    if (!one.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (seen.has(one)) continue;
    seen.add(one);
    out.push(one);
  }
  if (out.length > limits.to) throw new Refusal("too-many", messageRefusals["too-many"]);
  return out.length ? out : undefined;
}

function expandAgentsOf(
  personId: string,
  by: By,
  alone: boolean,
  identity: IdentityReads | undefined,
  mineIds: ReadonlySet<string> | undefined,
): Recipient[] {
  const out: Recipient[] = [];
  const isMine = alone || personId === by.person || Boolean(mineIds?.has(personId));
  if (isMine) {
    for (const local of identity?.localAgents() ?? []) {
      const id = local.id.trim();
      if (id) out.push({ to: "agent", person: alone ? by.person : personId, agent: id });
    }
    for (const remote of identity?.places() ?? []) {
      const id = remote.agent.trim();
      if (remote.mine && id) out.push({ to: "agent", person: alone ? by.person : remote.person, agent: id });
    }
  } else {
    for (const remote of identity?.places() ?? []) {
      const id = remote.agent.trim();
      if (remote.person === personId && id) out.push({ to: "agent", person: remote.person, agent: id });
    }
  }
  const deduped = dedupeRecipients(out, alone);
  if (!deduped.length) throw new Refusal("not-here", messageRefusals["not-here"]);
  return deduped;
}

function validateRecipients(
  raw: readonly Recipient[] | undefined,
  by: By,
  alone: boolean,
  identity: IdentityReads | undefined,
  defaultToPerson: boolean,
): Recipient[] {
  let list: readonly Recipient[];
  if (raw === undefined) {
    if (!defaultToPerson) throw new Refusal("nobody", messageRefusals.nobody);
    list = [{ to: "person", person: by.person }];
  } else {
    if (raw.length === 0) throw new Refusal("nobody", messageRefusals.nobody);
    if (raw.length > limits.to) throw new Refusal("too-many", messageRefusals["too-many"]);
    list = raw;
  }
  const mineIds = identity ? new Set(identity.mine()) : undefined;
  const expanded: Recipient[] = [];
  for (const one of list) {
    if (one.to === "everyone") {
      if (alone) throw new Refusal("not-here", messageRefusals["not-here"]);
      expanded.push(one);
      continue;
    }
    if (!one.person.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (one.to === "agent" && !one.agent.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (alone && one.person !== by.person && !mineIds?.has(one.person)) {
      throw new Refusal("not-here", messageRefusals["not-here"]);
    }
    if (one.to === "agents-of") {
      expanded.push(...expandAgentsOf(one.person, by, alone, identity, mineIds));
    } else {
      expanded.push(one);
    }
  }
  const deduped = dedupeRecipients(expanded, alone);
  if (deduped.length > limits.to) throw new Refusal("too-many", messageRefusals["too-many"]);
  return deduped;
}

function checkItem(
  tx: Tx,
  context: Context,
  register: FileRegister | undefined,
  item: Key,
): void {
  if (item.startsWith("file:")) {
    const fileKey = item as FileKey;
    const row = tx.get(registeredFiles, fileKey);
    if (row?.$?.private) throw new Refusal("private", messageRefusals.private);
    if (register) {
      const info = register.about(fileKey, tx.visible);
      if (info.is === "here") {
        if (info.private || classifyTarget(context.workspace, register, fileKey, undefined, tx.visible) !== "shared") {
          throw new Refusal("private", messageRefusals.private);
        }
        return;
      }
      if (info.is === "on-its-way") {
        if (info.private) throw new Refusal("private", messageRefusals.private);
        return;
      }
      if (!row || row.gone) throw new Refusal("no-item", messageRefusals["no-item"]);
      if (pagePrivacy(context.workspace, row.path) !== "shared") throw new Refusal("private", messageRefusals.private);
      return;
    }
    if (!row || row.gone) throw new Refusal("no-item", messageRefusals["no-item"]);
    if (pagePrivacy(context.workspace, row.path) !== "shared") throw new Refusal("private", messageRefusals.private);
    return;
  }
  if (item.startsWith("task:")) {
    const row = tx.get(tasks, item as TaskKey);
    if (!row) throw new Refusal("no-item", messageRefusals["no-item"]);
    if (row.$?.private) throw new Refusal("private", messageRefusals.private);
    return;
  }
  if (item.startsWith("decision:")) {
    const row = tx.get(decisions, item as DecisionKey);
    if (!row) throw new Refusal("no-item", messageRefusals["no-item"]);
    if (row.$?.private) throw new Refusal("private", messageRefusals.private);
    return;
  }
  if (item.startsWith("message:")) {
    const row = tx.get(messages, item as MessageKey);
    if (!row) throw new Refusal("no-item", messageRefusals["no-item"]);
    if (row.$?.private) throw new Refusal("private", messageRefusals.private);
  }
}

function resolveAbout(
  tx: Tx,
  context: Context,
  register: FileRegister | undefined,
  about: readonly Key[] | undefined,
  notes: readonly string[] | undefined,
  names: Message["said"]["names"],
  text: string,
): Key[] {
  const keys: Key[] = [...(about ?? [])];
  for (const path of notes ?? []) {
    if (pagePrivacy(context.workspace, path) !== "shared") {
      throw new Refusal("private", messageRefusals.private);
    }
    try {
      const { file } = tx.do(ensureFile, { path });
      keys.push(file);
    } catch (error) {
      if (error instanceof Refusal) {
        if (error.code === "private") throw new Refusal("private", messageRefusals.private);
        if (error.code === "missing" || error.code === "invalid") throw new Refusal("no-item", messageRefusals["no-item"]);
      }
      throw error;
    }
  }
  const unique = [...new Set(keys)];
  if (unique.length > limits.about) {
    throw new Refusal("too-many", { zh: "一条消息最多关联 20 项内容", en: "A message can be about 20 items at most" });
  }
  for (const item of unique) checkItem(tx, context, register, item);
  for (const item of itemsOf({ about: [], said: { text, names } })) {
    checkItem(tx, context, register, item);
  }
  return unique;
}

function firstDifference(
  existing: Message,
  next: {
    readonly by: By;
    readonly to: readonly Recipient[];
    readonly title: string;
    readonly text: string;
    readonly names: Message["said"]["names"];
    readonly about: readonly Key[];
    readonly days: number | undefined;
    readonly coSenders: readonly CoSender[] | undefined;
    readonly askReply: readonly By["person"][] | undefined;
  },
  alone: boolean,
): string | null {
  if (existing.automatic) return "author";
  const oldBy = existing.$.made.by;
  if ((oldBy?.agent?.id ?? null) !== (next.by.agent?.id ?? null)) return "author";
  if (!alone && oldBy?.person !== next.by.person) return "author";
  if (canonicalRecipients(existing.to, alone) !== canonicalRecipients(next.to, alone)) return "to";
  if (existing.title !== next.title) return "title";
  if (existing.said.text !== next.text) return "text";
  if (JSON.stringify(existing.said.names) !== JSON.stringify(next.names)) return "names";
  if (JSON.stringify([...existing.about].sort()) !== JSON.stringify([...next.about].sort())) return "about";
  if ((existing.days ?? null) !== (next.days ?? null)) return "days";
  const oldCo = JSON.stringify((existing.coSenders ?? []).map(coSenderKey).sort());
  const nextCo = JSON.stringify((next.coSenders ?? []).map(coSenderKey).sort());
  if (oldCo !== nextCo) return "coSenders";
  const oldAsk = JSON.stringify([...(existing.askReply ?? [])].sort());
  const nextAsk = JSON.stringify([...(next.askReply ?? [])].sort());
  if (oldAsk !== nextAsk) return "askReply";
  return null;
}

function takenRefusal(field: string): Refusal {
  const label = fieldLabels[field] ?? { zh: field, en: field };
  return new Refusal("taken", {
    zh: `${messageRefusals.taken.zh}（${label.zh}不同）`,
    en: `${messageRefusals.taken.en} (${label.en} differs)`,
  }, { field });
}

export function writeOps({ context, register, identity }: WriteDeps) {
  const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait, message: Message) => replyWaitCounts(message, wait, identity(), context.workspace.kind);
  const proofCtx = () => ({ identity: identity(), workspace: context.workspace.kind });
  return {
    createMessage(tx: Tx, input: Of<typeof createMessage.input>) {
      if (!input.text.trim()) throw new Refusal("empty", messageRefusals.empty);
      const names = input.names ?? [];
      if (!namesFit({ text: input.text, names })) {
        throw new Refusal("invalid", { zh: "正文中的引用位置无效", en: "A reference offset in the text does not fit the text" });
      }
      const alone = context.workspace.kind === "solo";
      const idReads = identity();
      if (alone && tx.by.person !== context.me && !idReads?.mine().includes(tx.by.person)) {
        throw new Refusal("not-here", messageRefusals["not-here"]);
      }
      const to = validateRecipients(input.to, tx.by, alone, idReads, tx.by.agent !== undefined);
      const coSenders = validateCoSenders(input.with, tx.by, alone);
      const askReply = validateAskReply(input.askReply, alone);
      const title = deriveTitle(input.title, input.text);
      const about = resolveAbout(tx, context, register(), input.about, input.notes, names, input.text);
      const days = input.days;
      const payload = {
        to, title, said: { text: input.text, names }, about,
        ...(days !== undefined && { days }),
        ...(coSenders !== undefined && { coSenders }),
        ...(askReply !== undefined && { askReply }),
        automatic: false,
      };
      const seedReplyWaits = (messageKey: MessageKey) => {
        if (!askReply?.length) return;
        const at = new Date(context.now()).toISOString();
        for (const target of askReply) {
          const waitKey = waitOf(messageKey, target);
          if (!tx.get(replyWaits, waitKey)) {
            tx.create(replyWaits, { message: messageKey, person: target, status: "waiting", at }, { key: waitKey });
          }
        }
      };
      if (input.sending) {
        const key = messageOf(input.sending, tx.by, alone);
        const existing = tx.get(messages, key);
        if (existing) {
          const diff = firstDifference(existing, { by: tx.by, to, title, text: input.text, names, about, days, coSenders, askReply }, alone);
          if (diff) throw takenRefusal(diff);
          return { message: key, was: "already" as const };
        }
        tx.create(messages, payload, { key });
        seedReplyWaits(key);
        return { message: key, was: "posted" as const };
      }
      const candidate = { by: tx.by, to, title, text: input.text, names, about, days, coSenders, askReply };
      for (const existing of tx.all(messages)) {
        if (existing.$.made.old || existing.$.private) continue;
        if (firstDifference(existing, candidate, alone) === null) {
          return { message: existing.message, was: "already" as const };
        }
      }
      const key = tx.create(messages, payload);
      seedReplyWaits(key);
      return { message: key, was: "posted" as const };
    },

    createFromOrbit(tx: Tx, input: Of<typeof createFromOrbit.input>) {
      if (tx.by.agent) throw new Refusal("orbit-only", messageRefusals["orbit-only"]);
      if (!input.matter.trim()) throw new Refusal("invalid", { zh: "缺少事件键", en: "A matter key is required" });
      if (!input.text.trim()) throw new Refusal("empty", messageRefusals.empty);
      const alone = context.workspace.kind === "solo";
      const to = validateRecipients(input.to, tx.by, alone, identity(), true);
      const title = deriveTitle(input.title, input.text);
      const about = resolveAbout(tx, context, register(), input.about, input.notes, [], input.text);
      const key = sourceOf("message", JSON.stringify(["orbit", input.matter]));
      if (tx.get(messages, key)) return { message: key, was: "already" as const };
      const days = input.days;
      tx.create(messages, { to, title, said: { text: input.text, names: [] }, about, ...(days !== undefined && { days }), automatic: true }, { key });
      return { message: key, was: "posted" as const };
    },

    withdrawMessage(tx: Tx, { message }: Of<typeof withdrawMessage.input>) {
      const row = tx.get(messages, message);
      if (!row) throw new Refusal("missing", { zh: "找不到这条消息", en: "This message can’t be found" });
      const alone = context.workspace.kind === "solo";
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (tx.by.agent && messageConcern(row, tx.by, mine, tx, alone, waitCounts, proofCtx()) === null) {
        throw new Refusal("missing", { zh: "找不到这条消息", en: "This message can’t be found" });
      }
      if (!mayWithdrawBy(row, tx.by, context.workspace.kind, identity())) {
        throw new Refusal("not-yours", messageRefusals["not-yours"]);
      }
      tx.delete(messages, message);
    },

    confirmCoSender(tx: Tx, input: Of<typeof confirmCoSender.input>) {
      if (context.workspace.kind === "solo") throw new Refusal("team-only", messageRefusals["team-only"]);
      const row = tx.get(messages, input.message);
      if (!row || row.$.made.old) throw new Refusal("missing", messageRefusals.missing);
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (messageConcern(row, tx.by, mine, tx, false, waitCounts, proofCtx()) === null) throw new Refusal("missing", messageRefusals.missing);
      const invited = (row.coSenders ?? []).find(one => {
        if (tx.by.agent) return one.to === "agent" && mine(one.person, row.$.made) && one.agent === tx.by.agent.id;
        return one.to === "person" && mine(one.person, row.$.made);
      });
      if (!invited) throw new Refusal("not-invited", messageRefusals["not-invited"]);
      const sender = coSenderKey(invited);
      const confirmKey = coSenderConfirmOf(row.message, sender);
      const confirmed = input.confirm !== false;
      const at = new Date(context.now()).toISOString();
      if (tx.get(coSenderConfirms, confirmKey)) {
        tx.change(coSenderConfirms, confirmKey, { confirmed, at });
      } else {
        tx.create(coSenderConfirms, { message: row.message, sender: invited, confirmed, at }, { key: confirmKey });
      }
      return { message: row.message, sender, confirmed };
    },

    acknowledgeMessage(tx: Tx, input: Of<typeof acknowledgeMessage.input>) {
      if (context.workspace.kind === "solo") throw new Refusal("team-only", messageRefusals["team-only"]);
      const row = tx.get(messages, input.message);
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (!row || messageConcern(row, tx.by, mine, tx, false, waitCounts, proofCtx()) === null) throw new Refusal("missing", messageRefusals.missing);
      const ackKey = ackOf(row.message, tx.by.person);
      if (tx.get(acknowledgements, ackKey)) return { message: row.message, was: "already" as const };
      tx.create(acknowledgements, { message: row.message, person: tx.by.person, at: new Date(context.now()).toISOString() }, { key: ackKey });
      return { message: row.message, was: "noted" as const };
    },

    askPeople(tx: Tx, input: Of<typeof askPeople.input>) {
      if (context.workspace.kind === "solo") throw new Refusal("team-only", messageRefusals["team-only"]);
      const row = tx.get(messages, input.message);
      if (!row || row.$.made.old) throw new Refusal("missing", messageRefusals.missing);
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (messageConcern(row, tx.by, mine, tx, false, waitCounts, proofCtx()) === null) throw new Refusal("missing", messageRefusals.missing);
      if (!mayWithdrawBy(row, tx.by, context.workspace.kind, identity())) throw new Refusal("not-yours", messageRefusals["not-yours"]);
      const people = validateAskReply(input.people, false);
      if (!people?.length) throw new Refusal("nobody", messageRefusals.nobody);
      const at = new Date(context.now()).toISOString();
      for (const target of people) {
        const waitKey = waitOf(row.message, target);
        const existing = tx.get(replyWaits, waitKey);
        if (existing) {
          tx.change(replyWaits, waitKey, { status: "waiting", endedBy: null, at });
        } else {
          tx.create(replyWaits, { message: row.message, person: target, status: "waiting", at }, { key: waitKey });
        }
      }
      const waitingNow: By["person"][] = [];
      for (const w of tx.all(replyWaits)) {
        if (w.message === row.message && w.status === "waiting" && (!w.$ || replyWaitCounts(row, w, identity(), context.workspace.kind))) waitingNow.push(w.person);
      }
      return { message: row.message, waiting: waitingNow.sort() };
    },

    endWaiting(tx: Tx, input: Of<typeof endWaiting.input>) {
      if (context.workspace.kind === "solo") throw new Refusal("team-only", messageRefusals["team-only"]);
      const row = tx.get(messages, input.message);
      if (!row) throw new Refusal("missing", messageRefusals.missing);
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (messageConcern(row, tx.by, mine, tx, false, waitCounts, proofCtx()) === null) throw new Refusal("missing", messageRefusals.missing);
      const isAuthor = mayWithdrawBy(row, tx.by, context.workspace.kind, identity());
      const at = new Date(context.now()).toISOString();
      const targets: By["person"][] = [];
      if (input.person !== undefined) {
        if (!isAuthor && (tx.by.agent !== undefined || !mine(input.person, row.$.made))) throw new Refusal("not-yours", messageRefusals["not-yours"]);
        const waitKey = waitOf(row.message, input.person);
        const existing = tx.get(replyWaits, waitKey);
        if (!existing || existing.status !== "waiting" || !replyWaitCounts(row, existing, identity(), context.workspace.kind)) throw new Refusal("not-waiting", messageRefusals["not-waiting"]);
        targets.push(input.person);
      } else if (isAuthor) {
        for (const w of tx.all(replyWaits)) {
          if (w.message === row.message && w.status === "waiting" && (!w.$ || replyWaitCounts(row, w, identity(), context.workspace.kind))) targets.push(w.person);
        }
        if (!targets.length) throw new Refusal("not-waiting", messageRefusals["not-waiting"]);
      } else {
        if (tx.by.agent !== undefined) throw new Refusal("not-yours", messageRefusals["not-yours"]);
        const selfKey = waitOf(row.message, tx.by.person);
        const existing = tx.get(replyWaits, selfKey);
        if (!existing || existing.status !== "waiting" || !replyWaitCounts(row, existing, identity(), context.workspace.kind)) throw new Refusal("not-waiting", messageRefusals["not-waiting"]);
        targets.push(tx.by.person);
      }
      const nextStatus = input.as ?? (isAuthor && !(targets.length === 1 && !tx.by.agent && mine(targets[0]!, row.$.made)) ? "ended" : "replied");
      for (const target of targets) {
        const waitKey = waitOf(row.message, target);
        tx.change(replyWaits, waitKey, { status: nextStatus, endedBy: tx.by.person, at });
      }
      return { message: row.message, ended: targets.sort() };
    },

    setDraft(tx: Tx, input: Of<typeof setDraft.input>) {
      if (input.values === undefined) {
        if (tx.get(drafts, input.draft)) {
          tx.change(drafts, input.draft, { to: [], title: "", days: null });
        }
        return;
      }
      const alone = context.workspace.kind === "solo";
      const to = dedupeRecipients(input.values.to, alone);
      const title = input.values.title;
      const days = input.values.days;
      if (tx.get(drafts, input.draft)) {
        tx.change(drafts, input.draft, { to, title, days });
        return;
      }
      tx.create(drafts, { to, title, ...(days !== null ? { days } : {}) }, { key: input.draft });
    },
  };
}
