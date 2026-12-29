import { contract, give, key, operation, shape } from "../kernel/index.ts";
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
  gives: [driverGift],
});
