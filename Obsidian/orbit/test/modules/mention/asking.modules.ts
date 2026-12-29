import { agentModule, BUILT_IN, drivers } from "../../../src/contracts/agent.ts";
import { commentModule, commentOf, replyTo } from "../../../src/contracts/comment.ts";
import { config } from "../../../src/contracts/config.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { mentionModule } from "../../../src/contracts/mention.ts";
import { listAccounts, listModels } from "../../../src/contracts/model.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";

const sample = contract({ id: "sample", gives: [give(drivers, { id: "sample.driver", feature: "agent.request", data: { agent: BUILT_IN } })] });
const model = contract({ id: "model", operations: { listAccounts, listModels } }), price = { read: 1, written: 1 };
const option = (name: string, levels: readonly string[]) => ({ model: `sample/${name.toLowerCase()}`, name, provider: "sample", providerName: "Sample", levels, seesPictures: false, window: 1, longest: 1, price, dearest: price, chosen: false, blocked: null });
const asked: unknown[] = [];
const page = globalThis as { asked?: unknown[]; terms?: number; changing?: boolean; account?: string; app?: any };
const account = (id: string, label: string) => ({ account: `account:${id}` as const, provider: "sample", label, state: "ready" as const, inUse: id === "home", blocked: null, usedUp: false });
Object.assign(page, { asked, terms: 0, changing: false, account: "account:home" });

export const modules: readonly Module[] = [
  { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") },
  { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
  { of: model, load: async () => ({ default: implement(model, () => ({ operations: { listAccounts: () => ({ accounts: page.account === "account:home" ? [account("home", "Home")] : [account("home", "Home"), account("work", "Work")], blocked: null }), listModels: () => ({ models: [option("Small", ["low", "high"]), option("Large", ["high"])], blocked: null }) } })) }) },
  { of: sample, load: async () => ({ default: implement(sample, context => ({ gives: { "sample.driver": {
    terms: async ({ ask: { wish } }) => ({ model: wish.model ?? "sample/small", thinking: wish.thinking, account: page.account!, destination: "nowhere.example", seal: page.changing ? `s${page.terms = (page.terms ?? 0) + 1}` : "s" }),
    async run(handoff) {
      asked.push({ ...handoff.ask, terms: handoff.terms });
      const [first] = handoff.ask.about, on = first.on.to === "item" ? first.on.item : null;
      await handoff.publish(signal => context.work.run({ lane: "now", signal, from: page.app.plugins.plugins.orbit.running.orbit.as(handoff.by, "agent", signal) }, async caller => {
        const thread = context.get(comments, on as `comment:${string}`)!.thread!, comment = commentOf(handoff.request + "/reply");
        await caller.call(replyTo, { thread, text: "Twelve boats.", comment }, { signal });
        return comment;
      }));
      return null;
    },
  } } })) }) },
];
