import {
  collection, command, contract, day, dialog, either, flag, give, key, list, maybe, moment, one, operation, orNull, shape, signal, text, view, whole, writes,
} from "../kernel/index.ts";
import { requests } from "./agent.ts";
import type { By, Key, Name, Of, Rec, Stamp } from "../kernel/index.ts";
import { sightRule, type Actor } from "./access.ts";
import { itemRules } from "./comment-items.ts";
import { longest, said, sourceOf } from "./comment.ts";
import { kinds } from "./component.ts";
import { decisions } from "./decision.ts";
import { act, detailModule, itemKind, items } from "./detail.ts";
import { documentModule, ensureFile, registeredFiles } from "./document.ts";
import { editorModule } from "./editor.ts";
import { inboxModule, marks, waiting } from "./inbox.ts";
import { oldKinds, oldWriter, reportSources } from "./old-records.ts";
import { tasks } from "./task.ts";

export type MessageKey = Key<"message">;
export const limits = { title: 120, to: 50, coSenders: 9, about: 20, days: 90, usualDays: 30, start: 300, page: 100 } as const;

const person = text<By["person"]>(80), agent = text<NonNullable<By["agent"]>["id"]>(80);
export const recipient = either(shape({ to: one(["person"]), person }), shape({ to: one(["agent"]), person, agent }), shape({ to: one(["agents-of"]), person }), shape({ to: one(["everyone"]) }));
export type Recipient = Of<typeof recipient>;
export const coSender = either(shape({ to: one(["person"]), person }), shape({ to: one(["agent"]), person, agent }));
export type CoSender = Of<typeof coSender>;
export const coSenderKey = (one: CoSender): string => one.to === "person" ? `person:${one.person}` : `agent:${one.person}:${one.agent}`;

const days = whole(1, limits.days, { zh: "在消息板上显示几天；不写则为 30 天", en: "For how many days it stands on the board; 30 without it" });

/** Written once and never changed. Its author and time stand under `$.made`; answers are comments on it. */
export const messages = collection({
  oldRights: {},
  id: "message.messages", feature: "message.write", name: { zh: "消息", en: "Messages" }, key: { message: key("message") }, shownAs: "title",
  fields: {
    to: list(recipient, limits.to),
    /** Never empty: without a title of its own, the first words of the text. */
    title: text(limits.title),
    said,
    about: list(text<Key>(400), limits.about),
    days: maybe(days),
    /** Orbit itself says it, on the device of its author. */
    automatic: flag(),
    /** Named co-senders invited by the poster in a team; each joins only after confirming for themselves. */
    coSenders: maybe(list(coSender, limits.coSenders)),
    /** People whose reply the sender waits for in a team. */
    askReply: maybe(list(person, limits.to)),
    /** What an old file says where nobody can tell today whom or what it means. Words, so nothing can be sent to them. `sure`: the file says whether a person or his agent was meant. `late`: an old Orbit wrote it after this workspace had moved, so its recipient still has to hear of it. */
    asWritten: maybe(shape({
      to: list(text(300), limits.to), sure: flag(), late: flag(), with: list(text(300), 9), about: list(text(1_024), 60),
      until: maybe(moment()), read: maybe(flag()), delivery: maybe(one(["pending", "submitted", "failed", "read"])),
    })),
  },
  replaces: ["team/orbit-notify/record/Collaboration/records/notices/<uuid>.json", "team/orbit-notify/record/Collaboration/records/notice-addresses/<uuid>.json"],
});
export type Message = Rec<typeof messages>;
export const oldMessageWriter = oldWriter(messages, "message.old-messages");

const messageRef = text<MessageKey>(200);
export const coSenderConfirmOf = (message: MessageKey, sender: string): string => `${message}/${sender}`;
export const coSenderConfirms = collection({
  id: "message.co-senders", feature: "message.co-senders", name: { zh: "共同发送者确认", en: "Co-sender confirmations" },
  key: { confirm: text(300) },
  fields: { message: messageRef, sender: maybe(coSender), confirmed: flag(), at: text(40) },
});
export type CoSenderConfirm = Rec<typeof coSenderConfirms>;

export const ackOf = (message: MessageKey, who: string): string => `${message}/${who}`;
export const acknowledgements = collection({
  id: "message.acknowledgements", feature: "message.got-it", name: { zh: "知道了确认", en: "Got it acknowledgements" },
  key: { ack: text(300) },
  fields: { message: messageRef, person, at: text(40) },
});
export type Acknowledgement = Rec<typeof acknowledgements>;

export const waitOf = (message: MessageKey, who: string): string => `${message}/${who}`;
export const replyWaits = collection({
  id: "message.reply-waits", feature: "message.ask-people", name: { zh: "等待回复", en: "Waiting for replies" },
  key: { wait: text(300) },
  fields: { message: messageRef, person, status: one(["waiting", "replied", "ended"]), endedBy: maybe(person), at: text(40) },
});
export type ReplyWait = Rec<typeof replyWaits>;

const draftValues = { to: list(recipient, limits.to), title: text(longest) };
const draftDays = either(days, text(longest));
export const drafts = collection({
  id: "message.drafts", feature: "message.write", name: { zh: "未发出消息的收件人和标题", en: "Recipients and titles of unsent messages" }, key: { draft: text(240) }, place: "device", most: 50,
  fields: { ...draftValues, days: maybe(draftDays) },
});
export const draftOf = (me: string): readonly ["message", string, "new"] => ["message", me, "new"];

/** One sending, one message. Alone a person has another ID on each of his devices, so there the key names the agent only. */
export const messageOf = (sending: string, { person, agent }: By, alone: boolean): MessageKey => sourceOf("message", JSON.stringify([alone ? "" : person, agent?.id ?? "", sending]));

/** Whether an ID that was written there means the one who looks. Alone everybody is he himself; in a team `identity.who` says it. */
export type Mine = (person: string, written: Stamp) => boolean;
export type Concern = "to-me" | "to-my-agents" | "from-me";
/** What a message is to the one who looks. null: it isn't his, and he hears no more than that it is missing. The one rule for reading, answering, marking and showing. */
export function concernOf({ to, automatic, coSenders, askReply, $: { made } }: Pick<Message, "to" | "automatic" | "$"> & Partial<Pick<Message, "coSenders" | "askReply">>, by: By, mine: Mine): Concern | null {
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
const seesMessage = (msg: Message, by: Actor, waitingFor: (person: string) => boolean): boolean => {
  const origin = msg.$.made.old;
  if (origin) {
    if (by.agent) return false;
    if (origin.edition === "personal") return by.solo && msg.$.private;
    return origin.edition === "team" && !by.solo && !msg.$.private && msg.asWritten?.sure === true &&
      msg.to.some(one => one.to === "everyone" || one.to === "person" && one.person === by.person);
  }
  const mine: Mine = by.solo ? () => true : person => person === by.person;
  if (concernOf(msg, by, mine) !== null) return true;
  return !by.agent && !by.solo && waitingFor(by.person);
};

/** Its author takes it back, and a person also what an agent of his wrote. What an old Orbit wrote stays as history. */
export const mayWithdraw = ({ $: { made } }: Pick<Message, "$">, by: By, mine: Mine): boolean =>
  !made.old && made.by !== undefined && mine(made.by.person, made) && (!by.agent || made.by.agent?.id === by.agent.id);

/** The last moment on the board. A date that can't be read ends nothing. */
export const standsUntil = ({ days, asWritten, $: { made } }: Pick<Message, "days" | "$"> & Partial<Pick<Message, "asWritten">>): number => {
  if (made.old && asWritten?.until) return Date.parse(asWritten.until);
  const at = Date.parse(made.at ?? "");
  return Number.isNaN(at) ? Infinity : at + (days ?? limits.usualDays) * 86_400_000;
};
/** Under this entry and round the inbox keeps whether it was read or put away; the board reads and sets the same mark. */
export const markedAs = (message: MessageKey) => ({ entry: `message/${message}`, round: "sent" }) as const;

/** What it is about: what its author named, and what stands by name in the text. */
export const itemsOf = ({ about, said: { names } }: Pick<Message, "about" | "said">): readonly Key[] => [...new Set([...about, ...names.flatMap(({ target }) => {
  const { to, file, item, place } = (target ?? {}) as { readonly to?: string; readonly file?: Key; readonly item?: Key; readonly place?: string };
  return to === "file" && file ? [file] : to === "item" && item ? [item] : to === "place" && place ? [place.split("/", 1)[0] as Key] : [];
})])];

const which = key("message", { zh: "哪条消息", en: "Which message" });
const start = (words: string) => { const all = Array.from(words); return all.length > 80 ? all.slice(0, 79).join("") + "…" : words; };
export const messageRefusals = {
  empty: { zh: "还没有写内容", en: "Nothing is written yet" },
  nobody: { zh: "还没有选择收件人", en: "No recipient is chosen yet" },
  "too-many": { zh: "一条消息最多写给 50 个收件人", en: "A message goes to 50 recipients at most" },
  "not-here": { zh: "这个空间里没有这个收件人", en: "This recipient isn’t in this workspace" },
  "no-item": { zh: "找不到消息提到的笔记或条目", en: "A note or item that the message names can’t be found" },
  private: { zh: "消息提到了私密内容，不能放到消息板上", en: "The message names something private, so it can’t go on the message board" },
  taken: { zh: "这次发送已经有一条内容不同的消息，这次没有写入", en: "This sending already made a message with other content; nothing was written" },
  "not-yours": { zh: "只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读", en: "Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read" },
  "orbit-only": { zh: "只有 Orbit 自己可以这样发布", en: "Only Orbit itself posts this way" },
  stale: { zh: "分页位置已失效，请重新从头列出消息", en: "This page cursor is no longer in the list; start again from the beginning" },
  missing: { zh: "找不到这条消息", en: "This message can’t be found" },
  "team-only": { zh: "这项功能仅在团队空间可用", en: "This is only available in a team workspace" },
  "too-many-senders": { zh: "一条消息最多添加 9 位共同发送者（含发件人共 10 位）", en: "Up to 9 co-senders can join (10 senders in all)" },
  "not-invited": { zh: "你没有被列为这条消息的共同发送者", en: "You are not listed as a co-sender on this message" },
  "not-waiting": { zh: "这条消息没有在等待这位成员回复", en: "This message is not waiting for a reply from this person" },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof messageRefusals>(...codes: K[]) => Object.fromEntries(codes.map(code => [code, messageRefusals[code]])) as Pick<typeof messageRefusals, K>;

const content = {
  title: maybe(text(limits.title, { zh: "标题，可以不写", en: "A title, if it needs one" })),
  text: text(longest, { zh: "消息的内容，Markdown", en: "The words, in Markdown" }),
  about: maybe(list(key(["decision", "file", "task"]), limits.about, { zh: "关于哪些笔记、任务或决策", en: "The notes, tasks and decisions it is about" })),
  notes: maybe(list(text(1_000), limits.about, { zh: "关于哪些笔记，写仓库内的路径", en: "The notes it is about, by their path in the vault" })),
  days: maybe(days),
};
const posted = shape({ message: which, was: one({ posted: { zh: "已发布", en: "Posted" }, already: { zh: "之前已发布", en: "Posted before" } }) });

export const createMessage = operation({
  id: "message.create", feature: "message.write", does: "write", agent: "may",
  name: { zh: "写消息", en: "Write a message" },
  what: { zh: "写给自己的 Agent，或由 Agent 通知、提醒、告诉使用者和其他 Agent。消息进入收件箱供阅读，读后留在消息板，不会让任何 Agent 开始工作。", en: "Write to your agents, or let an agent notify, post a notice, or tell the person and other agents. It stands in the Inbox until read and on the board afterwards; it starts no agent." },
  input: shape({
    to: maybe(list(recipient, 1_000, { zh: "发给谁；Agent 不写时，发给它的使用者", en: "Whom it is for; without it an agent writes to its person" })),
    ...content,
    names: maybe(said.fields.names),
    with: maybe(list(coSender, 100, { zh: "最多 9 位共同发送者（仅团队空间），每人确认后才会显示为发送者", en: "Up to 9 co-senders (team only); each appears as a sender only after confirming for themselves" })),
    askReply: maybe(list(person, limits.to, { zh: "请哪些人回复（仅团队空间）", en: "People whose reply you wait for (team only)" })),
    sending: maybe(text(200, { zh: "这次发送的键；同一个键只会有一条消息，在别的设备上重试也一样", en: "The key of the sending; one key makes one message, also when it is tried again on another device" })),
  }),
  output: posted,
  writes: [writes(messages, { create: true }), writes(replyWaits, { create: true })], with: [ensureFile],
  refuses: refuses("empty", "nobody", "too-many", "too-many-senders", "not-here", "no-item", "private", "taken", "team-only"),
  says: ({ title, text }, language) => language === "zh" ? `写消息：“${start(title || text)}”` : `Write a message: "${start(title || text)}"`,
  replaces: ["team/orbit-notify/operation/notify.notice"],
  example: { input: { title: "Anchors checked", text: "All 214 links in the harbour guide lead somewhere again.", notes: ["Docs/Harbour guide.md"] } },
});

export const createFromOrbit = operation({
  id: "message.create-from-orbit", feature: "message.from-orbit", does: "write", agent: "asks",
  name: { zh: "以 Orbit 的名义发布消息", en: "Post a message from Orbit" },
  what: { zh: "由其他模块调用：一件事不论几台设备发现，只发布一次；显示为 Orbit 和发现它的设备。", en: "Called by other modules: one matter is posted once, however many devices notice it. It is shown as Orbit, with the device that noticed it." },
  input: shape({
    matter: text(120, { zh: "这件事的键，每台设备算出的都相同，例如 lifecycle/2026-12-29/7f3k", en: "The key of the matter, which every device computes alike, such as lifecycle/2026-12-29/7f3k" }),
    to: maybe(list(recipient, limits.to, { zh: "发给谁；不写则发给本人", en: "Whom it is for; without it, the person of this device" })),
    ...content,
  }),
  output: posted,
  writes: [writes(messages, { create: true })], with: [ensureFile],
  refuses: refuses("empty", "private", "no-item", "orbit-only"),
  says: ({ title, text }, language) => language === "zh" ? `Orbit 发布：“${start(title || text)}”` : `Orbit posts: "${start(title || text)}"`,
});

export const withdrawMessage = operation({
  id: "message.withdraw", feature: "message.withdraw", does: "write", agent: "may",
  name: { zh: "撤回", en: "Withdraw" },
  what: { zh: "把消息从所有设备的消息板上撤回；写过的内容留在记录文件和 Git 历史中。", en: "Takes a message off the board on all devices; its words stay in the files of the log and in Git’s history." },
  input: shape({ message: which }),
  writes: [writes(messages, { delete: true })],
  refuses: refuses("not-yours"),
  says: ({ message }, language, nameOf) => language === "zh" ? `撤回“${nameOf(message)}”` : `Withdraw "${nameOf(message)}"`,
  replaces: ["team/orbit-notify/operation/notify.withdraw"],
});

export const confirmCoSender = operation({
  id: "message.confirm-co-sender", feature: "message.co-senders", does: "write", agent: "may", when: { workspace: "team" },
  name: { zh: "确认作为共同发送者", en: "Confirm as co-sender" },
  what: { zh: "被列为共同发送者的人或 Agent 自行确认（或取消确认）共同发送。", en: "A person or agent listed as a co-sender confirms (or declines) joining as sender for themselves." },
  input: shape({ message: which, confirm: maybe(flag({ zh: "是否确认加入；不写则为确认", en: "Whether to confirm; true without it" })) }),
  output: shape({ message: which, sender: text(180), confirmed: flag() }),
  writes: [writes(coSenderConfirms, { create: true, fields: ["confirmed", "at"] })],
  refuses: refuses("missing", "not-invited", "team-only"),
  says: ({ message, confirm }, language, nameOf) => language === "zh" ? `${confirm === false ? "取消共同发送" : "确认共同发送"}“${nameOf(message)}”` : `${confirm === false ? "Decline co-sending" : "Confirm co-sending"} "${nameOf(message)}"`,
});

export const acknowledgeMessage = operation({
  id: "message.got-it", feature: "message.got-it", does: "write", agent: "never", when: { workspace: "team" },
  name: { zh: "知道了", en: "Got it" },
  what: { zh: "一键告知发送者你已知悉这条消息；是否已读仍属于你自己的标记。", en: "Tell the sender with one click that you have taken note; your own read mark stays private." },
  input: shape({ message: which }),
  output: shape({ message: which, was: one({ noted: { zh: "已告知", en: "Noted" }, already: { zh: "之前已告知", en: "Already noted" } }) }),
  writes: [writes(acknowledgements, { create: true })],
  refuses: refuses("missing", "team-only"),
  says: ({ message }, language, nameOf) => language === "zh" ? `已知悉“${nameOf(message)}”` : `Got it on "${nameOf(message)}"`,
});

export const askPeople = operation({
  id: "message.ask-people", feature: "message.ask-people", does: "write", agent: "may", when: { workspace: "team" },
  name: { zh: "请人回复", en: "Ask people to reply" },
  what: { zh: "在一条消息上点名等待回复的成员。", en: "Name the people whose reply you wait for on a message." },
  input: shape({ message: which, people: list(person, limits.to) }),
  output: shape({ message: which, waiting: list(person, limits.to) }),
  writes: [writes(replyWaits, { create: true, fields: ["status", "endedBy", "at"] })],
  refuses: refuses("missing", "not-yours", "nobody", "not-here", "team-only"),
  says: ({ message }, language, nameOf) => language === "zh" ? `在“${nameOf(message)}”中请人回复` : `Ask people to reply on "${nameOf(message)}"`,
});

export const endWaiting = operation({
  id: "message.end-waiting", feature: "message.ask-people", does: "write", agent: "may", when: { workspace: "team" },
  name: { zh: "结束等待回复", en: "End waiting for reply" },
  what: { zh: "发送者结束等待某人或所有人的回复，或被点名的人标为已回复。", en: "The sender ends waiting on one person or everyone, or an asked person marks that they replied." },
  input: shape({
    message: which,
    person: maybe(person),
    as: maybe(one({ replied: { zh: "已回复", en: "Replied" }, ended: { zh: "已结束等待", en: "Ended waiting" } })),
  }),
  output: shape({ message: which, ended: list(person, limits.to) }),
  writes: [writes(replyWaits, { fields: ["status", "endedBy", "at"] })],
  refuses: refuses("missing", "not-yours", "not-waiting", "team-only"),
  says: ({ message }, language, nameOf) => language === "zh" ? `结束“${nameOf(message)}”的等待回复` : `End waiting on "${nameOf(message)}"`,
});

export const messageWithdrawn = signal<{ readonly message: MessageKey }>({
  id: "message.withdrawn", feature: "message.withdraw",
  name: { zh: "消息已撤回", en: "Message withdrawn" },
});

export const setDraft = operation({
  id: "message.set-draft", feature: "message.write", does: "write", silent: true, agent: "never",
  name: { zh: "记住未发出消息的收件人", en: "Remember whom an unsent message is for" },
  what: { zh: "由写消息的弹窗自己调用，只留在这台设备上；不写 values 则清空。", en: "Called by the dialog itself and kept on this device; without values the entry is emptied." },
  input: shape({
    draft: text(240, { zh: "草稿的键", en: "Key of the draft" }),
    values: maybe(shape({ ...draftValues, days: orNull(draftDays) }, { zh: "弹窗里选好的内容", en: "What is chosen in the dialog" })),
  }),
  writes: [writes(drafts, { create: true, fields: ["to", "title", "days"] })],
});

const line = shape({
  message: which, title: text(limits.title), start: text(limits.start, { zh: "内容的开头", en: "How it begins" }), length: whole(0, longest, { zh: "全文多少个字符", en: "Characters of the whole text" }),
  from: orNull(shape({ person, agent: orNull(agent) })), automatic: flag({ zh: "由 Orbit 自己发布", en: "Posted by Orbit itself" }), to: list(recipient, limits.to),
  about: list(text<Key>(400), limits.about), at: orNull(moment()), until: orNull(moment({ zh: "在消息板上显示到什么时候", en: "How long it stands on the board" })),
  read: flag({ zh: "调用者已读", en: "The caller has read it" }),
});
export type Line = Of<typeof line>;

export const listMessages = operation({
  id: "message.list", feature: "message.agent-reads", does: "read", agent: "may",
  name: { zh: "列出消息", en: "List messages" },
  what: { zh: "列出消息，新的在前。Agent 只会得到写给它的和它写的；标为已读用 inbox.update。", en: "Lists messages, the newest first. An agent gets those to it and from it; it marks them as read with inbox.update." },
  input: shape({
    of: maybe(one({ "to-me": { zh: "写给我的", en: "To me" }, "to-my-agents": { zh: "写给我的 Agent 的", en: "To my agents" }, "from-me": { zh: "我写的", en: "From me" } }, { zh: "哪些；不写则为全部", en: "Which ones; all without it" })),
    words: maybe(text(200, { zh: "标题和内容中的文字", en: "Words in title and text" })),
    about: maybe(text<Key>(400, { zh: "关于哪篇笔记或哪个条目", en: "About which note or item" })),
    note: maybe(text(1_000, { zh: "关于哪篇笔记，写路径或编号", en: "About which note, by path or key" })),
    unread: maybe(flag({ zh: "只要未读的", en: "Only those not read yet" })),
    waiting: maybe(flag({ zh: "只看仍在等待回复或处理的", en: "Only those still waiting for an answer" })),
    since: maybe(moment({ zh: "从什么时候起", en: "Written since" })),
    past: maybe(flag({ zh: "也包括已不在消息板上显示的", en: "Also those that no longer stand on the board" })),
    oldest: maybe(flag({ zh: "旧的在前", en: "The oldest first" })),
    after: maybe(key("message", { zh: "从哪一条之后继续", en: "Go on after this one" })),
    most: maybe(whole(1, limits.page, { zh: "最多几条；不写则为 20 条", en: "At most how many; 20 without it" })),
  }),
  output: shape({ messages: list(line, limits.page), all: whole(0, 10_000_000), unread: whole(0, 10_000_000), more: orNull(which) }),
  refuses: refuses("stale"),
  replaces: ["team/orbit-notify/operation/notify.board"],
  example: { input: { of: "to-me", unread: true } },
});

export const getMessage = operation({
  id: "message.get", feature: "message.with-context", does: "read", agent: "may",
  name: { zh: "读取消息", en: "Read a message" },
  what: { zh: "给出一条消息的全文，以及它提到的每篇笔记和每个条目现在的名称。", en: "Gives a message whole, with the present name of every note and item it is about." },
  input: shape({ message: which }),
  output: shape({
    message: line, text: text(longest),
    about: list(shape({
      item: text<Key>(400), title: orNull(text(1_000)), path: orNull(text(1_000)),
      is: one({ here: { zh: "在这里", en: "Here" }, deleted: { zh: "已删除", en: "Deleted" }, "on-its-way": { zh: "还没到这台设备", en: "Not on this device yet" }, unknown: { zh: "找不到", en: "Can’t be found" } }),
    }), 200),
    coSenders: list(shape({ sender: coSender, confirmed: flag() }), limits.coSenders),
    gotIt: list(shape({ person, at: moment() }), limits.to),
    waitingPeople: list(shape({ person, status: one(["waiting", "replied", "ended"]) }), limits.to),
    waitingAgents: list(shape({ request: key("request"), state: text(40) }), 100),
  }),
  refuses: refuses("missing"),
  replaces: ["team/orbit-notify/operation/notify.get"],
});

export const openMessages = operation({
  id: "message.open", feature: "message.board", does: "read", agent: "may",
  name: { zh: "打开消息板", en: "Open the message board" },
  what: { zh: "打开消息板；要看某一条，用 detail.open。", en: "Opens the message board; one message opens with detail.open." },
  input: shape({}), output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: {}, output: { shown: "here" } },
});

const on = itemKind("message");
export const messageFields = {
  title: { zh: "标题", en: "Title" }, said: { zh: "内容", en: "Text" }, from: { zh: "发送者", en: "From" }, to: { zh: "收件人", en: "To" }, about: { zh: "相关内容", en: "What it is about" },
  at: { zh: "发送时间", en: "Sent" }, days: { zh: "显示到", en: "Shown until" }, automatic: { zh: "由 Orbit 发布", en: "Posted by Orbit" }, asWritten: { zh: "旧版记录中的写法", en: "As an earlier version wrote it" },
} as const satisfies Record<string, Name>;
export const messageItem = on.item({
  name: { zh: "消息", en: "Message" }, icon: "message-circle",
  fields: {
    title: on.field(text(limits.title), { name: messageFields.title, in: "title" }),
    from: on.field(text(200), { name: messageFields.from, in: "sentence" }),
    to: on.field(text(20_000), { name: messageFields.to, in: "sentence" }),
    at: on.field(text(100), { name: messageFields.at, in: "sentence" }),
    said: on.field(text(longest), { name: messageFields.said, in: "text", shown: "set" }),
    days: on.field(day(), { name: messageFields.days, in: "advanced" }),
  },
  sentences: [
    { has: ["at"], words: { zh: "{from} 写给 {to}，{at}，{state}。", en: "{from} to {to}, {at}, {state}." } },
    { words: { zh: "{from} 写给 {to}，{state}。", en: "{from} to {to}, {state}." } },
  ],
  parts: {
    said: on.part({ name: messageFields.said, place: "centre", order: 100, as: "text", empty: { zh: "没有补充正文", en: "No additional text" } }),
    about: on.part({ name: messageFields.about, place: "centre", order: 200, as: "own" }),
  },
});
export const withdraw = (message: MessageKey, revision: Message["$"]["revision"]) => act(withdrawMessage, { message }, [revision]);

export const messagesBlockKind = give(kinds, {
  id: "message.block", feature: "message.block", order: 70,
  data: {
    name: "messages", icon: "messages-square", words: { zh: "消息", en: "Messages" },
    when: { zh: "关于一件事的消息，或者还没读的消息。", en: "Your messages about one matter, or those you haven't read." },
    examples: [
      { zh: "messages: 还没读的\nstatus: unread", en: "messages: Unread messages\nstatus: unread" },
      { zh: "messages: 关于这篇笔记\nnote: this note", en: "messages: About this note\nnote: this note" },
    ],
  },
});

export const messageBoard = view({
  id: "message.board", feature: "message.board", name: { zh: "消息板", en: "Message board" }, icon: "messages-square", place: "main", rank: 40,
});
export const newMessage = dialog({
  id: "message.new", feature: "message.write", name: { zh: "写消息", en: "Write a message" }, icon: "pen-line", size: "medium", main: createMessage,
  input: shape({ to: maybe(list(recipient, limits.to)) }),
});

export const messageModule = contract({
  id: "message", name: { zh: "消息板", en: "Message board" }, what: { zh: "你和你的 Agent 写给对方的话。", en: "What you and your agents write to each other." },
  points: [reportSources],
  needs: [detailModule, documentModule, editorModule, inboxModule], collections: [acknowledgements, coSenderConfirms, drafts, messages, replyWaits], reads: [decisions, marks, registeredFiles, requests, tasks],
  signals: [messageWithdrawn],
  operations: {
    askPeople, confirmCoSender, createMessage, createFromOrbit, endWaiting, getMessage, acknowledgeMessage,
    importTeamMessages: oldMessageWriter.team, importSoloMessages: oldMessageWriter.solo,
    listMessages, openMessages, setDraft, withdrawMessage,
  },
  gives: [
    sightRule(acknowledgements, ({ before, other }, by) => {
      const parent = other(messages, before.message)?.before;
      return parent !== undefined && seesMessage(parent, by, person => other(replyWaits, waitOf(parent.message, person)) !== null);
    }, [messages, replyWaits], { solo: true }),
    give(itemRules, { id: "message.answers", feature: "message.board", data: { kind: "message" } }),
    messagesBlockKind,
    messageBoard,
    sightRule(coSenderConfirms, ({ before, other }, by) => {
      const parent = other(messages, before.message)?.before;
      return parent !== undefined && seesMessage(parent, by, person => other(replyWaits, waitOf(parent.message, person)) !== null);
    }, [messages, replyWaits], { solo: true }),
    command(createMessage, { icon: "pen-line" }),
    give(items, { id: "message.item", feature: "message.board", data: messageItem }),
    sightRule(messages, ({ before, other }, by) =>
      seesMessage(before, by, person => other(replyWaits, waitOf(before.message, person)) !== null), [replyWaits], { solo: true }),
    newMessage,
    give(oldKinds, { id: "message.old", feature: oldMessageWriter.team.feature, data: { feature: oldMessageWriter.team.feature } }),
    command(openMessages, { icon: "messages-square" }),
    sightRule(replyWaits, ({ before, other }, by) => {
      const parent = other(messages, before.message)?.before;
      return parent !== undefined && seesMessage(parent, by, person => other(replyWaits, waitOf(parent.message, person)) !== null);
    }, [messages, replyWaits], { solo: true }),
    give(waiting, { id: "message.waiting", feature: "message.in-inbox", data: {} }),
  ],
  labels: messageFields,
  skill: {
    zh: "需要通知、提醒或告诉使用者一件事时，用 message.create 发给他：不写 to 就是写给他；用 notes 和 about 写明该看哪些笔记、任务和决策。它会停在收件箱直到被阅读，读完留在消息板；同样的内容发两次只保留一条。留话给另一个 Agent 时写明 to。消息不会让任何 Agent 开始工作。开始工作前用 message.list { unread: true } 看有没有写给你的，读过用 inbox.update 标记。定期的报告用固定的 sending 键，重试不会多出一条。",
    en: "To notify, post a notice, or tell the person something, call message.create: without to it goes to him; name the notes, tasks and decisions to look at in notes and about. It stands in the Inbox until read and on the board afterwards; sending the same subject and words twice keeps one message. To leave words for another agent, name him in to. A message starts nobody. Before you begin work, look with message.list { unread: true } whether something was written to you, and mark it with inbox.update once you have read it. For a report that comes regularly use a fixed sending, such as weekly-2026-52, so that trying again makes no second one.",
  },
});
