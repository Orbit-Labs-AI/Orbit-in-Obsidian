import { collection, contract, flag, give, key, list, maybe, moment, one, operation, orNull, settingsPart, shape, text, writes, type Of } from "../kernel/index.ts";
import { permission, reasons, refusals as agentRefusals, requests } from "./agent.ts";
import { below, comments, threads } from "./comment.ts";
import { parts } from "./detail.ts";
import { thisDevice } from "./identity.ts";
import { asked, deviceAddress as address, remoteTerms } from "./mention.ts";
import { messages } from "./message-records.ts";

const device = text(64), publicKey = text(60), agent = text(40), person = text(80), request = key("request");
const route = shape({
  request, digest: text(80), until: moment(), comment: maybe(key("comment")), message: maybe(key("message")), picked: flag(),
  model: maybe(text(400)), thinking: maybe(text(80)),
  from: shape({ ...address.fields, person }), to: shape({ ...address.fields, person, agent }),
});
export type Route = Of<typeof route>;

export const refusals = {
  ...reasons,
  stopped: { zh: "请求已撤回", en: "The request was withdrawn" },
  "owner-stop": { zh: "Agent 的主人停止了这次请求", en: "The agent’s owner stopped this request" },
  "day-limit": agentRefusals["day-limit"],
  limit: { zh: "已达到每日请求或模型账号用量上限", en: "The daily request limit or model account limit has been reached" },
  trust: { zh: "这台设备不再接受该设备的请求", en: "This device no longer accepts requests from that device" },
  off: { zh: "这个 Agent 不再接受异地请求", en: "This agent no longer answers remote requests" },
  declined: { zh: "对方没有同意这次请求", en: "The owner declined this request" },
  payment: { zh: "对方的 Agent 现在无法完成回答，请稍后再问", en: "The other agent can’t finish this now; ask again later" },
  "key-refused": { zh: "对方的 Agent 现在无法使用所选模型，请稍后再问", en: "The other agent can’t use the chosen model now; ask again later" },
  account: { zh: "对方的 Agent 现在无法使用所选模型，请稍后再问", en: "The other agent can’t use the chosen model now; ask again later" },
  denied: { zh: "对方的 Agent 现在无法使用所选模型，请稍后再问", en: "The other agent can’t use the chosen model now; ask again later" },
  offline: { zh: "对方的设备现在不在线，请稍后再问", en: "The other device is offline now; ask again later" },
  "net-off": { zh: "对方的设备现在无法联网，请稍后再问", en: "The other device can’t reach the network now; ask again later" },
  unreachable: { zh: "对方设备暂时连不上模型服务，请稍后再问", en: "The model service can’t be reached from the other device now; ask again later" },
  "no-choice": { zh: "对方的设备尚未选好模型，这次请求未能回答", en: "No model is chosen on the other device, so this request wasn’t answered" },
  longest: { zh: "对方的回答长度设置不适合这个模型，这次回答未完成", en: "The answer-length setting on the other device doesn’t fit this model, so the answer wasn’t finished" },
  "signed-out": { zh: "对方设备上的程序尚未登录，这次请求未能回答", en: "A program on the other device isn’t signed in, so this request wasn’t answered" },
  program: { zh: "对方设备上的程序没能启动或中途出错退出", en: "The program on the other device didn’t start or stopped with an error" },
};
const why = orNull(one(refusals));
export const states = ["sent", "arrived", "stop-requested", "started", "refused", "answered"] as const;
const state = one(states);
const event = shape({ state, device, at: moment(), why });
export const letter = shape({ route, ...event.fields, by: shape({ person }), key: publicKey });
export type Letter = Of<typeof letter>;
export const longestLine = 10_000;
export const letters = collection({
  id: "delivery.letters", feature: "delivery.send", name: { zh: "签名的请求和回执", en: "Signed requests and receipts" },
  key: { id: text(100) }, fields: { line: text(longestLine), key: publicKey, signature: text(100) }, quiet: ["line", "key", "signature"],
});
export const evidence = collection({
  id: "delivery.evidence", feature: "delivery.proof", place: "device", name: { zh: "这台设备已核对的记录", en: "Records verified here" },
  key: { id: text(100) }, fields: { letter },
});
const issue = one(["waiting", "untrusted", "broken"]);
const aside = shape({ why: issue, request: maybe(request), comment: maybe(key("comment")), message: maybe(key("message")), source: maybe(publicKey) });
export type Aside = Of<typeof aside>;
export const setAside = collection({
  id: "delivery.set-aside", feature: "delivery.check", place: "device", name: { zh: "这台设备未接受的消息", en: "Messages not accepted here" },
  key: { id: text(100) }, fields: { aside: maybe(aside) },
});
export const problems = settingsPart({
  id: "delivery.problems", feature: "delivery.check", at: "agents/runs", icon: "shield-alert",
  name: { zh: "未接受的异地消息", en: "Remote messages not accepted" },
});
export const choices = collection({
  id: "delivery.choices", feature: "delivery.check", place: "device", name: { zh: "异地请求的许可", en: "Permissions for remote requests" },
  key: { id: text(100) }, fields: { allow: maybe(flag()) },
});

export const send = operation({
  id: "delivery.send", feature: "delivery.send", uses: [thisDevice], does: "write", silent: true, agent: "never", shown: true,
  name: { zh: "请另一台设备上的 Agent 回答", en: "Ask an agent on another device" },
  what: { zh: "确认接收设备和付费人后，发送一条共享评论或消息的请求，不附带笔记内容。", en: "Confirms the receiving device and the payer, then sends a request about a shared comment or message without note text." },
  input: shape({ ask: asked, until: moment(), to: address }),
  output: remoteTerms,
  writes: [writes(evidence, { create: true })],
});
export const stop = operation({
  id: "delivery.stop", feature: "delivery.send", does: "write", silent: true, agent: "never",
  name: { zh: "撤回异地请求", en: "Withdraw a remote request" },
  what: { zh: "还没收到开始回执时，向原设备发出撤回请求。", en: "Asks the original device to stop if no start has been reported." },
  input: shape({ request, to: address }), writes: [writes(evidence, { create: true })],
});
export const allow = operation({
  id: "delivery.allow", feature: "delivery.check", does: "write", silent: true, agent: "never",
  name: { zh: "决定是否接受异地请求", en: "Decide who can ask this agent" },
  what: { zh: "允许或拒绝这台可信设备请求 Agent 回答共享评论或消息，或清除设备规则，改为下次再问。指定请求时，只能允许或拒绝这一次。", en: "Allows or declines requests from a trusted device for shared comments or messages. A null decision clears the device rule so the next request asks again. For a single request, choose allow or decline." },
  input: shape({ key: publicKey, agent, allow: orNull(flag()), request: maybe(request) }),
  writes: [writes(choices, { create: true, fields: ["allow"] })],
});
export const status = operation({
  id: "delivery.status", feature: "delivery.reach", does: "read", agent: "may",
  name: { zh: "查看异地请求的进度", en: "Check a remote request" },
  what: { zh: "只显示签名核对过的回执。没有回音时，不能判断是否已开始。", en: "Reports verified receipts. Silence does not say whether work began." },
  input: shape({ request }), output: shape({ state: one(["unheard", "arrived", "stop-requested", "started", "refused", "answered"]), events: list(event, 20), aside: orNull(issue) }),
});
export const remember = operation({
  id: "delivery.remember", feature: "delivery.proof", does: "write", silent: true, agent: "may",
  name: { zh: "记录已核对的消息", en: "Record a verified message" },
  what: { zh: "由 Orbit 记录刚核对或批准的请求或回执。", en: "Records only a request or receipt that Orbit has just verified or authorized." },
  input: shape({ id: text(100) }), writes: [writes(evidence, { create: true }), writes(setAside, { create: true, fields: ["aside"] })],
});
export const publish = operation({
  id: "delivery.publish", feature: "delivery.once", does: "write", agent: "may",
  name: { zh: "保存已签名的消息", en: "Save a signed message" },
  what: { zh: "由发出消息的设备把签名记录写入仓库。", en: "The issuing device writes the signed record to the vault." },
  input: shape({ id: text(100) }), writes: [writes(letters, { create: true })],
  says: (_, language) => language === "zh" ? "保存异地请求或回执" : "Save a remote request or receipt",
});
export const deliveryModule = contract({
  id: "delivery", name: { zh: "异地请求", en: "Remote requests" }, alarms: true,
  what: { zh: "请指定设备上的 Agent 回答一条共享评论或消息，并查看回执。", en: "Ask an agent on one device to answer a shared comment or message and see its receipts." },
  collections: [choices, evidence, letters, setAside], reads: [requests, comments, threads, messages], uses: [thisDevice],
  operations: { allow, publish, remember, send, status, stop },
  gives: [
    give(below, { id: "delivery.below-comment", feature: "delivery.reach", data: {} }),
    give(parts, { id: "delivery.on-message", feature: "delivery.reach", data: { on: ["message"], name: { zh: "异地请求", en: "Remote requests" }, place: "centre", order: 150, as: "own" } }),
    give(permission, { id: "delivery.permission", feature: "delivery.proof", data: {} }),
    problems,
  ],
  skill: {
    zh: "用 delivery.status 查看异地请求已核对的回执：unheard 或只有 arrived 都不能说明对方是否已开始，不要重复发送。发起、撤回异地请求和许可决定只由本人作出。",
    en: "Use delivery.status to read the verified receipts of a remote request: unheard or arrived alone does not show whether work began, so never send a duplicate. Only the person sends, withdraws or allows a remote request.",
  },
});
