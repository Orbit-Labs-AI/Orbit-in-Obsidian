import { agentModule, BUILT_IN, drivers, requests, requestsView, type Handoff, type RequestsShown, type Why } from "../../../src/contracts/agent.ts";
import { answering, type Answering, type Draft } from "../../../src/contracts/answer.ts";
import { authModule } from "../../../src/contracts/auth.ts";
import { boardModule } from "../../../src/contracts/board.ts";
import { commentModule } from "../../../src/contracts/comment.ts";
import { config } from "../../../src/contracts/config.ts";
import { contextModule } from "../../../src/contracts/context.ts";
import { detailModule, parts, type PartCode } from "../../../src/contracts/detail.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { exportModule } from "../../../src/contracts/export.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { mentionModule } from "../../../src/contracts/mention.ts";
import { modelModule } from "../../../src/contracts/model.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Draw, type Key, type Module } from "../../../src/kernel/index.ts";

export interface StandIn {
  readonly asked: { readonly request: string; readonly ask: Handoff["ask"] }[];
  /** Who pays; a walk changes it to see that nobody asks on terms he hasn't seen. */
  account: string;
  say(whole: string): void;
  finish(): void;
  fail(why: Why): void;
}
const standIn = contract({ id: "standin", gives: [
  give(drivers, { id: "standin.driver", feature: "agent.request", data: { agent: BUILT_IN } }),
  give(parts, { id: "standin.on-task", feature: "agent.progress", data: { on: ["task"], name: { zh: "AlphainO", en: "AlphainO" }, place: "folded", order: 91, as: "own" } }),
] });

/** The program that would answer: the words come from the walk, by `window.standIn`, and the real answer writer puts them in their place. */
const driver = implement(standIn, context => {
  let writer: Promise<Answering> | undefined, now: { draft: Draft; end(why: Promise<Why | null>): void } | undefined;
  context.items(answering, ([item]) => { writer = item?.load(); });
  const page: StandIn = { asked: [], account: "nobody", say: whole => now?.draft.say(whole), finish: () => now?.end(now.draft.finish()), fail: why => now?.end(Promise.resolve(why)) };
  Object.assign(globalThis, { standIn: page });
  let view: Draw | undefined;
  context.items(requestsView, ([item]) => { view = item?.code?.draw; });
  const isOn = (item: Key) => ({ where: ({ on }: { readonly on: readonly Key[] }) => on.includes(item) });
  /** A page that shows requests whose answer belongs into a note, by the same view with which a note shows its own. */
  const onTask: PartCode = {
    rows: (item, stay, show) => stay.live(requests, isOn(item), rows => { show(rows.map(({ request }) => ({ key: request, title: "" }))); }),
    draw(screen, stay) {
      const drawn = new Set<Key>();
      stay.live(requests, isOn((screen.input as { readonly item: Key }).item), rows => {
        for (const { request } of rows) if (!drawn.has(request)) {
          drawn.add(request);
          const el = screen.el.ownerDocument.createElement("div");
          screen.el.append(el);
          void view!({ ...screen, el, input: { on: request, done: true } satisfies RequestsShown }, stay);
        }
      });
    },
  };
  return { gives: { "standin.on-task": onTask, "standin.driver": {
    terms: async ({ ask: { wish } }) => ({ model: wish.model ?? "stand-in", thinking: wish.thinking, account: page.account, destination: "nowhere.example", seal: "s" }),
    async run(handoff: Handoff) {
      const draft = (await writer!).begin(handoff);
      page.asked.push({ request: handoff.request, ask: handoff.ask });
      const { promise, resolve } = Promise.withResolvers<Why | null>();
      now = { draft, end: resolve };
      handoff.signal.addEventListener("abort", () => resolve(null), { once: true });
      return promise;
    },
  } } };
});

export const modules: readonly Module[] = [
  { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") },
  { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
  { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: exportModule, load: () => import("../../../src/modules/export/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
  { of: modelModule, load: () => import("../../../src/modules/model/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: standIn, load: async () => ({ default: driver }) },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
];
