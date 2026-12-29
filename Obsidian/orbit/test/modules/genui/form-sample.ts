import { acts, noteAct } from "../../../src/contracts/component.ts";
import { contract, give, implement, operation, shape, text, type Module } from "../../../src/kernel/index.ts";
import { words } from "../../../src/shared/block/words.ts";

const askAgentOp = operation({
  id: "demo.ask-agent",
  feature: "genui.button",
  does: "reach",
  shown: true,
  agent: "may",
  inNotes: true,
  name: words("Ask agent", "请助手整理"),
  what: words("Sends a request to an outside agent after confirmation.", "经确认后请外部助手整理内容。"),
  input: shape({ topic: text(200) }),
  output: shape({ ok: text(20) }),
  says: ({ topic }, lang) => lang === "zh"
    ? `请助手整理“${topic}”并把结果写回这条记录`
    : `Ask the agent to summarize “${topic}” and write the result back`,
});

const askAgentAct = noteAct({
  operation: askAgentOp,
  inputs: {
    topic: { words: words("Topic", "主题") },
  },
});

const demoButtonContract = contract({
  id: "demo-button-act",
  name: words("Demo button act", "示例按钮操作"),
  what: words("Provides a reach operation for Obsidian button verification.", "为实机按钮验证提供外部确认操作。"),
  operations: { askAgentOp },
  gives: [give(acts, { id: "demo.ask-agent-act", feature: "genui.button", data: askAgentAct })],
});

export const formSampleModules: readonly Module[] = [{
  of: demoButtonContract,
  load: async () => ({
    default: implement(demoButtonContract, () => ({
      operations: {
        askAgentOp: {
          run: async ({ topic }) => {
            const box = globalThis as unknown as { __orbitDemoAgentRuns?: string[] };
            (box.__orbitDemoAgentRuns ??= []).push(topic);
            return { ok: "sent" };
          },
        },
      },
      gives: { "demo.ask-agent-act": undefined as never },
    })),
  }),
}];
