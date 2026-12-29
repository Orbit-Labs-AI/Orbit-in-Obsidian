import { Refusal, type Words } from "../kernel/index.ts";

export const states = {
  waiting: { zh: "排队中", en: "Waiting in line" },
  working: { zh: "处理中", en: "Working" },
  publishing: { zh: "正在写入回答", en: "Writing the answer" },
  answered: { zh: "已答复", en: "Answered" },
  failed: { zh: "没有完成", en: "Not finished" },
  stopped: { zh: "已停止", en: "Stopped" },
} as const satisfies Record<string, Words>;
export type State = keyof typeof states;
export const isActive = (state: State): boolean => state === "waiting" || state === "working" || state === "publishing";

export const reasons = {
  unsent: { zh: "等待时 Orbit 已关闭，没有发送", en: "Orbit closed while this question was waiting. Nothing was sent." },
  expired: { zh: "请求在开始处理之前已经过期，没有发出任何内容", en: "The request expired before it started; nothing was sent" },
  interrupted: { zh: "Orbit 或 Agent 在处理途中关闭，没有写入回答。请再问一次。", en: "Orbit or the agent closed while it was working; no answer was written. Ask again." },
  unclear: { zh: "写入回答时中断，请先查看原处再决定是否重新请求", en: "It broke off while the answer was being written; look at the place before you ask again" },
  unavailable: { zh: "Agent 没能完成回答，请再问一次。", en: "The agent couldn’t finish. Ask again." },
  limit: { zh: "Agent 本月的费用已达到你设的上限，请下个月再问。", en: "You’ve reached your monthly spending limit for the agent. Ask again next month." },
  provider: { zh: "模型服务暂时不再接受请求，可以稍后再问", en: "The model provider takes no more questions at the moment; you can ask again later" },
  "rate-limit": { zh: "服务商限制了请求频率，请稍后再问。", en: "The provider is limiting requests. Ask again later." },
  payment: { zh: "服务商要求付费，请查看账号余额。", en: "The provider requires payment. Check your account credit." },
  service: { zh: "模型服务出错，请稍后再问。", en: "The model service returned an error. Ask again later." },
  denied: { zh: "服务商拒绝访问，请检查账号是否有权使用这个模型。", en: "The provider denied access. Check whether your account can use this model." },
  refused: { zh: "服务商拒绝了这个请求，请换个问法。", en: "The provider declined this request. Rephrase your question." },
  "key-refused": { zh: "服务商不接受这个密钥，请更换账号的 API 密钥。", en: "The provider didn’t accept the API key. Replace it in the account settings." },
  account: { zh: "当前没有可用的模型账号，请检查账号设置。", en: "No model account is ready. Check your account settings." },
  gone: { zh: "所选模型不可用，请换一个模型。", en: "This model isn’t available. Choose another model." },
  "no-choice": { zh: "还没选择模型，请先选一个模型。", en: "No model is selected. Choose one for this question." },
  level: { zh: "当前的思考档位不可用，请选一个模型支持的档位。", en: "The thinking level isn’t available. Choose a level this model supports." },
  longest: { zh: "回答长度上限不适合这个模型，请调整「一次回答最长」。", en: "The answer limit doesn’t fit this model. Adjust Longest answer." },
  "too-large": { zh: "请求过大，请缩短问题。", en: "The request is too large. Shorten your question." },
  pictures: { zh: "模型无法处理这些图片，请去掉图片再问。", en: "The model can’t use these images. Ask without them." },
  "net-off": { zh: "网络访问已关闭，问题未发出。请开启网络访问。", en: "Network access is switched off. The question wasn’t sent. Turn on network access." },
  offline: { zh: "设备离线，问题未发出。请重新联网。", en: "This device is offline. The question wasn’t sent. Reconnect to the internet." },
  unreachable: { zh: "连不上模型服务，问题未发出。请检查网络连接。", en: "The model service couldn’t be reached. The question was not sent. Check your connection." },
  "stream-cut": { zh: "回答中断了，请再问一次。", en: "The answer was interrupted. Ask again." },
  busy: { zh: "另一个请求正在处理，这个没有开始", en: "Another request was being worked on, so this one didn’t begin" },
  model: { zh: "没有收到回答，请再问一次。", en: "No answer came back from the model. Ask again." },
  steps: { zh: "达到步数上限", en: "It reached the number of steps one run may take" },
  time: { zh: "超过时间上限", en: "It took longer than one run may take" },
  changed: { zh: "提问之后，条件、问题或所问的原文有变化，或 Agent 已不能读取，没有再发出任何内容", en: "The terms, the question or its passage changed, or the agent may no longer read them; nothing more was sent" },
  rule: { zh: "有规则不允许把这个问题发给模型，此后没有再发出任何内容", en: "A rule doesn’t allow this question to go to a model; nothing was sent after that" },
  cut: { zh: "回答达到了长度上限，请让模型简短回答。", en: "The answer reached its length limit. Ask for a shorter answer." },
  "no-answer": { zh: "Agent 没有给出回答，请换个问法。", en: "The agent gave no answer. Rephrase your question." },
  "not-placed": { zh: "回答没有写入原处", en: "The answer couldn’t be written in its place" },
  "signed-out": { zh: "这个程序还没有登录。请打开它登录，再问一次。", en: "This program isn’t signed in. Open it and sign in, then ask again." },
  program: { zh: "这个程序没能启动，或中途出错退出。请先确认它本身能正常使用，再问一次。", en: "This program didn’t start or stopped with an error. Check that it works on its own, then ask again." },
  tools: { zh: "这个程序没有按要求关闭自己的工具，Orbit 停止了它，没有采用它的回答。", en: "This program kept its own tools switched on, so Orbit stopped it and used none of its answer." },
} as const satisfies Record<string, Words>;
export type Why = keyof typeof reasons;
/** The refusal that carries the reason why a run or a part ended without an answer. */
export const without = (why: Why): Refusal => new Refusal(why, reasons[why]);
