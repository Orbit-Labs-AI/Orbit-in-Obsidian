import { isActive, requests } from "../../contracts/agent.ts";
import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { marks, readMarkState } from "../../contracts/inbox.ts";
import {
  acknowledgements, coSenderConfirmOf, coSenderConfirms, coSenderKey, getMessage, itemsOf, limits, listMessages, markedAs, messageRefusals, messages, replyWaits, standsUntil,
  type Line, type Message, type MessageKey, type Mine,
} from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Eye, type Key, type Of } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { acknowledgementCounts, confirmCounts, messageProof, replyWaitCounts } from "./proof.ts";
import { proofNeedsSign } from "../../shared/record-proof.ts";
import { clip, messageConcern, mineOf, noteTitle } from "./words.ts";

export interface ReadDeps {
  readonly context: Context;
  readonly register: () => FileRegister | undefined;
  readonly identity: () => IdentityReads | undefined;
}

type AboutEntry = Of<typeof getMessage.output>["about"][number];

function toLine(row: Message, read: boolean, identity: IdentityReads | undefined, workspace: "solo" | "team"): Line {
  const proof = messageProof(row, { workspace, private: row.$.private, identity });
  const author = proofNeedsSign(proof) ? null : authorOf(row.$.made);
  const until = standsUntil(row);
  return {
    message: row.message,
    title: row.title,
    start: clip(row.said.text, limits.start),
    length: row.said.text.length,
    from: row.automatic ? null : author ? { person: author.person, agent: author.agent?.id ?? null } : null,
    automatic: row.automatic,
    to: row.to,
    about: itemsOf(row).slice(0, limits.about),
    at: writtenAt(row.$.made),
    until: Number.isFinite(until) ? new Date(until).toISOString() : null,
    read,
  };
}

type WaitCounts = (wait: import("../../contracts/message.ts").ReplyWait, message: Message) => boolean;
type ProofCtx = { readonly identity?: IdentityReads | undefined; readonly workspace: "solo" | "team" };

function resolveAboutEntry(
  item: Key,
  eye: Eye,
  context: Context,
  reg: FileRegister | undefined,
  mine: Mine,
  waitCounts?: WaitCounts,
  proofCtx?: ProofCtx,
): AboutEntry {
  if (item.startsWith("file:")) {
    const fileKey = item as FileKey;
    const row = eye.get(registeredFiles, fileKey);
    const hidden = { item, title: null, path: null, is: "unknown" } as const;
    const shared = (path: string) => (reg?.privacy(path, eye) ?? pagePrivacy(context.workspace, path)) === "shared";
    if (row && (row.$.private || !shared(row.path))) return hidden;
    const info = reg?.about(fileKey, eye);
    if (info) {
      if (info.is === "unknown" || info.private || !row || info.path && !shared(info.path)) return hidden;
      if (info.is === "on-its-way") return { item, title: null, path: null, is: info.is };
      return { item, title: info.path ? noteTitle(info.path) : null, path: info.path, is: info.is };
    }
    if (row) return { item, title: noteTitle(row.path), path: row.path, is: row.gone ? "deleted" : "here" };
    const fate = eye.fate(registeredFiles, fileKey);
    if (fate === "deleted") return { item, title: null, path: null, is: "deleted" };
    if (fate === "on-its-way") return { item, title: null, path: null, is: "on-its-way" };
    return { item, title: null, path: null, is: "unknown" };
  }
  if (item.startsWith("task:")) {
    const row = eye.get(tasks, item as TaskKey);
    if (row) {
      if (row.$.private) return { item, title: null, path: null, is: "unknown" };
      return { item, title: row.title, path: null, is: "here" };
    }
    const fate = eye.fate(tasks, item as TaskKey);
    if (fate === "deleted") return { item, title: null, path: null, is: "deleted" };
    if (fate === "on-its-way") return { item, title: null, path: null, is: "on-its-way" };
    return { item, title: null, path: null, is: "unknown" };
  }
  if (item.startsWith("decision:")) {
    const row = eye.get(decisions, item as DecisionKey);
    if (row) {
      if (row.$.private) return { item, title: null, path: null, is: "unknown" };
      return { item, title: row.question, path: null, is: "here" };
    }
    const fate = eye.fate(decisions, item as DecisionKey);
    if (fate === "deleted") return { item, title: null, path: null, is: "deleted" };
    if (fate === "on-its-way") return { item, title: null, path: null, is: "on-its-way" };
    return { item, title: null, path: null, is: "unknown" };
  }
  if (item.startsWith("message:")) {
    const row = eye.get(messages, item as MessageKey);
    if (row && messageConcern(row, eye.by, mine, eye, context.workspace.kind === "solo", waitCounts, proofCtx) !== null) {
      return { item, title: row.title, path: null, is: "here" };
    }
    return { item, title: null, path: null, is: "unknown" };
  }
  return { item, title: null, path: null, is: "unknown" };
}

export function readOps({ context, register, identity }: ReadDeps) {
  return {
    listMessages(input: Of<typeof listMessages.input>, eye: Eye): Of<typeof listMessages.output> {
      const alone = context.workspace.kind === "solo";
      const idReads = identity();
      const mine = mineOf(context.workspace.kind, eye.by.person, idReads);
      const waitCounts: WaitCounts = (wait, message) => replyWaitCounts(message, wait, idReads, context.workspace.kind);
      const proofCtx: ProofCtx = { identity: idReads, workspace: context.workspace.kind };
      const now = context.now();
      const needle = input.words?.trim().toLowerCase() ?? "";
      const sinceMs = input.since ? Date.parse(input.since) : Number.NaN;
      const hasSince = !Number.isNaN(sinceMs);
      const hasMarks = eye.all(marks)[Symbol.iterator]().next().done !== true;
      let noteKeys: ReadonlySet<Key> | null = null;
      if (input.about?.startsWith("file:") && !resolveAboutEntry(input.about, eye, context, register(), mine, waitCounts, proofCtx).path) {
        noteKeys = new Set();
      } else if (input.note) {
        const raw = input.note.trim(), reg = register();
        const keys = new Set<Key>();
        const add = (file: FileKey) => {
          if (resolveAboutEntry(file, eye, context, reg, mine, waitCounts, proofCtx).path) keys.add(file);
        };
        if (raw.startsWith("file:")) {
          add(raw as FileKey);
        } else if (raw) {
          if (reg?.privacy(raw, eye) === "shared") {
            const found = reg.keyOf(raw, eye);
            if (found) add(found);
            for (const extra of reg.keysOf(raw, eye)) add(extra);
          }
          const folded = raw.toLowerCase();
          const stripped = folded.replace(/\.md$/i, "");
          for (const fileRow of eye.all(registeredFiles, "shared")) {
            if (fileRow.$.private) continue;
            const p = fileRow.path.toLowerCase();
            const base = p.split("/").at(-1)?.replace(/\.md$/i, "") ?? "";
            if (p === folded || p.replace(/\.md$/i, "") === stripped || base === stripped) {
              add(fileRow.file);
            }
          }
        }
        noteKeys = keys;
      }

      let waitingKeys: ReadonlySet<MessageKey> | null = null;
      if (input.waiting) {
        const set = new Set<MessageKey>();
        for (const req of eye.all(requests)) {
          if (!isActive(req.state)) continue;
          for (const target of req.on) {
            if (target.startsWith("message:")) set.add(target as MessageKey);
          }
        }
        if (!alone) {
          for (const wait of eye.all(replyWaits)) {
            const message = eye.get(messages, wait.message);
            if (message && wait.status === "waiting" && waitCounts(wait, message)) set.add(wait.message);
          }
        }
        waitingKeys = set;
      }

      const matched: { readonly row: Message; readonly at: string; readonly read: boolean }[] = [];
      let unreadCount = 0;

      for (const row of eye.all(messages)) {
        const concern = messageConcern(row, eye.by, mine, eye, alone, waitCounts, proofCtx);
        if (concern === null) continue;
        if (input.of && concern !== input.of) continue;
        if (!input.past && standsUntil(row) <= now) continue;
        const at = row.$.made.at ?? "";
        if (hasSince) {
          const parsed = at ? Date.parse(at) : Number.NaN;
          if (Number.isNaN(parsed) || parsed < sinceMs) continue;
        }
        if (input.about && !row.about.includes(input.about) && !itemsOf(row).includes(input.about)) continue;
        if (noteKeys !== null && (noteKeys.size === 0 || !itemsOf(row).some(item => noteKeys.has(item)))) continue;
        if (waitingKeys !== null && !waitingKeys.has(row.message)) continue;
        if (needle && !row.title.toLowerCase().includes(needle) && !row.said.text.toLowerCase().includes(needle)) continue;
        const read = hasMarks
          ? readMarkState(eye, `message/${row.message}`, "sent", eye.by, alone, row.$.private, row.asWritten?.read).read
          : row.asWritten?.read ?? false;
        if (input.unread && read) continue;
        if (!read) unreadCount += 1;
        matched.push({ row, at, read });
      }

      const direction = input.oldest ? 1 : -1;
      matched.sort((a, b) => {
        if (a.at !== b.at) return a.at < b.at ? -direction : direction;
        return a.row.message < b.row.message ? -direction : a.row.message > b.row.message ? direction : 0;
      });

      let startIndex = 0;
      if (input.after !== undefined) {
        const idx = matched.findIndex(item => item.row.message === input.after);
        if (idx < 0) throw new Refusal("stale", messageRefusals.stale);
        startIndex = idx + 1;
      }

      const limit = input.most ?? 20;
      const slice = matched.slice(startIndex, startIndex + limit);
      const more = startIndex + slice.length < matched.length ? slice.at(-1)!.row.message : null;
      return {
        messages: slice.map(item => toLine(item.row, item.read, idReads, context.workspace.kind)),
        all: matched.length,
        unread: unreadCount,
        more,
      };
    },

    getMessage(input: Of<typeof getMessage.input>, eye: Eye): Of<typeof getMessage.output> {
      const row = eye.get(messages, input.message);
      const alone = context.workspace.kind === "solo";
      const idReads = identity();
      const mine = mineOf(context.workspace.kind, eye.by.person, idReads);
      const waitCounts: WaitCounts = (wait, message) => replyWaitCounts(message, wait, idReads, context.workspace.kind);
      const proofCtx: ProofCtx = { identity: idReads, workspace: context.workspace.kind };
      if (!row || messageConcern(row, eye.by, mine, eye, alone, waitCounts, proofCtx) === null) {
        throw new Refusal("missing", messageRefusals.missing);
      }
      const { entry, round } = markedAs(row.message);
      const { read } = readMarkState(eye, entry, round, eye.by, alone, row.$.private, row.asWritten?.read);
      const reg = register();
      const about = itemsOf(row).slice(0, 200).map(item => resolveAboutEntry(item, eye, context, reg, mine, waitCounts, proofCtx));
      const coSenders = alone
        ? []
        : (row.coSenders ?? []).map(sender => {
          const confirmRow = eye.get(coSenderConfirms, coSenderConfirmOf(row.message, coSenderKey(sender)));
          return { sender, confirmed: Boolean(confirmRow && confirmCounts(idReads, context.workspace.kind, confirmRow, sender, row.$.made)) };
        });
      const gotIt: { readonly person: Message["$"]["made"]["by"] extends infer B ? B extends { readonly person: infer P } ? P : string : string; readonly at: string }[] = [];
      if (!alone) {
        for (const ack of eye.all(acknowledgements)) {
          if (ack.message === row.message && acknowledgementCounts(idReads, context.workspace.kind, ack)) gotIt.push({ person: ack.person, at: ack.at });
        }
        gotIt.sort((a, b) => a.at.localeCompare(b.at) || a.person.localeCompare(b.person));
      }
      const waitingPeople: { readonly person: typeof gotIt[number]["person"]; readonly status: "waiting" | "replied" | "ended" }[] = [];
      if (!alone) {
        for (const wait of eye.all(replyWaits)) {
          if (wait.message === row.message && waitCounts(wait, row)) waitingPeople.push({ person: wait.person, status: wait.status });
        }
        waitingPeople.sort((a, b) => a.person.localeCompare(b.person));
      }
      const waitingAgents: { readonly request: import("../../contracts/agent.ts").RequestRow["request"]; readonly state: string }[] = [];
      for (const req of eye.all(requests)) {
        if (req.on.includes(row.message)) waitingAgents.push({ request: req.request, state: req.state });
      }
      return { message: toLine(row, read, idReads, context.workspace.kind), text: row.said.text, about, coSenders, gotIt, waitingPeople, waitingAgents };
    },
  };
}
