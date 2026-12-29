import { namesFit, sourceOf } from "../../contracts/comment.ts";
import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { ensureFile, pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import {
  concernOf, createFromOrbit, createMessage, drafts, itemsOf, limits, mayWithdraw, messageFields, messageOf, messageRefusals, messages, setDraft, withdrawMessage,
  type Message, type MessageKey, type Recipient,
} from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Key, type Name, type Of, type Tx } from "../../kernel/index.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import { dedupeRecipients, recipientKey } from "./recipients.ts";
import { deriveTitle, mineOf } from "./words.ts";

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
};



function canonicalRecipients(list: readonly Recipient[], alone: boolean): string {
  return JSON.stringify(list.map(one => recipientKey(one, alone)).sort());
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
  for (const one of list) {
    if (one.to === "everyone") {
      if (alone) throw new Refusal("not-here", messageRefusals["not-here"]);
      continue;
    }
    if (!one.person.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (one.to === "agent" && !one.agent.trim()) throw new Refusal("not-here", messageRefusals["not-here"]);
    if (alone && one.person !== by.person && !mineIds?.has(one.person)) {
      throw new Refusal("not-here", messageRefusals["not-here"]);
    }
  }
  return dedupeRecipients(list, alone);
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
      const title = deriveTitle(input.title, input.text);
      const about = resolveAbout(tx, context, register(), input.about, input.notes, names, input.text);
      const days = input.days;
      if (input.sending) {
        const key = messageOf(input.sending, tx.by, alone);
        const existing = tx.get(messages, key);
        if (existing) {
          const diff = firstDifference(existing, { by: tx.by, to, title, text: input.text, names, about, days }, alone);
          if (diff) throw takenRefusal(diff);
          return { message: key, was: "already" as const };
        }
        tx.create(messages, { to, title, said: { text: input.text, names }, about, ...(days !== undefined && { days }), automatic: false }, { key });
        return { message: key, was: "posted" as const };
      }
      const candidate = { by: tx.by, to, title, text: input.text, names, about, days };
      for (const existing of tx.all(messages)) {
        if (existing.$.made.old) continue;
        if (firstDifference(existing, candidate, alone) === null) {
          return { message: existing.message, was: "already" as const };
        }
      }
      const key = tx.create(messages, { to, title, said: { text: input.text, names }, about, ...(days !== undefined && { days }), automatic: false });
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
      const mine = mineOf(context.workspace.kind, tx.by.person, identity());
      if (tx.by.agent && concernOf(row, tx.by, mine) === null) {
        throw new Refusal("missing", { zh: "找不到这条消息", en: "This message can’t be found" });
      }
      if (!mayWithdraw(row, tx.by, mine)) {
        throw new Refusal("not-yours", messageRefusals["not-yours"]);
      }
      tx.delete(messages, message);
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
