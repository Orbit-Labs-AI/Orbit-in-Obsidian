import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"agent.activity-credit","zh":"在动态和统计里标出 Agent 参与的修改","en":"Identify assisted changes","what":"Say in the activity and in the statistics which changes an agent made, for whom and with which model.","solo":"changed: only my own agents and programs outside Orbit"},
  {"id":"agent.answer-in-note","zh":"把回答写在提问的地方","en":"Get the answer where one asked","what":"The answer stands in the thread, below the passage or in its place, written once under the name of the agent by the device on which it was asked. What can't be written there is kept on this device until the person places it or throws it away."},
  {"id":"agent.approval","zh":"请求或其中一步先经批准","en":"Approval for a request or one of its steps","what":"Nothing that needs a yes happens before the owner has seen exactly what it is. A yes to begin is none to a change, and a changed plan asks anew.","solo":"changed: only steps of my own agents"},
  {"id":"agent.ask-again","zh":"再请一次，或换一个 Agent","en":"Ask again or ask another agent","what":"A new request takes the place of one that expired, failed or missed the point, and names it."},
  {"id":"agent.ask-back","zh":"让 Agent 先问清楚","en":"Let an agent ask back","what":"The run rests until whoever asked has answered a question, and costs nothing meanwhile."},
  {"id":"agent.go-on","zh":"中断的请求继续做","en":"Resume a request that broke off","what":"After a crash, a sleep or on another device the work goes on where its owner says so."},
  {"id":"agent.limits","zh":"限制时间和次数","en":"Limit time and number of requests","what":"How many requests work at once, how long one may take, how often a member may ask and at which hours.","solo":"changed: only number at once and length","level":"advanced"},
  {"id":"agent.notification-attribution","zh":"在消息和评论里标出 Agent 的工作","en":"Recognize agent work in updates","what":"Name the person, the agent and the model behind an edit, a comment or a message.","solo":"changed: no names of others"},
  {"id":"agent.offer","zh":"请求之前先看清楚","en":"See beforehand what a request means","what":"Who will do it, whose model account pays, who can read it and what it may change, before anything is sent.","solo":"changed: only whether it can work here"},
  {"id":"agent.once","zh":"请求只做一次","en":"Do a request only once","what":"Whatever arrives twice, crashes or runs on two devices leaves every change in Orbit and the reply once; what leaves Orbit is never repeated without a yes."},
  {"id":"agent.programs","zh":"让其他 Agent 程序在 Orbit 里工作","en":"Let other agent programs work in Orbit","what":"Claude Code, Codex, Pi and Antigravity on this computer take requests like AlphainO and change the vault only through Orbit's operations."},
  {"id":"agent.progress","zh":"看请求进行到哪一步","en":"Follow a request to its result","what":"Wherever a request is shown, it says the same true state: at work, writing the answer, answered, stopped, or why it ended without one."},
  {"id":"agent.proposals","zh":"把修改作为建议带回来","en":"Bring changes back as proposals","what":"What an agent may not change itself comes back as a change that whoever asked can make with one click."},
  {"id":"agent.request","zh":"请一个 Agent 做事","en":"Ask an agent to do something","what":"One request to one's own built-in agent on this device. It begins only with the click on the terms that were shown, once, and never by itself."},
  {"id":"agent.rules","zh":"决定谁可以请求我的 Agent","en":"Decide who may ask my agents","what":"For each member: may he ask, what may be changed for him, how often.","solo":"hidden"},
  {"id":"agent.stop","zh":"停止或撤回请求","en":"Stop or withdraw a request","what":"Ends a request at work and keeps one that hasn't arrived from ever beginning. Once the answer is being written, it says that it is too late."},
  {"id":"agent.swarm","zh":"让几个 Agent 分头做","en":"Split a request among several agents","what":"A run hands parts to one's own agents, within its limits, and brings their answers together."},
] as const satisfies readonly Feature<"agent">[];
