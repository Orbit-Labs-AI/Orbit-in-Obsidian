import { concernOf, limits, mayWithdraw, replyWaits, waitOf, type Concern, type Message, type Mine, type Recipient, type ReplyWait } from "../../contracts/message.ts";
import { addressKeys, dedupeRecipients } from "../../contracts/message-records.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { By, Eye, Name } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { messageProof } from "./proof.ts";
import { isCreditedTo } from "../../shared/record-credit.ts";
import { proofNeedsSign } from "../../shared/record-proof.ts";
import { formatMonthTitle, type Words } from "../../ui/index.ts";

export const words = {
  title: ["消息板", "Message board"],
  search: ["查找消息", "Find messages"],
  clearFilter: ["清除筛选", "Clear filter"],
  clearSearch: ["清除搜索", "Clear search"],
  audience: ["范围", "Audience"],
  all: ["全部", "All"],
  toMe: ["写给我的", "To me"],
  toMyAgents: ["写给我的 Agent 的", "To my agents"],
  unreadOnly: ["未读", "Unread"],
  waitingOnly: ["等待回复", "Waiting for a reply"],
  updatesGroup: ["版本更新", "Orbit updates"],
  gotIt: ["知道了", "Got it"],
  gotItDone: ["已告知对方知道了", "Told the sender you got it"],
  gotItBy: ["已知悉：{who}", "Got it: {who}"],
  confirmCoSender: ["确认共同发送", "Confirm as co-sender"],
  confirmCoSenderDone: ["已确认作为共同发送者", "Confirmed as co-sender"],
  coSenderPending: ["你收到了共同发送邀请。确认后，你的名字才会出现在发送者中。", "You’re invited to co-send this message. Your name will appear only after you confirm."],
  askReply: ["请人回复", "Ask for a reply"],
  invite: ["邀请共同发送", "Invite co-senders"],
  askHint: ["选中的成员可以阅读这条消息，你可以查看谁还没回复。", "People you ask can read the message. You can see whose reply is still pending."],
  inviteHint: ["受邀者可以阅读这条消息，亲自确认后才会列为发送者。", "Invitees can read this message. They appear as senders only after they confirm."],
  afterConfirmation: ["设备尚未确认，确认后就能收到。", "No confirmed device yet. It reaches them once you confirm one."],
  noReplyNeeded: ["无需回复", "No reply needed"],
  noInvites: ["不邀请共同发送者", "No co-senders"],
  askedNames: ["请 {who} 回复", "Ask {who} to reply"],
  invitedNames: ["邀请 {who} 共同发送", "Invite {who} to co-send"],
  pickReplies: ["请谁回复", "Who should reply?"],
  nobodyToAsk: ["没有其他成员可以请。", "There is nobody else to ask."],
  waitingOnPeople: ["等待回复：{who}", "Waiting for reply: {who}"],
  askingYouToReply: ["正在等待你的回复", "Waiting for your reply"],
  markReplied: ["标为已回复", "Mark replied"],
  markedReplied: ["已标为已回复", "Marked as replied"],
  endWaiting: ["结束等待", "End waiting"],
  endedWaiting: ["已结束等待回复", "Ended waiting for replies"],
  waitingAgentsLine: ["等待 Agent 处理：{n} 项", "Waiting on agents: {n}"],
  everyoneTeam: ["所有成员（不含 Agent）", "Everyone (members only)"],
  putAwayAllRead: ["收起 {n} 条已读", "Put away {n} read"],
  putAway: ["收起", "Put away"],
  putBack: ["放回消息板", "Put back"],
  markRead: ["标为已读", "Mark as read"],
  markUnread: ["标为未读", "Mark as unread"],
  withdraw: ["撤回", "Withdraw"],
  withdrawn: ["已撤回", "Withdrawn"],
  putAwayDone: ["已收起 {n} 条已读消息", "Put away {n} read messages"],
  putAwayOne: ["已收起", "Put away"],
  putBackOne: ["已放回消息板", "Put back on the board"],
  undo: ["撤销", "Undo"],
  undoPartly: ["有些改动无法撤销。", "Some changes could not be undone."],
  from: ["来自", "From"],
  senderOnly: ["{who}{proof}", "{who}{proof}"],
  senderTo: ["{who}{proof} → {to}", "{who}{proof} → {to}"],
  toOnly: ["给{to}{proof}", "To {to}{proof}"],
  toSelf: ["给我{proof}", "To me{proof}"],
  when: ["时间", "Time"],
  today: ["今天", "Today"],
  yesterday: ["昨天", "Yesterday"],
  week: ["本周更早", "Earlier this week"],
  month: ["本月更早", "Earlier this month"],
  undated: ["更早", "Earlier"],
  sentGroup: ["我写的", "Written by me"],
  awayGroup: ["已收起", "Put away"],
  pastGroup: ["不再在消息板上显示", "No longer on the board"],
  none: ["还没有消息", "No messages yet"],
  noneWithAgents: ["你的 Agent 的报告、你发给 Agent 的消息，以及 Orbit 的提醒会按天显示在这里。只有明确点选并发送的 Agent 才会开始工作。", "Reports from your agents, messages to your agents and reminders from Orbit appear here by day. Only an agent you explicitly pick and send starts working."],
  noneNoAgents: ["这里保存你和你的 Agent 写给对方的话；添加 Agent 后，你可以发消息让它开始工作，它的报告也会出现在这里。", "What you and your agents write to each other appears here; once an agent is added, you can message it to start work and see its reports here."],
  noFit: ["没有符合的消息", "No matching messages"],

  failed: ["没有完成：{why}", "That did not work: {why}"],
  orbit: ["Orbit", "Orbit"],
  everyone: ["所有人", "Everyone"],
  allMyAgents: ["我的所有 Agent", "All my agents"],
  allAgentsOf: ["{who} 的所有 Agent", "All agents of {who}"],
  asWrittenLabel: ["原记录写法：{who}", "as written: {who}"],
  asWrittenUnsure: ["原记录写法（待确认）：{who}", "as written (uncertain): {who}"],
  asWrittenNote: ["旧版记录中的写法", "As an earlier version wrote it"],
  itemDeleted: ["已删除", "Deleted"],
  itemAway: ["还没到这台设备", "Not on this device yet"],
  itemMissing: ["找不到", "Can’t be found"],
  noAbout: ["没有关联笔记或条目。", "No linked notes or items."],
  openOffer: ["Agent 想让你看消息板", "Your agent wants to show you the message board"],
  openAction: ["打开消息板", "Open the message board"],
  stateUnread: ["未读", "Unread"],
  stateRead: ["已读", "Read"],
  stateAway: ["已收起", "Put away"],
  stateWithdrawn: ["已撤回", "Withdrawn"],
  withdrawnLine: ["这条消息已撤回，这里是它最后的内容。", "This message has been withdrawn; this is what it said last."],
  oldUnsureLine: ["这条消息来自旧版记录，收件人按原记录文字显示，未关联到具体身份。", "This message came from an earlier version; recipients are shown as written without resolving to known identities."],
  write: ["写消息", "Write a message"],
  me: ["我", "Me"],
  onDevice: ["在 {device}", "On {device}"],
  toField: ["收件人", "To"],
  toPlaceholder: ["选择收件人", "Choose recipients"],
  toNoAgentsNote: ["还没有配置 Agent；你仍可以写给自己。", "No agents are set up yet; you can still write to yourself."],
  addTitle: ["添加标题", "Add a title"],
  titleField: ["标题", "Title"],
  titlePlaceholder: ["标题（可留空）", "Title (optional)"],
  titleTooLong: ["请将标题缩短到 {max} 个字符以内。", "Shorten the title to {max} characters or fewer."],
  draftRequired: ["草稿尚未保存，请重试。", "The draft hasn’t been saved yet. Try again."],
  draftFailed: ["无法保存消息草稿：{why}", "Couldn’t save the message draft: {why}"],
  bodyField: ["消息内容", "Message"],
  teamBodyHint: ["写消息，支持 Markdown…", "Write a message in Markdown…"],
  bodyHint: ["写给你的 Agent 或自己，支持 Markdown…", "Write to your agents or yourself in Markdown…"],
  send: ["发送", "Send"],
  readsLine: ["读者：{readers}", "Readers: {readers}"],
  readsOnly: ["读者：{readers} · 不启动 Agent", "Readers: {readers} · Starts no agent"],
  noRecipientsSummary: ["还没有选择收件人 · 不启动 Agent", "No recipients chosen yet · Starts no agent"],
  noWake: ["不启动 Agent", "Starts no agent"],
  readsRecipients: ["只有收件人能读到。", "Only the recipients can read it."],
  daysAdvancedHolds: ["在消息板上显示的天数", "Days on the message board"],
  daysField: ["显示天数", "Days on the board"],
  daysNote: ["到期后离开消息板，但不会删除；有权限的读者仍可通过搜索和链接找到。", "Leaving the board does not delete it; authorised readers can still find it by search and links."],
  daysInvalid: ["请输入 1 到 90 之间的整数。", "Enter a whole number from 1 to 90."],
  postedPlain: ["消息已发布。", "Message posted."],
  postedOnlyHere: ["消息已发布，目前仅在本机。", "Message posted — only here."],
  postedOnItsWay: ["消息已发布，正在发送途中。", "Message posted — on its way."],
  postedArrived: ["消息已发布，已到达。", "Message posted — arrived."],
  postedHeld: ["消息已保存，但暂未发出：{why}", "Message saved here, but held: {why}"],
  alreadyPlain: ["这条消息之前已发布。", "This message was already posted."],
  alreadyOnlyHere: ["这条消息之前已发布，目前仅在本机。", "This message was already posted; only here so far."],
  alreadyOnItsWay: ["这条消息之前已发布，正在发送途中。", "This message was already posted and is on its way."],
  alreadyArrived: ["这条消息之前已发布，已到达。", "This message was already posted and has arrived."],
  alreadyHeld: ["这条消息之前已发布，但暂未发出：{why}", "This message was already posted, but is held: {why}"],
} as const satisfies Record<string, Words>;

export const pair = ({ zh, en }: Name): Words => [zh, en];
export const nameOfWords = ([zh, en]: Words): Name => ({ zh, en });

export interface NamingContext {
  readonly me: string;
  readonly workspace: "solo" | "team";
  readonly device?: string | null | undefined;
  readonly identity?: IdentityReads | undefined;
  readonly nameOf?: ((key: string) => string) | undefined;
}

export function mineOf(workspace: "solo" | "team", me: string, identity?: IdentityReads): Mine {
  if (workspace === "solo") return () => true;
  return (person, written) => person === me || identity?.who(person, written) === me;
}

export function myWaits(
  row: Pick<Message, "message" | "$">, person: string, look: Pick<Eye, "get">, identity?: IdentityReads,
): readonly ReplyWait[] {
  return addressKeys(person, identity?.listed?.(row.$.made)).flatMap(id => {
    const wait = look.get(replyWaits, waitOf(row.message, id));
    return wait && (id === person || identity?.listed?.(wait.$.made)?.get(id) === person) ? [wait] : [];
  });
}

export function messageConcern(
  row: Pick<Message, "message" | "to" | "automatic" | "coSenders" | "askReply" | "$">,
  by: By,
  mine: Mine,
  look: Pick<Eye, "get">,
  alone: boolean,
  waitCounts?: (wait: ReplyWait, message: Message) => boolean,
  proofCtx?: { readonly identity?: IdentityReads | undefined; readonly workspace: "solo" | "team" },
): Concern | null {
  const ctx = { workspace: proofCtx?.workspace ?? (alone ? "solo" as const : "team" as const), private: row.$.private, identity: proofCtx?.identity };
  const made = row.$.made;
  const author = made.by;
  const owned = author !== undefined && mine(author.person, made) &&
    isCreditedTo([made], { person: author.person, ...(author.agent?.id ? { agent: author.agent.id } : {}) }, ctx);
  const base = owned ? concernOf(row, by, mine) : recipientConcern(row, by, mine);
  if (base !== null) return base;
  if (!alone && !by.agent) {
    if (myWaits(row, by.person, look, proofCtx?.identity).some(wait => !waitCounts || waitCounts(wait, row as Message))) return "to-me";
  }
  return null;
}

function recipientConcern(
  row: Pick<Message, "to" | "automatic" | "coSenders" | "$"> & { readonly askReply?: readonly string[] | null | undefined },
  by: By,
  mine: Mine,
): Concern | null {
  const { made } = row.$, written = made.by?.agent?.id, reads = by.agent?.id;
  const toAgent = (id?: string) => row.to.some(one => (one.to === "agent" && mine(one.person, made) && (id === undefined || one.agent === id)) || (one.to === "agents-of" && mine(one.person, made)));
  const coAgent = (id?: string) => Boolean(row.coSenders?.some(one => one.to === "agent" && mine(one.person, made) && (id === undefined || one.agent === id)));
  const coPerson = Boolean(row.coSenders?.some(one => one.to === "person" && mine(one.person, made)));
  const asked = Boolean(row.askReply?.some(one => mine(one, made)));
  if (reads !== undefined) return made.old ? null : (toAgent(reads) || coAgent(reads)) ? "to-me" : null;
  if (coPerson || asked || row.to.some(one => one.to === "everyone" || one.to === "person" && mine(one.person, made))) return "to-me";
  return toAgent() || coAgent() ? "to-my-agents" : null;
}

export const mayWithdrawBy = (
  row: Pick<Message, "$">,
  by: By,
  workspace: "solo" | "team",
  identity?: IdentityReads,
): boolean => {
  const mine = mineOf(workspace, by.person, identity);
  const owned: Mine = (person, written) => mine(person, written) &&
    isCreditedTo([written], { person, ...(written.by?.agent?.id ? { agent: written.by.agent.id } : {}) }, { workspace, private: row.$.private, identity });
  return mayWithdraw(row, by, owned);
};

export function clip(raw: string, most: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return chars.length > most ? chars.slice(0, most - 1).join("") + "…" : clean;
}

export function deriveTitle(title: string | undefined, text: string): string {
  if (title && title.trim()) return clip(title, limits.title);
  const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? text.trim();
  const stripped = firstLine.replace(/^#+\s+/, "").trim();
  return clip(stripped || firstLine, limits.title);
}

export function bodyStart(row: Pick<Message, "title" | "said">): string {
  const raw = row.said.text.trim();
  if (!raw || raw === row.title.trim()) return "";
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const first = lines[0]?.replace(/^#+\s+/, "").trim() ?? "";
  const body = first === row.title.trim() ? lines.slice(1).join(" ") : lines.join(" ");
  if (!body || body === row.title.trim()) return "";
  return clip(body, limits.start);
}

function deviceLabel(device: string | null | undefined, identity?: IdentityReads): string | null {
  if (!device || !identity) return null;
  const here = identity.here();
  if (here.device === device && here.name.trim()) return here.name.trim();
  for (const place of identity.places()) {
    if (place.device === device && place.name.trim()) return place.name.trim();
  }
  return null;
}

export function senderWords(row: Pick<Message, "automatic" | "asWritten" | "$">, ctx: NamingContext): Words {
  if (row.automatic) {
    const dev = deviceLabel(row.$.made.device, ctx.identity);
    return dev ? [`Orbit（${dev}）`, `Orbit (${dev})`] : words.orbit;
  }
  const proof = messageProof(row, { workspace: ctx.workspace, private: row.$.private, identity: ctx.identity });
  const base = authorLabel(nameAuthor(proofNeedsSign(proof) ? null : row.$.made, {
    me: ctx.me,
    workspace: ctx.workspace,
    device: ctx.device,
    identity: ctx.identity,
    nameOf: ctx.nameOf,
  }));
  const co = row.asWritten?.with?.map(one => one.trim()).filter(Boolean) ?? [];
  if (!co.length) return base;
  return [`${base[0]}、${co.join("、")}`, `${base[1]}, ${co.join(", ")}`];
}

export function recipientWords(one: Recipient, made: Message["$"]["made"], ctx: NamingContext): Words {
  if (one.to === "everyone") return words.everyone;
  if (one.to === "agents-of") {
    const mine = mineOf(ctx.workspace, ctx.me, ctx.identity);
    if (mine(one.person, made)) return words.allMyAgents;
    const owner = authorLabel(nameAuthor({ person: one.person, old: made.old }, {
      me: ctx.me,
      workspace: ctx.workspace,
      device: ctx.device,
      identity: ctx.identity,
      nameOf: ctx.nameOf,
    }));
    return [words.allAgentsOf[0].replace("{who}", owner[0]), words.allAgentsOf[1].replace("{who}", owner[1])];
  }
  const input = one.to === "agent"
    ? { person: one.person, agent: one.agent, old: made.old }
    : { person: one.person, old: made.old };
  return authorLabel(nameAuthor(input, {
    me: ctx.me,
    workspace: ctx.workspace,
    device: ctx.device,
    identity: ctx.identity,
    nameOf: ctx.nameOf,
  }));
}

export function recipientsWords(row: Pick<Message, "to" | "asWritten" | "$">, ctx: NamingContext): Words {
  const recipients = dedupeRecipients(row.to, false, ctx.identity?.listed?.(row.$.made));
  const parts: Words[] = recipients.map(one => recipientWords(one, row.$.made, ctx));
  const raw = row.asWritten?.to?.map(one => one.trim()).filter(Boolean) ?? [];
  if (raw.length) {
    const joinedZh = raw.join("、");
    const joinedEn = raw.join(", ");
    const tpl = row.asWritten?.sure ? words.asWrittenLabel : words.asWrittenUnsure;
    parts.push([tpl[0].replace("{who}", joinedZh), tpl[1].replace("{who}", joinedEn)]);
  }
  if (!parts.length) return ["—", "—"];
  return [parts.map(p => p[0]).join("、"), parts.map(p => p[1]).join(", ")];
}

export function dayBucket(at: string | undefined, now: number): string {
  const ms = at ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(ms)) return "day:undated";
  const d = new Date(ms), today = new Date(now);
  const start = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset).getTime();
  if (ms >= start(0)) return "day:today";
  if (ms >= start(1)) return "day:yesterday";
  const weekday = (today.getDay() + 6) % 7;
  if (ms >= start(weekday)) return "day:week";
  if (ms >= new Date(today.getFullYear(), today.getMonth(), 1).getTime()) return "day:month";
  return `day:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function dayBucketName(id: string): Words {
  if (id === "day:today") return words.today;
  if (id === "day:yesterday") return words.yesterday;
  if (id === "day:week") return words.week;
  if (id === "day:month") return words.month;
  if (id === "day:undated") return words.undated;
  const match = /^day:(\d{4})-(\d{2})$/.exec(id);
  if (!match) return [id, id];
  const day = `${match[1]}-${match[2]}-01`;
  return [formatMonthTitle(day, "zh"), formatMonthTitle(day, "en")];
}

export function noteTitle(path: string): string {
  const base = path.split("/").at(-1) ?? path;
  return base.endsWith(".md") ? base.slice(0, -3) : base;
}
