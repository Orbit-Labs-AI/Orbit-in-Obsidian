import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commentModule, createComment, deleteThread, draftOf, openNew as commentOpenNew, openThread, threads,
  type CommentKey, type SelectionKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import {
  archiveDecision, conclude, createDecision, decisionModule, decisions, deleteDecision, getDecision, startVote,
  type DecisionKey,
} from "../../../src/contracts/decision.ts";
import {
  blanks, detailModule, dropBlank, keepBlank, openItem, type BlankKey,
} from "../../../src/contracts/detail.ts";
import {
  documentModule, ensureFile, fileRegister, type FileKey, type FileRegister,
} from "../../../src/contracts/document.ts";
import {
  draftPlaces, editorModule, type DraftKey, type DraftPlaceCode, type DraftPlaceData,
} from "../../../src/contracts/editor.ts";
import {
  approveReview, openReview, reviewModule, submitReview, versionOf, type ReviewKey,
} from "../../../src/contracts/review.ts";
import {
  createTask, deleteTask, taskModule, tasks, type TaskKey,
} from "../../../src/contracts/task.ts";
import {
  contract, digest, files, filesChanged, implement, offer,
  type FileChange, type Item, type Key, type Module, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import { fakeKeep } from "../../ui/fakes.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { commentWindow } from "../../../src/modules/comment/window/index.ts";
import { modules as registered } from "../../../src/modules/index.ts";
import { screens } from "../../../src/ui/host.ts";
import { VaultFiles } from "../document/harness.ts";
import { Device, World } from "../../kit/world/world.ts";

const bridgeContract = contract({
  id: "test-draft-places-bridge",
  fixed: true,
  name: { en: "Draft places test bridge", zh: "草稿位置测试桥接" },
  what: { en: "Emits file changes in draft-places tests.", zh: "在草稿位置测试中发出文件变更信号。" },
});

interface OpenCall {
  readonly op: string;
  readonly input: unknown;
}

async function startHarness(options: {
  readonly workspaceKind?: "solo" | "team";
  readonly person?: string;
  readonly seedFiles?: Readonly<Record<string, string>>;
  readonly spyDetailOpen?: boolean;
  readonly spyReviewOpen?: boolean;
  readonly commentWindow?: {
    openNew(input: unknown): { readonly shown: "here" };
    openThread(input: unknown): { readonly shown: "here" };
  };
  readonly commentPrivacy?: (target: Key) => "shared" | "private" | "unknown";
  readonly commentNames?: Readonly<Record<string, string>>;
} = {}) {
  const world = new World(73);
  const calls: OpenCall[] = [];
  let emitChange: ((change: FileChange) => void) | undefined;
  const vault = new VaultFiles(() => world.now, change => emitChange?.(change));
  for (const [path, text] of Object.entries(options.seedFiles ?? {})) vault.seed(path, text, 1000);

  const bridge: Module = {
    of: bridgeContract,
    load: async () => ({
      default: implement(bridgeContract, context => {
        emitChange = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
        return {};
      }),
    }),
  };

  const shownNotes: string[] = [];
  let device!: Device;
  const fakeScreens = {
    stay: (until: AbortSignal) => device.orbit.stay(device.orbit.me, until),
    pressed: () => device.orbit.press(),
    notes: {
      show: async (path: string) => { shownNotes.push(path); },
      text: async (path: string) => vault.service.read(path).catch(() => null),
      picked: () => null,
    },
    host: {
      language: { value: "en", peek: () => "en" },
      report: () => {},
      clock: { after: (ms: number, run: () => void) => world.later(ms, run) },
      life: { ended: false, own: () => () => {} },
    },
    here: { win: { peek: () => ({}) } },
    open: async () => {},
    lines: () => [],
  };

  const keep = fakeKeep();
  const selections = () => selectionsFor(keep, device.orbit.me, () => "shared", (a, b) => a === b);
  const subjects = new Set<string>([documentModule, editorModule, taskModule, detailModule, decisionModule, commentModule, reviewModule].map(module => module.id));
  const customModules: Module[] = registered.filter(mod => mod.of.id === "access" || mod.of.id === "anchor" || subjects.has(mod.of.id)).map(mod => {
    if (mod.of.id === commentModule.id && options.commentWindow) {
      const win = options.commentWindow;
      return {
        of: mod.of,
        load: async () => ({
          default: createCommentModule({
            window: { ...win, toggleMargin: async () => ({ shown: "here" }), openList: () => ({ shown: "here" }), openOnBlock: () => ({ shown: "here" }) },
            chosen: id => selections().get(id),
            privacy: options.commentPrivacy ?? (() => "shared"),
            currentPrivacy: options.commentPrivacy ?? (() => "shared"),
            nameOf: on => options.commentNames?.[on] ?? null,
          }),
        }),
      };
    }
    if (mod.of.id === detailModule.id && options.spyDetailOpen) {
      return {
        of: detailModule,
        load: async () => {
          const real = (await import("../../../src/modules/detail/index.ts")).default;
          return {
            default: async (context, caller) => {
              const handlers = await real(context, caller);
              return {
                ...handlers,
                operations: {
                  ...handlers.operations,
                  openItem: (async (input: unknown) => {
                    calls.push({ op: openItem.id, input });
                    return { shown: "dialog" as const };
                  }) as never,
                },
              };
            },
          };
        },
      };
    }
    if (mod.of.id === reviewModule.id && options.spyReviewOpen) {
      return {
        of: reviewModule,
        load: async () => {
          const real = (await import("../../../src/modules/review/index.ts")).default;
          return {
            default: async (context, caller) => {
              const handlers = await real(context, caller);
              return {
                ...handlers,
                operations: {
                  ...handlers.operations,
                  openReview: (async (input: unknown) => {
                    calls.push({ op: openReview.id, input });
                    return { shown: "here" as const };
                  }) as never,
                },
              };
            },
          };
        },
      };
    }
    return mod;
  });

  const person = options.person ?? "ada";
  const workspaceKind = options.workspaceKind ?? "solo";
  device = new Device(world, [...customModules, bridge], person);
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const setup = baseSetup();
    return {
      ...setup,
      workspace: { kind: workspaceKind, name: "Harbour" },
      services: [
        ...(setup.services ?? []),
        offer(files, vault.service),
        offer(screens, fakeScreens as never),
      ],
    };
  };

  const orbit = await device.open();
  await world.finish(orbit.part(bridgeContract.id).start());
  await world.finish(orbit.part(documentModule.id).start());
  await world.finish(orbit.part(editorModule.id).start());
  await world.finish(orbit.part(taskModule.id).start());
  await world.finish(orbit.part(detailModule.id).start());
  await world.finish(orbit.part(decisionModule.id).start());
  await world.finish(orbit.part(commentModule.id).start());
  if (workspaceKind === "solo") await world.finish(orbit.part(reviewModule.id).start());

  let places: readonly Item<DraftPlaceData, DraftPlaceCode>[] = [];
  orbit.me.items(draftPlaces, all => { places = all; });
  let reg: FileRegister | undefined;
  orbit.me.items(fileRegister, all => { reg = all[0]?.code; });
  await world.run();

  const placeOf = async (module: string): Promise<DraftPlaceCode> => {
    const found = places.find(item => item.data.module === module);
    assert.ok(found, `expected draft place for module "${module}"`);
    return found.code ?? await found.load();
  };
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, opts: Options = {}) =>
    world.finish(orbit.me.call(op, input, { press: orbit.press(), ...opts }));
  const agent = orbit.as({ person, agent: { id: "alphaino" } }, "agent");
  const agentCall = <I, O>(op: Operation<I, O>, input: NoInfer<I>, opts: Options = {}) =>
    world.finish(agent.call(op, input, opts));

  return { world, orbit, me: orbit.me, vault, reg: () => reg, calls, shownNotes, placeOf, call, agentCall, selections };
}

test("detail draft place names fields and unsent new-item titles, opens via detail.open, and hides gone or foreign items", { tags: ["editor.find-drafts"] }, async () => {
  const h = await startHarness({ spyDetailOpen: true });
  const place = await h.placeOf("detail");

  const task = (await h.call(createTask, { title: "Harbour lights" })).out.tasks[0]! as TaskKey;
  const key: DraftKey = ["detail", h.me.me, "Harbour", task, "description"];
  const named = place.name?.(key);
  assert.ok(named && typeof named === "object", "detail place name must be bilingual");
  assert.ok(named.en.includes("Harbour lights") && named.en.toLowerCase().includes("description"), `unexpected en: ${named.en}`);
  assert.ok(named.zh.includes("Harbour lights"), `unexpected zh: ${named.zh}`);

  assert.equal(await h.world.finish(Promise.resolve(place.open(key))), true);
  assert.deepEqual(h.calls.at(-1), { op: openItem.id, input: { item: task, at: "description" } });

  const blankKey: BlankKey = "blank:new-1";
  await h.call(keepBlank, { blank: blankKey, by: "task.create", values: { title: "Paint jetty" }, sent: false });
  const blankDraftKey: DraftKey = ["detail", h.me.me, "Harbour", blankKey, "add:tags"];
  const blankNamed = place.name?.(blankDraftKey);
  assert.ok(blankNamed && typeof blankNamed === "object");
  assert.ok(blankNamed.en.includes("Paint jetty"), `blank en should include unsent title: ${blankNamed.en}`);
  assert.ok(blankNamed.zh.includes("Paint jetty"), `blank zh should include unsent title: ${blankNamed.zh}`);
  assert.equal(await h.world.finish(Promise.resolve(place.open(blankDraftKey))), true);
  assert.deepEqual(h.calls.at(-1), { op: openItem.id, input: { item: blankKey, at: "add:tags" } });

  await h.call(dropBlank, { blank: blankKey }, { expect: h.me.get(blanks, blankKey)!.$.revision });
  const droppedName = place.name?.(blankDraftKey);
  assert.ok(!droppedName || (typeof droppedName === "object" && !droppedName.en.includes("Paint jetty") && !droppedName.zh.includes("Paint jetty")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(blankDraftKey))), false);

  await h.call(deleteTask, { tasks: [task] }, { expect: [h.me.get(tasks, task)!.$.revision] });
  const goneName = place.name?.(key);
  assert.ok(!goneName || (typeof goneName === "object" && !goneName.en.includes("Harbour lights") && !goneName.zh.includes("Harbour lights")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(key))), false);

  const foreignKey: DraftKey = ["detail", "bob", "Harbour", task, "description"];
  assert.equal(await h.world.finish(Promise.resolve(place.open(foreignKey))), false);
});

test("comment draft place handles on, new, reply, edit in both languages and refuses gone or unreadable targets", { tags: ["editor.find-drafts"] }, async () => {
  const opened: OpenCall[] = [];
  let hidden: Set<string> = new Set();
  const h = await startHarness({
    seedFiles: { "Notes/Harbour guide.md": "# Harbour guide\nTide chart.\n" },
    commentWindow: {
      openNew(input) { opened.push({ op: commentOpenNew.id, input }); return { shown: "here" }; },
      openThread(input) { opened.push({ op: openThread.id, input }); return { shown: "here" }; },
    },
    commentPrivacy: target => hidden.has(target) ? "unknown" : "shared",
  });
  const place = await h.placeOf("comment");

  const file = (await h.call(ensureFile, { path: "Notes/Harbour guide.md" })).out.file as FileKey;
  const made = (await h.call(createComment, { on: { item: file }, text: "First note comment" })).out;
  const thread = made.thread as ThreadKey;
  const comment = made.comment as CommentKey;
  const sel = h.selections().set({
    file,
    reads: [{ place: `${file}/p1`, version: "v1", span: { from: 0, to: 10 }, words: "Harbour", end: "", length: 7, before: "", after: "", headings: [], sum: "s1", rest: "" }],
  });

  const replyKey = draftOf(h.me.me, { reply: thread });
  const replyName = place.name?.(replyKey);
  assert.ok(replyName && typeof replyName === "object");
  assert.equal(replyName.en, "Reply in Harbour guide");
  assert.ok(replyName.zh.includes("Harbour guide"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(replyKey))), true);
  assert.deepEqual(opened.at(-1), { op: openThread.id, input: { thread } });

  const onKey = draftOf(h.me.me, { on: file });
  const onName = place.name?.(onKey);
  assert.ok(onName && typeof onName === "object");
  assert.ok(onName.en.includes("Harbour guide") && onName.zh.includes("Harbour guide"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(onKey))), true);
  assert.deepEqual(opened.at(-1), { op: commentOpenNew.id, input: { on: file } });

  const newKey = draftOf(h.me.me, { new: sel });
  const newName = place.name?.(newKey);
  assert.ok(newName && typeof newName === "object");
  assert.ok(newName.en.includes("Harbour guide") && newName.zh.includes("Harbour guide"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(newKey))), true);
  assert.deepEqual(opened.at(-1), { op: commentOpenNew.id, input: { on: file, selection: sel } });

  const editKey = draftOf(h.me.me, { edit: comment });
  const editName = place.name?.(editKey);
  assert.ok(editName && typeof editName === "object");
  assert.ok(editName.en.includes("Harbour guide") && editName.zh.includes("Harbour guide"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(editKey))), true);
  assert.deepEqual(opened.at(-1), { op: openThread.id, input: { thread, comment } });

  hidden.add(file);
  for (const key of [replyKey, onKey, newKey, editKey]) {
    const blocked = place.name?.(key);
    assert.ok(!blocked || (typeof blocked === "object" && !blocked.en.includes("Harbour guide") && !blocked.zh.includes("Harbour guide")));
    assert.equal(await h.world.finish(Promise.resolve(place.open(key))), false);
  }
  hidden.clear();

  await h.call(deleteThread, { thread }, { expect: h.me.get(threads, thread)!.$.revision });
  const goneReply = place.name?.(replyKey);
  assert.ok(!goneReply || (typeof goneReply === "object" && !goneReply.en.includes("Harbour guide") && !goneReply.zh.includes("Harbour guide")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(replyKey))), false);
});

test("decision draft place names and opens reason and own-vote drafts and refuses gone or closed decisions", { tags: ["editor.find-drafts"] }, async () => {
  const h = await startHarness({ spyDetailOpen: true });
  const place = await h.placeOf("decision");

  const decision = (await h.call(createDecision, {
    question: "Which dock?",
    options: [{ words: "North" }, { words: "South" }],
  })).out.decisions[0]! as DecisionKey;
  const prefix = digest(JSON.stringify([h.me.me, "Harbour", decision]));
  const reasonKey: DraftKey = ["decision", prefix];

  const named = place.name?.(reasonKey);
  assert.ok(named && typeof named === "object");
  assert.ok(named.en.includes("Which dock?") && named.zh.includes("Which dock?"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(reasonKey))), true);
  assert.deepEqual(h.calls.at(-1), { op: openItem.id, input: { item: decision, at: "options/reason" } });

  const ownKey: DraftKey = ["decision", prefix, "own"];
  assert.equal(await h.world.finish(Promise.resolve(place.open(ownKey))), false);

  const shown = (await h.call(getDecision, { decision })).out;
  await h.call(conclude, { decision, wording: shown.wording, outcome: [shown.options[0]!.id], reason: "Closer" });
  assert.equal(await h.world.finish(Promise.resolve(place.open(reasonKey))), false);

  const archived = (await h.call(createDecision, { question: "Old pier?", options: [{ words: "East" }] })).out.decisions[0]! as DecisionKey;
  await h.call(archiveDecision, { decisions: [archived] });
  const archKey: DraftKey = ["decision", digest(JSON.stringify([h.me.me, "Harbour", archived]))];
  assert.equal(await h.world.finish(Promise.resolve(place.open(archKey))), false);

  await h.call(deleteDecision, { decisions: [decision] }, { expect: h.me.get(decisions, decision)!.$.revision });
  const goneName = place.name?.(reasonKey);
  assert.ok(!goneName || (typeof goneName === "object" && !goneName.en.includes("Which dock?") && !goneName.zh.includes("Which dock?")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(reasonKey))), false);
});

test("decision draft place opens own-answer draft during a team vote", { tags: ["editor.find-drafts"] }, async () => {
  const h = await startHarness({ workspaceKind: "team", spyDetailOpen: true });
  const place = await h.placeOf("decision");
  const decision = (await h.call(createDecision, {
    question: "Next buoy?",
    options: [{ words: "Red" }, { words: "Green" }],
    own: true,
  })).out.decisions[0]! as DecisionKey;
  const shown = (await h.call(getDecision, { decision })).out;
  await h.call(startVote, { decision, review: shown.revision });
  const prefix = digest(JSON.stringify([h.me.me, "Harbour", decision]));
  const ownKey: DraftKey = ["decision", prefix, "own"];

  const named = place.name?.(ownKey);
  assert.ok(named && typeof named === "object");
  assert.ok(named.en.includes("Next buoy?") && named.zh.includes("Next buoy?"));
  assert.equal(await h.world.finish(Promise.resolve(place.open(ownKey))), true);
  assert.deepEqual(h.calls.at(-1), { op: openItem.id, input: { item: decision, at: "options/own" } });
});

test("review draft place names and opens active review step via review.open and hides gone or private notes", { tags: ["editor.find-drafts"] }, async () => {
  const h = await startHarness({
    seedFiles: {
      "Notes/Plan.md": "# Plan\nFirst draft.\n",
      "Private/Secret.md": "# Secret\nPrivate.\n",
    },
    spyReviewOpen: true,
  });
  const place = await h.placeOf("review");

  const submitted = (await h.agentCall(submitReview, { path: "Notes/Plan.md", note: "Please check" })).out;
  const review = submitted.review as ReviewKey;
  const key: DraftKey = ["review", h.me.me, "Harbour", review, "send-back"];

  const named = place.name?.(key);
  assert.ok(named && typeof named === "object");
  assert.ok(named.en.includes("Plan") && named.zh.includes("Plan"), `unexpected review name: ${JSON.stringify(named)}`);
  assert.equal(await h.world.finish(Promise.resolve(place.open(key))), true);
  assert.deepEqual(h.calls.at(-1), { op: openReview.id, input: { path: "Notes/Plan.md" } });

  const badStepKey: DraftKey = ["review", h.me.me, "Harbour", review, "give-back"];
  assert.equal(await h.world.finish(Promise.resolve(place.open(badStepKey))), false);

  await h.call(approveReview, { path: "Notes/Plan.md", version: versionOf(await h.vault.service.read("Notes/Plan.md")) });
  h.vault.remove("Notes/Plan.md");
  await h.world.run();
  const goneName = place.name?.(key);
  assert.ok(!goneName || (typeof goneName === "object" && !goneName.en.includes("Plan") && !goneName.zh.includes("Plan")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(key))), false);

  const foreignKey: DraftKey = ["review", "bob", "Harbour", review, "send-back"];
  assert.equal(await h.world.finish(Promise.resolve(place.open(foreignKey))), false);

  const privateReview = (await h.call(submitReview, { path: "Private/Secret.md", note: "Private check" })).out.review as ReviewKey;
  const privateReviewKey: DraftKey = ["review", h.me.me, "Harbour", privateReview, "send-back"];
  const privateReviewName = place.name?.(privateReviewKey);
  assert.ok(!privateReviewName || (typeof privateReviewName === "object" && !privateReviewName.en.includes("Secret") && !privateReviewName.zh.includes("Secret")));
  assert.equal(await h.world.finish(Promise.resolve(place.open(privateReviewKey))), false);

  const detailPlace = await h.placeOf("detail");
  const privateDetailKey: DraftKey = ["detail", h.me.me, "Harbour", privateReview, "step:send-back"];
  const privateDetailName = detailPlace.name?.(privateDetailKey);
  assert.ok(!privateDetailName || (typeof privateDetailName === "object" && !privateDetailName.en.includes("Secret") && !privateDetailName.zh.includes("Secret")));
  assert.equal(await h.world.finish(Promise.resolve(detailPlace.open(privateDetailKey))), false);
});

test("commentWindow.openNew forwards selection so passage drafts open directly in draftPage", { tags: ["editor.find-drafts"] }, async () => {
  const shown: unknown[] = [];
  const win = commentWindow({
    capture: async () => null,
    list: async () => {}, choose: async () => {}, offer: () => {}, toggleMargin: () => null,
    about: () => null,
    here: async () => null,
    open: async input => { shown.push(input); },
  });
  await win.openNew({ on: "file:abc" as Key, selection: "selection:s1" as SelectionKey }, { by: { person: "me" } } as never);
  assert.deepEqual(shown, [{ on: "file:abc", selection: "selection:s1" }]);
});
