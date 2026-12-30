import { isActive, requests } from "../../contracts/agent.ts";
import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { act, openItem, type ItemCode, type ItemNow, type Line, type Seen, type Step } from "../../contracts/detail.ts";
import { registerChanged, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, openIdentity, type IdentityReads, type Member } from "../../contracts/identity.ts";
import { marks, readMarkState, updateEntries } from "../../contracts/inbox.ts";
import {
  ackOf, acknowledgeMessage, acknowledgements, askPeople, coSenderConfirmOf, coSenderConfirms, coSenderKey, confirmCoSender, endWaiting, itemsOf, markedAs, messages, replyWaits, standsUntil, withdraw, withdrawMessage,
  type CoSender, type Message, type MessageKey,
} from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import type { Context, Draw, Key, Stay } from "../../kernel/index.ts";
import { localDay, stampText } from "../../shared/day.ts";
import { EmptyState, h, ItemLink, mount, openDialog, Picker, ProofMark, screens, sentence, state, StateMark } from "../../ui/index.ts";
import { acknowledgementCounts, confirmCounts, invitedSenders, messageProof, replyPeople, replyWaitCounts } from "./proof.ts";
import { proofNeedsSign } from "../../shared/record-proof.ts";
import { discoverTeamRecipients, teamParticipants } from "./recipients.ts";
import { waitsInInbox } from "./waiting.ts";
import {
  mayWithdrawBy, messageConcern, mineOf, myWaits, nameOfWords, noteTitle, recipientsWords, senderWords, words, type NamingContext,
} from "./words.ts";

export interface ItemDeps {
  readonly context: Context;
  readonly register: () => FileRegister | undefined;
  readonly identity: () => IdentityReads | undefined;
  readonly members?: () => readonly Member[] | undefined;
}

function follow(stay: Stay, tell: () => void) {
  let queued = false, ended = false;
  const defer = () => {
    if (queued || ended || stay.signal.aborted) return;
    queued = true;
    void Promise.resolve().then(() => { queued = false; if (!ended && !stay.signal.aborted) tell(); });
  };
  const stop = [
    stay.live(messages, {}, defer),
    stay.live(marks, {}, defer),
    stay.live(coSenderConfirms, {}, defer),
    stay.live(acknowledgements, {}, defer),
    stay.live(replyWaits, {}, defer),
    stay.live(requests, {}, defer),
    stay.live(registeredFiles, {}, defer),
    stay.live(tasks, {}, defer),
    stay.live(decisions, {}, defer),
    stay.rights(defer),
  ];
  if (typeof stay.items === "function") stop.push(stay.items(identityReads, defer));
  if (typeof stay.on === "function") {
    stay.on(identityChanged, defer);
    stay.on(registerChanged, defer);
  }
  return () => { ended = true; for (const end of stop) end(); };
}

function seenOf(row: Message): Seen<MessageKey> {
  return { key: row.message, title: row.title, revision: row.$.revision };
}

function namingFor(stay: Stay, context: Context, identity: IdentityReads | undefined): NamingContext {
  return {
    me: stay.me,
    workspace: stay.workspace.kind,
    device: context.device,
    identity,
    nameOf: id => stay.nameOf(id),
  };
}

function aboutDraw({ context, register, identity }: ItemDeps): Draw {
  return (screen, stay) => {
    mount(screen, stay, surface => {
      const { item } = screen.input as { item: MessageKey };
      const tick = state(0);
      const liveMessages = surface.live<Message>(messages, { where: (row: Message) => row.message === item });
      surface.live(registeredFiles, {});
      surface.live(tasks, {});
      surface.live(decisions, {});
      if (typeof stay.on === "function") {
        stay.on(registerChanged, () => { tick.value += 1; });
      }
      const ui = context.has(screens) ? context.use(screens) : undefined;
      const open = (key: Key) => { void stay.call(openItem, { item: key }); };

      return () => {
        void tick.value;
        const row = liveMessages.value[0] ?? context.deleted(messages, item);
        if (!row) return sentence(words.noAbout, {}, "side");
        const mine = mineOf(stay.workspace.kind, stay.me, identity());
        const keys = itemsOf(row);
        const rawAbout = row.asWritten?.about?.map(one => one.trim()).filter(Boolean) ?? [];
        if (!keys.length && !rawAbout.length) return sentence(words.noAbout, {}, "side");
        const reg = register();
        const lines = keys.map(key => {
          if (key.startsWith("file:")) {
            const fileKey = key as FileKey;
            const fileRow = stay.get(registeredFiles, fileKey);
            if (fileRow?.$.private) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "note", title: key, hang: true, missing: words.itemMissing, onOpen: () => {} }),
              });
            }
            const info = reg?.about(fileKey, stay);
            if (info?.is === "here" && !info.private) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "note", title: noteTitle(info.path), hang: true, onOpen: () => { void ui?.notes.show(info.path); } }),
              });
            }
            if (fileRow && !fileRow.gone && !info) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "note", title: noteTitle(fileRow.path), hang: true, onOpen: () => { void ui?.notes.show(fileRow.path); } }),
              });
            }
            const label = info && !("private" in info && info.private) && "path" in info && info.path ? noteTitle(info.path) : fileRow ? noteTitle(fileRow.path) : key;
            const missing = info?.is === "on-its-way" && !info.private ? words.itemAway : info?.is === "deleted" || fileRow?.gone ? words.itemDeleted : words.itemMissing;
            return sentence(["{link}", "{link}"], {
              link: h(ItemLink, { key, to: "note", title: label, hang: true, missing, onOpen: () => {} }),
            });
          }
          if (key.startsWith("task:")) {
            const task = stay.get(tasks, key as TaskKey);
            if (task) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "task", title: task.title, sign: h(StateMark, { state: task.status, words: "hidden" }), hang: true, onOpen: () => open(key) }),
              });
            }
            const fate = stay.fate(tasks, key as TaskKey);
            const missing = fate === "on-its-way" ? words.itemAway : fate === "deleted" ? words.itemDeleted : words.itemMissing;
            return sentence(["{link}", "{link}"], {
              link: h(ItemLink, { key, to: "task", title: stay.nameOf(key), hang: true, missing, onOpen: () => {} }),
            });
          }
          if (key.startsWith("decision:")) {
            const decision = stay.get(decisions, key as DecisionKey);
            if (decision) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "decision", title: decision.question, hang: true, onOpen: () => open(key) }),
              });
            }
            const fate = stay.fate(decisions, key as DecisionKey);
            const missing = fate === "on-its-way" ? words.itemAway : fate === "deleted" ? words.itemDeleted : words.itemMissing;
            return sentence(["{link}", "{link}"], {
              link: h(ItemLink, { key, to: "decision", title: stay.nameOf(key), hang: true, missing, onOpen: () => {} }),
            });
          }
          if (key.startsWith("message:")) {
            const other = stay.get(messages, key as MessageKey);
            const idReads = identity();
            const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait, message: Message) => replyWaitCounts(message, wait, idReads, stay.workspace.kind);
            if (other && messageConcern(other, { person: stay.me }, mine, stay, stay.workspace.kind === "solo", waitCounts, { identity: idReads, workspace: stay.workspace.kind }) !== null) {
              return sentence(["{link}", "{link}"], {
                link: h(ItemLink, { key, to: "message", title: other.title, hang: true, onOpen: () => open(key) }),
              });
            }
            return sentence(["{link}", "{link}"], {
              link: h(ItemLink, { key, to: "message", title: key, hang: true, missing: words.itemMissing, onOpen: () => {} }),
            });
          }
          return sentence(["{link}", "{link}"], {
            link: h(ItemLink, { key, to: "note", title: stay.nameOf(key), hang: true, missing: words.itemMissing, onOpen: () => {} }),
          });
        });
        const writtenLines = rawAbout.map((raw, index) => sentence(["{link}", "{link}"], {
          link: h(ItemLink, { key: `raw:${index}`, to: "note", title: raw, hang: true, missing: words.asWrittenNote, onOpen: () => {} }),
        }));
        return [...lines, ...writtenLines];
      };
    });
  };
}

export function messageProofPart(deps: ItemDeps): { readonly draw: Draw } {
  return {
    draw(screen, stay) {
      mount(screen, stay, surface => {
        const key = (screen.input as { readonly item: MessageKey }).item;
        const live = surface.live<Message>(messages, { where: (row: Message) => row.message === key });
        const idNow = state<IdentityReads | undefined>(deps.identity());
        surface.life.own(stay.items(identityReads, items => {
          const item = items[0];
          if (!item) { idNow.value = undefined; return; }
          if (item.code) { idNow.value = item.code; return; }
          void item.load().then(code => { if (!surface.life.ended) idNow.value = code; }, () => {});
        }));
        const tick = state(0);
        stay.on(identityChanged, () => { tick.value += 1; });
        return () => {
          void tick.value;
          void idNow.value;
          const row = live.value[0];
          if (!row) return null;
          const proof = messageProof(row, { workspace: surface.stay.workspace.kind, private: row.$.private, identity: idNow.value });
          if (!proof) return null;
          return h(ProofMark, {
            key: "proof",
            proof,
            mode: "line",
            onInspect: (signer: string) => {
              void surface.stay.call(openIdentity, { source: signer }).then(undefined, error => { surface.ground.host.report(error); });
            },
          });
        };
      });
    },
  };
}

function requestReplies(deps: ItemDeps, stay: Stay, row: Message, pending: readonly string[]) {
  const ui = deps.context.use(screens), identity = deps.identity();
  const choices = discoverTeamRecipients({
    me: stay.me, identity, members: deps.members?.(), history: [row], nameOf: key => stay.nameOf(key),
  });
  const options = teamParticipants(choices, stay.me, identity).people
    .filter(({ recipient }) => !pending.includes(recipient.person))
    .map(({ recipient, option }) => ({ ...option, id: recipient.person }));
  const selected = state<string[]>([]);
  openDialog(ui.here, ui.host.life, {
    key: `${askPeople.id}:${row.message}`, title: words.askReply, width: "small", start: {},
    draw: () => options.length ? h(Picker, {
      label: words.pickReplies, note: words.askHint, kind: "people", workspace: "team",
      searchable: true, multiple: true, options, selected,
    }) : h(EmptyState, { reason: words.nobodyToAsk }),
    ...options.length > 0 && { save: {
      label: words.askReply,
      run: async () => { await stay.call(askPeople, { message: row.message, people: selected.peek() }); },
    } },
  });
}

export function messageItemCode(deps: ItemDeps): ItemCode {
  const { context, identity } = deps;
  const findRow = (stay: Stay, key: MessageKey): Message | undefined => stay.get(messages, key) ?? context.deleted(messages, key);
  return {
    watch(item, stay, show) {
      const key = item as MessageKey;
      const tell = () => {
        const fate = stay.fate(messages, key);
        const gone = fate === "deleted";
        const row = gone ? context.deleted(messages, key) : stay.get(messages, key);
        if (!row) {
          show({ fate: fate === "on-its-way" ? fate : "unknown" });
          return;
        }
        const alone = stay.workspace.kind === "solo";
        const idReads = identity();
        const mine = mineOf(stay.workspace.kind, stay.me, idReads);
        const meBy = { person: stay.me };
        const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait, message: Message) => replyWaitCounts(message, wait, idReads, stay.workspace.kind);
        const confirmedFor = (sender: CoSender): boolean => {
          const confirm = stay.get(coSenderConfirms, coSenderConfirmOf(key, coSenderKey(sender)));
          return Boolean(confirm && confirmCounts(idReads, stay.workspace.kind, confirm, sender, row.$.made));
        };
        const concern = messageConcern(row, meBy, mine, stay, alone, waitCounts, { identity: idReads, workspace: stay.workspace.kind });
        if (concern === null) {
          show({ fate: "unknown" });
          return;
        }
        const { entry, round } = markedAs(key);
        const mark = readMarkState(stay, entry, round, meBy, alone, row.$.private, row.asWritten?.read);
        const target = { entries: [markedAs(key)], ...(row.$.private && { private: true }) };
        const untilMs = standsUntil(row);
        const markable = !(untilMs <= context.now()) || waitsInInbox(row, meBy, mine, stay, alone, concern, mark, { identity: idReads, workspace: stay.workspace.kind });
        const untilDay = Number.isFinite(untilMs) ? localDay(new Date(untilMs).toISOString()) : null;
        const rawText = row.said.text.trim();
        const bodyText = rawText === row.title.trim() ? "" : row.said.text;
        const validAt = row.$.made.at && !Number.isNaN(Date.parse(row.$.made.at)) ? row.$.made.at : null;
        const stateInfo = gone
          ? { words: nameOfWords(words.stateWithdrawn), mark: "canceled" as const }
          : mark.away
            ? { words: nameOfWords(words.stateAway), mark: "done" as const }
            : mark.read || concern === "from-me"
              ? { words: nameOfWords(words.stateRead), mark: "done" as const }
              : { words: nameOfWords(words.stateUnread), mark: "todo" as const };
        const seen = seenOf(row);
        const values = {
          title: row.title,
          from: key,
          to: key,
          at: validAt,
          said: bodyText,
          days: untilDay,
        };
        const texts = { said: { text: bodyText, revision: row.$.revision } };
        if (gone) {
          show({
            fate: "deleted",
            item: seen,
            values,
            texts,
            path: [],
            state: stateInfo,
            lines: [{ words: nameOfWords(words.withdrawnLine) }],
            steps: [],
          });
          return;
        }
        const lines: Line[] = [];
        if (row.asWritten && !row.asWritten.sure) {
          lines.push({ tone: "warn", words: nameOfWords(words.oldUnsureLine) });
        }
        const activeAgents = [...stay.all(requests)].filter(req => req.on.includes(key) && isActive(req.state));
        if (activeAgents.length > 0) {
          lines.push({ words: nameOfWords([words.waitingAgentsLine[0].replace("{n}", String(activeAgents.length)), words.waitingAgentsLine[1].replace("{n}", String(activeAgents.length))]) });
        }
        const pendingCo = !alone && !row.$.made.old
          ? invitedSenders(row, idReads).find(one => one.to === "person" && mine(one.person, row.$.made) && !confirmedFor(one))
          : undefined;
        if (pendingCo) {
          lines.push({ words: nameOfWords(words.coSenderPending) });
        }
        const myWait = alone ? undefined : myWaits(row, stay.me, stay, idReads).find(wait =>
          wait.status === "waiting" && replyWaitCounts(row, wait, idReads, stay.workspace.kind));
        if (myWait?.status === "waiting") {
          lines.push({ words: nameOfWords(words.askingYouToReply) });
        }
        const pendingPeople = !alone
          ? replyPeople(row, stay.all(replyWaits), idReads, stay.workspace.kind).filter(w => w.status === "waiting").map(w => w.person)
          : [];
        if (pendingPeople.length > 0) {
          const names = pendingPeople.map(p => stay.nameOf(p));
          lines.push({ words: nameOfWords([words.waitingOnPeople[0].replace("{who}", names.join("、")), words.waitingOnPeople[1].replace("{who}", names.join(", "))]) });
        }
        const acks = !alone
          ? [...stay.all(acknowledgements)].filter(a => a.message === key && acknowledgementCounts(idReads, stay.workspace.kind, a))
          : [];
        if (acks.length > 0) {
          const names = acks.map(a => stay.nameOf(a.person));
          lines.push({ words: nameOfWords([words.gotItBy[0].replace("{who}", names.join("、")), words.gotItBy[1].replace("{who}", names.join(", "))]) });
        }
        const steps: Step[] = [];
        if (markable) {
          if (mark.away) {
            steps.push({
              id: "put-back",
              name: nameOfWords(words.putBack),
              after: nameOfWords(words.putBackOne),
              icon: "archive-restore",
              item: seen,
              act: () => act(updateEntries, { ...target, set: { away: false } }, []),
            });
          } else {
            steps.push({
              id: "put-away",
              name: nameOfWords(words.putAway),
              after: nameOfWords(words.putAwayOne),
              icon: "archive",
              item: seen,
              act: () => act(updateEntries, { ...target, set: { away: true } }, []),
            });
            if (concern !== "from-me") {
              steps.push({
                id: mark.read ? "mark-unread" : "mark-read",
                name: nameOfWords(mark.read ? words.markUnread : words.markRead),
                after: nameOfWords(mark.read ? words.stateUnread : words.stateRead),
                icon: mark.read ? "circle-dot" : "check",
                item: seen,
                act: () => act(updateEntries, { ...target, set: { read: !mark.read } }, []),
              });
            }
          }
        }
        if (!alone && !row.$.made.old && pendingCo) {
          steps.push({
            id: "confirm-co-sender",
            name: nameOfWords(words.confirmCoSender),
            after: nameOfWords(words.confirmCoSenderDone),
            icon: "user-check",
            item: seen,
            act: () => act(confirmCoSender, { message: key, confirm: true }, []),
          });
        }
        const mineAck = !alone ? stay.get(acknowledgements, ackOf(key, stay.me)) : undefined;
        if (!alone && concern !== "from-me" && !(mineAck && acknowledgementCounts(idReads, stay.workspace.kind, mineAck))) {
          steps.push({
            id: "got-it",
            name: nameOfWords(words.gotIt),
            after: nameOfWords(words.gotItDone),
            icon: "thumbs-up",
            item: seen,
            act: () => act(acknowledgeMessage, { message: key }, []),
          });
        }
        if (!alone && myWait?.status === "waiting") {
          steps.push({
            id: "mark-replied",
            name: nameOfWords(words.markReplied),
            after: nameOfWords(words.markedReplied),
            icon: "reply",
            item: seen,
            act: () => act(endWaiting, { message: key, person: stay.me, as: "replied" }, []),
          });
        }
        const author = mayWithdrawBy(row, meBy, stay.workspace.kind, idReads);
        if (!alone && pendingPeople.length > 0 && author) {
          steps.push({
            id: "end-waiting",
            name: nameOfWords(words.endWaiting),
            after: nameOfWords(words.endedWaiting),
            icon: "check-check",
            item: seen,
            act: () => act(endWaiting, { message: key }, []),
          });
        }
        if (author) {
          steps.push({
            id: "withdraw",
            name: withdrawMessage.name,
            after: nameOfWords(words.withdrawn),
            icon: "undo-2",
            rare: true,
            item: seen,
            act: () => withdraw(key, row.$.revision),
          });
        }
        const now: ItemNow = {
          fate: "here",
          item: seen,
          values,
          texts,
          path: [],
          state: stateInfo,
          lines,
          steps,
          ...(!alone && author && { tools: [{
            id: askPeople.id, icon: "reply", name: nameOfWords(words.askReply),
            run: () => requestReplies(deps, stay, row, pendingPeople),
          }] }),
          open: row.$.open,
          mayNot: [],
        };
        show(now);
      };
      tell();
      return follow(stay, tell);
    },
    parts: {
      about: { draw: aboutDraw(deps) },
    },
    choices: () => [],
    nameOf(of, value, stay) {
      if (of === "at") {
        const raw = String(value);
        return stay.say({ zh: stampText(raw, "zh"), en: stampText(raw, "en") });
      }
      if (of === "from" || of === "to") {
        const row = findRow(stay, String(value) as MessageKey);
        if (!row) return "";
        const ctx = namingFor(stay, context, identity());
        if (of === "from" && stay.workspace.kind === "team" && row.coSenders?.length) {
          const base = senderWords(row, ctx);
          const idReads = identity();
          const confirmed = invitedSenders(row, idReads).filter((one: CoSender) => {
            const confirm = stay.get(coSenderConfirms, coSenderConfirmOf(row.message, coSenderKey(one)));
            return Boolean(confirm && confirmCounts(idReads, stay.workspace.kind, confirm, one, row.$.made));
          });
          if (confirmed.length) {
            const names = confirmed.map((one: CoSender) => one.to === "agent" ? `${stay.nameOf(one.person)}/${one.agent}` : stay.nameOf(one.person));
            return stay.say({ zh: `${base[0]}、${names.join("、")}`, en: `${base[1]}, ${names.join(", ")}` });
          }
        }
        const pairWords = of === "from" ? senderWords(row, ctx) : recipientsWords(row, ctx);
        return stay.say(nameOfWords(pairWords));
      }
      return stay.nameOf(String(value));
    },
  };
}
