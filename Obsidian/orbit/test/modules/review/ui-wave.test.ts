import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule } from "../../../src/contracts/comment.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule, waiting as waitingPoint } from "../../../src/contracts/inbox.ts";
import {
  openAsk, openWaiting, reviewModule, reviseReview, sendBackReview, submitReview, versionOf,
  type ReviewRow,
} from "../../../src/contracts/review.ts";
import { contract, files, filesChanged, give, implement, offer, type FileChange, type Module } from "../../../src/kernel/index.ts";
import comment from "../../../src/modules/comment/index.ts";
import detail from "../../../src/modules/detail/index.ts";
import document from "../../../src/modules/document/index.ts";
import editor from "../../../src/modules/editor/index.ts";
import inbox from "../../../src/modules/inbox/index.ts";
import {
  buildReviewerOptions, enforceAnsweredReviewers, extractFrontmatterReviewers, formatAskLabel,
} from "../../../src/modules/review/ask-dialog.ts";
import review from "../../../src/modules/review/index.ts";
import {
  createPaneController, filterPaneReviews, formatBadgeCount, readAwaitingPullRequests,
} from "../../../src/modules/review/panes.ts";
import { offeredOf } from "../../../src/modules/review/steps.ts";
import { collectTimelineSteps, timelinePart } from "../../../src/modules/review/timeline-view.ts";
import { shortToldOf } from "../../../src/modules/review/told.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

const bridgeContract = contract({
  id: "test-review-ui-bridge",
  fixed: true,
  name: { en: "Bridge", zh: "桥接" },
});

const stubUi = () => {
  const opened: unknown[] = [];
  const shown: string[] = [];
  const ui = {
    here: { host: { language: { peek: () => "en" }, report: () => {}, clock: { after: () => () => {} }, keep: { read: () => null, write: async () => {} }, life: { ended: false, own: () => {}, effect: () => () => {}, on: () => () => {}, frame: () => () => {} }, front: () => ({ elements: [], presses: "", bars: [] }), above: () => false, keys: () => () => {}, hands: () => {}, back: () => {}, icon: () => null }, win: { peek: () => ({ document: { body: null, visibilityState: "visible" } }) } },
    host: { language: { peek: () => "en" }, report: () => {}, clock: { after: () => () => {} }, keep: { read: () => null, write: async () => {} }, life: { ended: false, own: () => {}, effect: () => () => {}, on: () => () => {}, frame: () => () => {} } },
    open: async (what: { id: string }, input: unknown) => { opened.push([what.id, input]); },
    pressed: () => undefined,
    stay: () => { throw new Error("unused"); },
    notes: { show: async (path: string) => { shown.push(path); }, text: async () => null, picked: () => null },
  };
  return { ui: ui as unknown as Screens, opened, shown };
};

const baseModules: readonly Module[] = [
  { of: documentModule, load: async () => ({ default: document }) },
  { of: editorModule, load: async () => ({ default: editor }) },
  { of: detailModule, load: async () => ({ default: detail }) },
  { of: commentModule, load: async () => ({ default: comment }) },
  { of: reviewModule, load: async () => ({ default: review }) },
];

async function openRig(seed: number, workspace: "team" | "solo", seedFiles: Record<string, string>, extra: readonly Module[] = []) {
  const world = new World(seed);
  const { ui, opened, shown } = stubUi();
  let emitChange: ((change: FileChange) => void) | undefined;
  const vault = new VaultFiles(() => world.now, change => emitChange?.(change));
  for (const [path, text] of Object.entries(seedFiles)) vault.seed(path, text, 1000);
  const bridge: Module = {
    of: bridgeContract,
    load: async () => ({
      default: implement(bridgeContract, context => {
        emitChange = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
        return {};
      }),
    }),
  };
  const mods = [...baseModules, ...extra, bridge];
  const device = new Device(world, mods, "alice");
  const baseSetup = device.setup.bind(device);
  let orbitRef: Awaited<ReturnType<Device["open"]>> | undefined;
  device.setup = () => {
    const s = baseSetup();
    const wiredUi = { ...ui, stay: (signal: AbortSignal) => orbitRef!.stay(orbitRef!.me, signal) } as Screens;
    return { ...s, workspace: { kind: workspace, name: workspace === "team" ? "Team" : "Solo" }, services: [...(s.services ?? []), offer(files, vault.service), offer(screens, wiredUi)] };
  };
  const orbit = await device.open();
  orbitRef = orbit;
  await world.finish(orbit.part(bridgeContract.id).start());
  await world.finish(orbit.part(documentModule.id).start());
  await world.finish(orbit.part(reviewModule.id).start());
  for (const m of extra) await world.finish(orbit.part(m.of.id).start());
  let reg: FileRegister | undefined;
  orbit.me.items(fileRegister, all => { reg = all[0]?.code; });
  await world.run();
  return { world, orbit, vault, opened, shown, reg };
}

test("review.ask parses Reviewer frontmatter, sorts suggestions first, locks answered reviewers and gates solo/team", { tags: ["review.ask"] }, async () => {
  const raw = "---\nReviewer:\n  - Carol\n  - '@Bob'\n---\n# Plan\nBody\n";
  assert.deepEqual(extractFrontmatterReviewers(raw), ["Carol", "Bob"]);

  const opts = buildReviewerOptions(
    [
      { key: "u:dave", name: "Dave", ids: [], also: [], left: false },
      { key: "u:bob", name: "Bob", ids: [], also: [], left: false },
      { key: "u:carol", name: "Carol", ids: [], also: [], left: false },
      { key: "u:eve", name: "Eve", ids: [], also: [], left: true },
      { key: "u:frank", name: "Frank", ids: [], also: [], left: true },
    ],
    ["Carol", "Bob"],
    new Set(["u:frank"]),
    "u:alice",
  );
  assert.deepEqual(opts.slice(0, 2).map(o => o.id), ["u:bob", "u:carol"]);
  assert.equal(opts.some(o => o.id === "u:eve"), false);
  assert.equal(opts.some(o => o.id === "u:frank"), true);

  const locked = enforceAnsweredReviewers(["u:dave"], new Set(["u:bob"]));
  assert.deepEqual(locked.blocked, ["u:bob"]);
  assert.ok(locked.kept.includes("u:bob") && locked.kept.includes("u:dave"));

  const nameOf = (p: string) => ({ zh: p.replace("u:", ""), en: p.replace("u:", "") });
  assert.equal(formatAskLabel(["u:Bob", "u:Carol"], "new", "u:Alice", nameOf)[1], "Ask Bob and Carol");
  assert.equal(formatAskLabel(["u:Bob"], "update", "u:Alice", nameOf)[1], "Save changes");

  const offered = offeredOf(
    { review: "review:r1", state: "waiting", can: ["update", "withdraw"], turn: ["u:bob"], enough: "one", people: [{ person: "u:bob", is: "waiting", at: null, reason: "", version: null }], currentVersion: "v1" },
    { key: "review:r1", title: "Plan", revision: "rev1" as never },
    { me: "u:alice", solo: false, today: "2026-12-29", nameOf, agentOf: nameOf },
    () => true,
  );
  assert.ok(offered.steps.some(step => step.id === "update"));

  const team = await openRig(10, "team", { "Notes/Plan.md": raw });
  const res = await team.world.finish(team.orbit.me.call(openAsk, { path: "Notes/Plan.md" }));
  assert.equal(res.out.shown, "here");
  assert.equal(team.opened.length, 1);

  const solo = await openRig(11, "solo", { "Notes/Plan.md": raw });
  assert.equal(solo.orbit.me.may(openAsk, { path: "Notes/Plan.md" }).yes, false);
});

test("review.explorer-list and review.pull-requests scope by folder, cap badge at 99+, toggle via review.open-list and read awaiting PRs", { tags: ["review.explorer-list", "review.pull-requests"] }, async () => {
  assert.equal(formatBadgeCount(0), "");
  assert.equal(formatBadgeCount(99), "99");
  assert.equal(formatBadgeCount(100), "99+");

  const makeRow = (n: number, path: string, state: ReviewRow["state"], waiting: boolean): ReviewRow => ({
    review: `review:r${n}`,
    file: `file:f${n}`,
    path,
    title: `Note ${n}`,
    fileState: "here",
    state,
    round: 1,
    version: "v1",
    approvedVersion: null,
    reason: "",
    note: "",
    waiting,
    since: `2026-12-${String(10 + (n % 15)).padStart(2, "0")}T10:00:00.000Z`,
    others: [],
    askedBy: { person: "alice", agent: null },
    people: [],
    turn: waiting ? ["bob"] : [],
    enough: "one",
    due: null,
    rule: "legacy-single-verdict",
    seats: [],
    can: [],
    revision: "rev1" as never,
  });

  const many = Array.from({ length: 320 }, (_, i) => makeRow(i, i % 2 === 0 ? `Docs/Note${i}.md` : `Other/Note${i}.md`, i === 5 ? "sent-back" : "waiting", i === 4));
  const filtered = filterPaneReviews(many, ["Docs"], "bob", false);
  assert.equal(filtered.length, 160);
  assert.equal(filtered[0]!.review, "review:r4");

  const controller = createPaneController();
  let toggled = 0;
  const detach = controller.attach(() => { toggled += 1; return true; });
  assert.equal(controller.toggle(), true);
  assert.equal(toggled, 1);
  detach();
  assert.equal(controller.toggle(), false);

  const fakeForge = contract({
    id: "fake-forge",
    name: { zh: "伪仓库", en: "Fake Forge" },
    gives: [give(waitingPoint, { id: "fake-forge.prs", feature: "review.pull-requests", data: {} })],
  });
  const fakeForgeModule: Module = {
    of: fakeForge,
    load: async () => ({
      default: implement(fakeForge, () => ({
        gives: {
          "fake-forge.prs": {
            read: () => ({
              entries: [
                {
                  entry: "forge:pr:orbit/app#42",
                  round: "r1",
                  kind: "review",
                  item: "pr:orbit/app#42",
                  title: "Fix sync edge case",
                  line: "Requested your review",
                  where: "orbit/app#42",
                  since: "2026-12-28T12:00:00.000Z",
                  due: null,
                  from: { person: "alice", agent: null },
                  revision: null,
                  private: false,
                },
              ],
            }),
          },
        },
      })),
    }),
  };

  const rig = await openRig(12, "team", {}, [{ of: inboxModule, load: async () => ({ default: inbox }) }, fakeForgeModule]);
  const ac = new AbortController();
  const stay = rig.orbit.stay(rig.orbit.me, ac.signal);
  const prs = await rig.world.finish(readAwaitingPullRequests(stay));
  assert.equal(prs.length, 1);
  assert.equal(prs[0]!.repository, "orbit/app");
  assert.equal(prs[0]!.number, 42);
  ac.abort();
  assert.equal(rig.orbit.me.may(openWaiting, {}).yes, true);
});

test("review.trajectory provides timeline part and narrow line short form", { tags: ["review.trajectory", "review.line"] }, async () => {
  const firstText = "# Spec\n\nFirst version.";
  const rig = await openRig(13, "solo", { "Notes/Spec.md": firstText });
  const sub = await rig.world.finish(rig.orbit.me.call(submitReview, { path: "Notes/Spec.md", note: "Initial draft" }));
  const press = rig.orbit.press();
  await rig.world.finish(rig.orbit.me.call(sendBackReview, { review: sub.out.review, version: versionOf(firstText), reason: "Clarify timeline" }, { press }));
  rig.vault.seed("Notes/Spec.md", "# Spec\n\nSecond version.", 2000);
  await rig.world.finish(rig.orbit.me.call(reviseReview, { review: sub.out.review, note: "Added timeline" }));

  const short = shortToldOf(
    {
      state: "sent-back",
      people: [{ person: "carol", is: "sent-back", at: null, reason: "Fix table", version: "v1" }],
      turn: ["alice"],
      askedBy: { person: "alice", agent: null },
      due: null,
      approvedVersion: null,
      reason: "Fix table",
    },
    { me: "alice", solo: false, today: "2026-12-29", nameOf: p => ({ zh: p, en: p }), agentOf: p => ({ zh: p, en: p }) },
  );
  assert.equal(short?.words.en, "{who} asks for changes");
  assert.equal(short?.words.zh, "{who}要求修改");
  assert.equal(typeof collectTimelineSteps, "function");
  assert.equal(typeof timelinePart, "function");
});
