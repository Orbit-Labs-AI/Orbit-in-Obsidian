import { contract, give, key, one, operation, setting, shape, text } from "../kernel/index.ts";
import { BUILT_IN, drivers, refusals, requests } from "./agent.ts";
import { workers } from "./services.ts";

export const sendQuestion = operation({
  id: "alphaino.send-question",
  feature: "alphaino.program",
  does: "reach",
  agent: "asks",
  uses: [workers],
  name: { zh: "把问题发给模型", en: "Send a question to the model" },
  what: {
    zh: "只由处理请求的运行自己调用：把本人确认过的问题和要读的内容交给所选模型，每次运行只发一次。",
    en: "Called only by the run that works on a request: hands the confirmed question and what is read for it to the chosen model, once for each run.",
  },
  input: shape({ request: key("request"), run: key("run") }),
  says: (_, language) => language === "zh" ? "把问题发给模型" : "Send the question to the model",
  refuses: { over: refusals.over },
});

export const answerLength = setting({
  id: "alphaino.answer-length", feature: "alphaino.instructions", for: "person", level: "main", agent: "may", at: "agents/answers", order: 10,
  type: one({ "as-needed": { zh: "按需要", en: "As needed" }, short: { zh: "简短", en: "Short" }, thorough: { zh: "详细", en: "Thorough" } }), normal: "as-needed",
  name: { zh: "回答的长短", en: "Length of answers" },
  what: { zh: "只是给 AlphainO 的要求，问题里写明的长短优先。", en: "Guidance for AlphainO; what the question itself asks for comes first." },
  words: [
    { zh: "回答 长度 简短 详细 啰嗦", en: "answer length short long verbose" },
    { zh: "AlphainO 回答太长", en: "answers are too long" },
  ],
  says: {
    "as-needed": { zh: "AlphainO 的回答{该长则长，该短则短}。", en: "AlphainO answers {as long as the question needs}." },
    short: { zh: "AlphainO 的回答{尽量简短}。", en: "AlphainO answers {briefly}." },
    thorough: { zh: "AlphainO 的回答{尽量详细}。", en: "AlphainO answers {thoroughly}." },
  },
});
export const instructions = setting({
  id: "alphaino.instructions", feature: "alphaino.instructions", for: "person", level: "main", agent: "may", at: "agents/answers", order: 20,
  type: { ...text(4_000), multiline: true, placeholder: { zh: "例如：用中文回答，先说结论。", en: "For example: answer in English, the conclusion first." } }, normal: "",
  name: { zh: "给 AlphainO 的说明", en: "Instructions for AlphainO" },
  what: { zh: "每次提问前它都会先读这段说明。", en: "It reads them before every question." },
  words: [
    { zh: "提示词 说明 要求 语气 角色 自定义", en: "prompt instructions tone custom" },
    { zh: "每次都要重复同样的要求", en: "have to repeat the same request" },
  ],
  says: {
    none: { zh: "回答我之前，AlphainO {没有要先读的说明}。", en: "AlphainO {has no instructions} to read before it answers me." },
    some: { zh: "回答我之前，AlphainO 先读{我写的说明}。", en: "Before it answers me, AlphainO reads {my instructions}." },
  },
});

export const driverGift = give(drivers, { id: "alphaino.driver", feature: "alphaino.program", data: { agent: BUILT_IN, sends: sendQuestion } });

export const alphainoModule = contract({
  id: "alphaino",
  name: { zh: "AlphainO", en: "AlphainO" },
  what: {
    zh: "Orbit 自带的 Agent：读取提问处的内容，经所选模型写出回答。",
    en: "The agent that lives in Orbit: reads what the question is about and writes the answer through the chosen model.",
  },
  reads: [requests],
  operations: { sendQuestion },
  settings: [answerLength, instructions],
  gives: [driverGift],
});
