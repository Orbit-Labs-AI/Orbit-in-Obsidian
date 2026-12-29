import { agentModule, BUILT_IN, drivers } from "../../../src/contracts/agent.ts";
import { commentModule, commentOf, replyTo } from "../../../src/contracts/comment.ts";
import { config } from "../../../src/contracts/config.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { mentionModule } from "../../../src/contracts/mention.ts";
import { listModels } from "../../../src/contracts/model.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";

const sample = contract({ id: "sample", gives: [give(drivers, { id: "sample.driver", feature: "agent.request", data: { agent: BUILT_IN } })] });
const model = contract({ id: "model", operations: { listModels } }), price = { read: 1, written: 1 };
const option = (name: string, levels: readonly string[]) => ({ model: `sample/${name.toLowerCase()}`, name, provider: "sample", providerName: "Sample", levels, seesPictures: false, window: 1, longest: 1, price, dearest: price, chosen: false, blocked: null });
const asked: unknown[] = [];
const page = globalThis as { asked?: unknown[]; terms?: number; changing?: boolean };
Object.assign(page, { asked, terms: 0, changing: false });

export const modules: readonly Module[] = [
  { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") },
  { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
  { of: model, load: async () => ({ default: implement(model, () => ({ operations: { listModels: () => ({ models: [option("Small", ["low", "high"]), option("Large", ["high"])], blocked: null }) } })) }) },
  { of: sample, load: async () => ({ default: implement(sample, context => ({ gives: { "sample.driver": {
    terms: async ({ ask: { wish } }) => ({ model: wish.model ?? "sample/small", thinking: wish.thinking, account: "sample", destination: "nowhere.example", seal: page.changing ? `s${page.terms = (page.terms ?? 0) + 1}` : "s", source: "v1" }),
    async run(handoff) {
      asked.push(handoff.ask);
      const [first] = handoff.ask.about, on = first.on.to === "item" ? first.on.item : null;
      await handoff.publish(signal => context.work.run({ lane: "now", signal }, async caller => {
        const thread = context.get(comments, on as `comment:${string}`)!.thread!, comment = commentOf(handoff.request + "/reply");
        await caller.call(replyTo, { thread, text: "Twelve boats.", comment }, { signal });
        return comment;
      }));
      return null;
    },
  } } })) }) },
];
