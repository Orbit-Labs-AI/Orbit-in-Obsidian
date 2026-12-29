import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN,
  agentModule,
  createRequest,
  requests,
  type Driver,
} from "../../../src/contracts/agent.ts";
import {
  alphainoModule,
  chats,
  createQuestion,
  deleteChat,
  draftOf,
  nextOf,
  nexts,
  setNext,
  turns,
  type ChatKey,
} from "../../../src/contracts/alphaino.ts";
import { answering, answers, type Answering } from "../../../src/contracts/answer.ts";
import { deleteDraft, drafts, editorModule, setDraft } from "../../../src/contracts/editor.ts";
import {
  eraseCopies,
  eraseDependents,
  keptVersionPurge,
  type EraseCopyScrubber,
  type EraseDependentData,
  type EraseDependentResolver,
  type EraseRecordTarget,
} from "../../../src/contracts/erase.ts";
import { incidentDays, logsModule, recordIncident, recordRun, runs } from "../../../src/contracts/logs.ts";
import { asked, digestOf, type Ask } from "../../../src/contracts/mention.ts";
import {
  storeInspection,
  storeModule,
  type StoreInspection,
} from "../../../src/contracts/store.ts";
import {
  contract,
  give,
  implement,
  offer,
  type Context,
  type Item,
  type Key,
  type Module,
  type Setup,
} from "../../../src/kernel/index.ts";
import { countLocalCopies, eraseLocalCopies } from "../../../src/modules/store/erase/copies.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { keepVersion, listVersions, purgeVersions } from "../../../src/platform/host/versions.ts";
import { Device, World } from "../../kit/world/world.ts";
import { memoryProfile } from "../../platform/host/profile.ts";

const enc = (text: string) => new TextEncoder().encode(text);

const stubInspection: StoreInspection = {
  async health() { return { aside: [], missing: [], waiting: 0, unwritten: 0, held: [] }; },
  logStats() { return { files: 0, totalBytes: 0, largestBytes: 0, limitBytes: 1_000_000, carrierKind: "none" }; },
  collections() { return []; },
  async legacyFolders() { return []; },
  async readReadme() { return undefined; },
  async writeReadme() {},
};

const testAgentId = BUILT_IN;

const helperContract = contract({
  id: "proj",
  name: { en: "Projection helper", zh: "投影辅助" },
  what: { en: "Reports an explicit projection path for erase tests.", zh: "在测试中报告显式投影路径。" },
  gives: [
    give(eraseCopies, {
      id: "proj.erase-copies",
      feature: "store.erase-copies",
      data: { collections: [], label: { en: "Projection files", zh: "投影文件" } },
    }),
  ],
});

function makeAsk(request: Key<"request">, chat: ChatKey, words: string): Ask {
  const base = {
    request,
    asker: "me",
    to: { to: "agent" as const, person: "me", agent: testAgentId },
    words,
    names: [],
    about: [{ on: { to: "item" as const, item: chat }, seen: null, words: null, why: "here" as const }] as const,
    wish: { model: null, thinking: null },
    answer: "reply" as const,
  };
  const digest = digestOf({ ...base, digest: "" });
  return asked.check({ ...base, digest }, "ask") as Ask;
}

test("eraseLocalCopies resolves chat dependents, scrubs all device collections and kept versions without substring false positives, and survives cold reopen", { tags: ["store.erase-copies"] }, async () => {
  const world = new World();
  const versionsLocal: Local = memoryProfile()("user");
  const baseNow = world.now;

  await keepVersion(versionsLocal, "Orbit/ChatProjection.md", enc("secret projection copy"), "module", baseNow);
  await keepVersion(versionsLocal, "Orbit/KeepMe.md", enc("unrelated kept copy"), "module", baseNow + 1_000);

  let storeCtx!: Context;
  let logsOwn!: Context["own"];
  let answeringSvc!: Answering;
  let targetChatKey!: ChatKey;

  const mockDriver: Driver = {
    async terms() {
      return { model: "test/model", thinking: null, account: "acc", destination: "local", seal: "seal" };
    },
    async run(handoff) {
      const draft = answeringSvc.begin(handoff);
      draft.say("Kept answer for " + handoff.ask.words);
      return "cut";
    },
  };

  const buildModules = (): Module[] => [
    {
      of: storeModule,
      load: async () => {
        const { default: start } = await import("../../../src/modules/store/index.ts");
        return { default: (ctx, caller) => { storeCtx = ctx; return start(ctx, caller); } };
      },
    },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    {
      of: alphainoModule,
      load: async () => {
        const { default: start } = await import("../../../src/modules/alphaino/index.ts");
        return {
          default: async (ctx, caller) => {
            const loaded = await start(ctx, caller);
            return { ...loaded, gives: { ...loaded.gives, "alphaino.driver": mockDriver } };
          },
        };
      },
    },
    { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") },
    {
      of: logsModule,
      load: async () => {
        const { default: start } = await import("../../../src/modules/logs/index.ts");
        return { default: (ctx, caller) => { logsOwn = ctx.own; return start(ctx, caller); } };
      },
    },
    {
      of: helperContract,
      load: async () => ({
        default: implement(helperContract, () => ({
          gives: {
            "proj.erase-copies": {
              count: () => 0,
              async scrub(targets, signal) {
                signal.throwIfAborted();
                const hit = targets.some(t => t.in === chats.id && t.id === targetChatKey);
                return { scrubbed: 0, ...(hit ? { projectionPaths: ["Orbit/ChatProjection.md"] } : {}) };
              },
            },
          },
        })),
      }),
    },
  ];

  class EraseDevice extends Device {
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base,
        services: [
          ...(base.services ?? []),
          offer(storeInspection, stubInspection),
          offer(keptVersionPurge, { purge: ({ paths }) => purgeVersions(versionsLocal, paths) }),
        ],
      };
    }
  }

  const device = new EraseDevice(world, buildModules(), "me");
  const orbit = await device.open();
  await world.finish(Promise.all([
    orbit.part("store").start(),
    orbit.part("editor").start(),
    orbit.part("alphaino").start(),
    orbit.part("agent").start(),
    orbit.part("logs").start(),
    orbit.part("proj").start(),
  ]));

  const me = orbit.me;
  const stopAns = me.items(answering, ([one]) => { if (one?.code) answeringSvc = one.code; });
  stopAns();
  const secretPhrase = "CLASSIFIED-ORBIT-ERASE-TOKEN";

  const created = await world.finish(me.call(createQuestion, {
    words: "Tell me about " + secretPhrase,
    files: [{ name: "priv-attach-secret.bin", title: "Secret.pdf", type: "application/pdf" }],
  }));
  const keepChat = await world.finish(me.call(createQuestion, {
    words: "Ordinary harmless chat",
  }));
  targetChatKey = created.out.chat;
  const targetTurnKey = created.out.turn;

  const targetReqKey = ("request:" + targetTurnKey.slice("turn:".length)) as Key<"request">;
  const keepReqKey = ("request:" + keepChat.out.turn.slice("turn:".length)) as Key<"request">;

  const targetDraftParts = draftOf("me", targetChatKey);
  await world.finish(me.call(setDraft, {
    draft: targetDraftParts.join(":"),
    module: "alphaino",
    parts: [...targetDraftParts],
    preview: secretPhrase,
    text: "Draft with " + secretPhrase,
  }));
  await world.finish(me.call(setDraft, {
    draft: "comment:pick-holder",
    module: "comment",
    parts: ["comment", "thread:other"],
    preview: "mentions target chat",
    text: "See chat",
    picks: [{ id: "p1", trigger: "@", value: targetChatKey, text: "@chat", from: 0, to: 5 }],
  }));
  await world.finish(me.call(setDraft, {
    draft: "comment:unrelated-text",
    module: "comment",
    parts: ["comment", "thread:keep"],
    preview: secretPhrase,
    text: "Unrelated draft that happens to repeat " + secretPhrase,
  }));

  await world.finish(me.call(setNext, {
    chat: targetChatKey,
    about: [{ on: { to: "item", item: targetChatKey }, seen: null, words: secretPhrase, why: "here" }],
    files: [{ name: "priv-attach-secret.bin", title: "Secret.pdf", type: "application/pdf" }],
  }));
  await world.finish(me.call(setNext, {
    chat: keepChat.out.chat,
    about: [{ on: { to: "item", item: keepChat.out.chat }, seen: null, words: "safe", why: "here" }],
    files: [],
  }));

  const targetAsk = makeAsk(targetReqKey, targetChatKey, secretPhrase);
  const targetUntil = new Date(world.now + 3_600_000).toISOString();
  const targetPlan = await world.finish(me.call(createRequest, { ask: targetAsk, until: targetUntil }, { dry: true }));
  await world.finish(me.call(createRequest, { ask: targetAsk, until: targetUntil }, { plan: targetPlan.plan!.seal, press: orbit.press() }));
  await world.run();

  const keepAsk = makeAsk(keepReqKey, keepChat.out.chat, "safe question");
  const keepUntil = new Date(world.now + 3_600_000).toISOString();
  const keepPlan = await world.finish(me.call(createRequest, { ask: keepAsk, until: keepUntil }, { dry: true }));
  await world.finish(me.call(createRequest, { ask: keepAsk, until: keepUntil }, { plan: keepPlan.plan!.seal, press: orbit.press() }));
  await world.run();

  const indirect = makeAsk("request:only-via-request", keepChat.out.chat, secretPhrase);
  const approval = await world.finish(me.call(createRequest, { ask: indirect, until: targetUntil }, { dry: true }));
  await world.finish(me.call(createRequest, { ask: indirect, until: targetUntil }, { plan: approval.plan!.seal, press: orbit.press() }));
  await world.run();
  strictEqual([...me.all(answers)].length, 3);
  const indirectRun = me.get(requests, indirect.request)?.run;
  ok(indirectRun);

  const targetRun = "run:erase-target" as Key<"run">;
  const keepRun = "run:erase-keep" as Key<"run">;
  await world.finish(logsOwn.call(recordRun, {
    run: targetRun,
    request: targetReqKey,
    agent: testAgentId,
    person: "me",
    started: new Date(baseNow).toISOString(),
    outcome: "answered",
    question: secretPhrase,
    read: [{ at: targetChatKey, kind: "chat", title: secretPhrase, private: true }],
    changed: [],
    private: true,
  }));
  await world.finish(logsOwn.call(recordRun, {
    run: keepRun,
    request: keepReqKey,
    agent: testAgentId,
    person: "me",
    started: new Date(baseNow).toISOString(),
    outcome: "answered",
    question: "Safe question",
    read: [{ at: keepChat.out.chat, kind: "chat", title: "Safe", private: true }],
    changed: [],
    private: false,
  }));

  await world.finish(logsOwn.call(recordIncident, {
    at: "2026-12-20T10:00:00.000Z",
    kind: "agent",
    where: "alphaino",
    code: "failed",
    item: targetChatKey,
    message: secretPhrase,
    private: true,
  }));
  await world.finish(logsOwn.call(recordIncident, {
    at: "2026-12-20T10:05:00.000Z",
    kind: "agent",
    where: "alphaino",
    code: "failed",
    item: keepChat.out.chat,
    message: "Unrelated incident same day",
    private: false,
  }));
  await world.finish(logsOwn.call(recordIncident, {
    at: "2026-12-21T10:00:00.000Z",
    kind: "agent",
    where: "alphaino",
    code: "failed",
    item: targetTurnKey,
    message: secretPhrase,
    private: true,
  }));

  await world.finish(me.call(deleteChat, { chat: targetChatKey }, { expect: me.get(chats, targetChatKey)!.$.revision }));

  let dependentItems: readonly Item<EraseDependentData, EraseDependentResolver>[] = [];
  const stopDeps = storeCtx.items(eraseDependents, items => { dependentItems = items; });
  stopDeps();
  const chatDep = dependentItems.find(item => item.data.of === chats.id);
  ok(chatDep);
  const depResolver = chatDep.code ?? await chatDep.load();
  const deps = await depResolver.dependents([targetChatKey]);
  deepStrictEqual(deps, [{ of: turns.id, key: targetTurnKey }]);
  const depAttachments = await depResolver.attachments?.([targetChatKey]);
  deepStrictEqual(depAttachments, ["priv-attach-secret.bin"]);

  const targets: EraseRecordTarget[] = [
    { in: chats.id, id: targetChatKey },
    { in: runs.id, id: indirectRun },
    ...deps.map(d => ({ in: d.of, id: d.key })),
  ];

  const changed = "comment:changed";
  const former = "comment:former";
  const draft = { draft: changed, module: "comment", parts: ["comment", "thread:new"], preview: "edited" };
  await world.finish(me.call(setDraft, {
    ...draft, text: "Old reference", picks: [{ id: "p2", trigger: "@", value: former, text: "@former", from: 0, to: 7 }],
  }));
  let editor: EraseCopyScrubber | undefined;
  storeCtx.items(eraseCopies, items => { editor = items.find(item => item.module === "editor")?.code; })();
  ok(editor);
  await world.finish(Promise.all([
    me.call(setDraft, { ...draft, text: "Unrelated edit", picks: [] }, { expect: me.get(drafts, changed)!.$.revision }),
    editor.scrub([{ in: "comment.comments", id: former }], new AbortController().signal),
  ]));
  strictEqual(me.get(drafts, changed)?.key, changed);
  await world.finish(me.call(deleteDraft, { draft: changed }, { expect: me.get(drafts, changed)!.$.revision }));

  const captured = me.get(requests, keepReqKey)!.run!;
  const targetCapture = me.get(requests, targetReqKey)!.run!;
  deepStrictEqual([...me.all(runs)].map(r => r.run).sort(), [captured, targetCapture, indirectRun, targetRun, keepRun].sort());
  const preCount = await countLocalCopies(storeCtx, targets);
  strictEqual(preCount, 12);

  const aborted = new AbortController();
  aborted.abort(new DOMException("Cancelled", "AbortError"));
  await rejects(eraseLocalCopies(storeCtx, targets, aborted.signal), { name: "AbortError" });
  strictEqual([...me.all(drafts)].length, 3);

  const outcome = await world.finish(eraseLocalCopies(storeCtx, targets, new AbortController().signal));
  strictEqual(me.get(answers, indirect.request)?.request, undefined);
  strictEqual(outcome.scrubbedCopies, preCount);
  strictEqual(outcome.purgedVersions, 1);

  strictEqual([...me.all(drafts)].map(r => r.key).join(","), "comment:unrelated-text");
  strictEqual([...me.all(nexts)].map(r => r.next).join(","), nextOf(keepChat.out.chat));
  strictEqual([...me.all(requests)].map(r => r.request).join(","), keepReqKey);
  strictEqual([...me.all(answers)].map(r => r.request).join(","), keepReqKey);
  deepStrictEqual([...me.all(runs)].map(r => r.run).sort(), [captured, keepRun].sort());
  const remainingDays = [...me.all(incidentDays)];
  strictEqual(remainingDays.length, 1);
  strictEqual(remainingDays[0]!.date, "2026-12-20");
  strictEqual(Object.keys(remainingDays[0]!.entries).length, 1);
  strictEqual(Object.values(remainingDays[0]!.entries)[0]!.item, keepChat.out.chat);

  const keptAfter = await listVersions(versionsLocal, baseNow + 2_000);
  deepStrictEqual(keptAfter.versions.map(v => v.path), ["Orbit/KeepMe.md"]);

  await device.close();

  const reopened = await device.open();
  await world.finish(Promise.all([
    reopened.part("store").start(),
    reopened.part("editor").start(),
    reopened.part("alphaino").start(),
    reopened.part("agent").start(),
    reopened.part("logs").start(),
  ]));
  const cold = reopened.me;
  strictEqual([...cold.all(drafts)].map(r => r.key).join(","), "comment:unrelated-text");
  strictEqual([...cold.all(nexts)].map(r => r.next).join(","), nextOf(keepChat.out.chat));
  strictEqual([...cold.all(requests)].map(r => r.request).join(","), keepReqKey);
  strictEqual([...cold.all(answers)].map(r => r.request).join(","), keepReqKey);
  deepStrictEqual([...cold.all(runs)].map(r => r.run).sort(), [captured, keepRun].sort());
  strictEqual([...cold.all(incidentDays)].length, 1);

  const nonUnrelatedDump = JSON.stringify([
    [...cold.all(nexts)],
    [...cold.all(requests)],
    [...cold.all(answers)],
    [...cold.all(runs)],
    [...cold.all(incidentDays)],
  ]);
  strictEqual(nonUnrelatedDump.includes(secretPhrase), false);

  await device.close();
});
