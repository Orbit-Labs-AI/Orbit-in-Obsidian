import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"agent.progress","zh":"看请求进行到哪一步","en":"Follow a request to its result","what":"Wherever a request is shown, it says the same true state: at work, writing the answer, answered, stopped, or why it ended without one."},
  {"id":"agent.request","zh":"请一个 Agent 做事","en":"Ask an agent to do something","what":"One request to one's own built-in agent on this device. It begins only with the click on the terms that were shown, once, and never by itself."},
  {"id":"agent.stop","zh":"停止或撤回请求","en":"Stop or withdraw a request","what":"Ends a request at work and keeps one that hasn't arrived from ever beginning. Once the answer is being written, it says that it is too late."},
] as const satisfies readonly Feature<"agent">[];
