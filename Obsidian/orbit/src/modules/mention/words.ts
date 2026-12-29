import type { Words } from "../../ui/index.ts";

export const words = {
  agent: ["Agent", "Agent"],
  cannot: ["现在无法工作，只写下名字", "can’t work now; only its name is written"],
  noAgent: ["这台设备上还没有可以请求的 Agent", "No agent can be asked on this device yet"],
  noHeadings: ["这篇笔记没有标题", "This note has no headings"],
  unread: ["读不到这篇笔记，按退格返回", "This note can’t be read; Backspace goes back"],
  heading: ["{level} 级标题", "Heading {level}"],
  going: ["发送后会请求谁", "Who is asked when you send"],
  asks: ["请求 {agent}。", "Asks {agent}."],
  asksWith: ["请求 {agent}，模型 {model}，思考 {level}。", "Asks {agent}; model: {model}, thinking: {level}."],
  named: ["{agent} 只是被提到。", "{agent} is only named."],
  idle: ["{agent} 现在无法工作，发送后不会请求它。", "{agent} can’t work now, so it won’t be asked."],
  stuck: ["{agent} 现在无法工作。不请求它，文字才能发出。", "{agent} can’t work now. Leave it out to send the words."],
  pasted: ["{agent} 只是被提到，不会请求它。要请求，用 @ 重新选择。", "{agent} is only named and won’t be asked. To ask it, pick it with @."],
  lost: ["{agent} 不会收到请求：名字在代码或引用里，或和别的字连在一起。重新选择它，或删去这个名字。", "{agent} won’t be asked: its name stands in code or a quotation, or runs into other words. Pick it again or take it out."],
  leaveOut: ["不请求它，只留下名字", "Don’t ask it, keep only the name"],
  ask: ["请求它", "Ask it"],
  askHere: ["提问", "Ask"],
  askAbout: ["就这一段请求 {agent}", "Ask {agent} about this paragraph"],
  asked: ["会请求谁", "Who is asked"],
  hide: ["收起", "Hide"],
  model: ["模型", "Model"],
  level: ["思考档位", "Thinking level"],
  itsOwn: ["按它的设置", "its own setting"],
  question: ["把这些内容发给 {agent}？", "Send this to {agent}?"],
  terms: ["由 {pays} 付费；{stays}；{starts}。它可以：{change}。", "Paid by {pays}; {stays}; {starts}. It may: {change}."],
  device: ["内容只留在它的设备上", "what it reads stays on its device"],
  workspace: ["空间里的人都能看到", "everybody in the workspace can see it"],
  atOnce: ["马上开始", "it starts at once"],
  afterYes: ["等对方同意后开始", "it starts once its person agrees"],
  startsAt: ["{at} 开始", "it starts at {at}"],
  tool: ["会经 {tool} 发往 {to}", "{tool} sends it to {to}"],
  request: ["发送请求", "Send request"],
} as const satisfies Record<string, Words>;

export const refusals = {
  private: {
    zh: "Orbit 还不能确定这篇笔记是否私密，所以没有登记它，也没有请求 Agent",
    en: "Orbit can’t tell yet whether this note is private, so it wasn’t registered and no agent was asked",
  },
} as const;
