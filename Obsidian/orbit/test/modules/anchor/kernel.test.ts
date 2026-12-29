import assert from "node:assert/strict";
import { test } from "node:test";
import {
  anchorModule,
  anchors,
  createAnchor,
  getPassage,
  moveAnchor,
  passages,
  seen,
  setSeen,
  setStep,
  versionHistory,
  type AnchorKey,
  type Anchors,
  type Evidence,
  type FileKey,
  type Shown,
  type VersionsNeed,
} from "../../../src/contracts/anchor.ts";
import { documentModule, ensureFile, registeredFiles, updateRegister } from "../../../src/contracts/document.ts";
import {
  agentEntry,
  collection,
  contract,
  give,
  implement,
  key,
  maybe,
  operation,
  Refusal,
  resolveConflict,
  shape,
  switchModule,
  text,
  undo,
  writes,
  type AgentEntry,
  type Clock,
  type Module,
  type Setup,
} from "../../../src/kernel/index.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { createNoteManager } from "../../../src/modules/anchor/notes.ts";
import { choiceHistoryOf, digest, digestOld, pick, projectNow, shownOf, spotAt, spotSpan, stepOf, versionOf, type EngineStep } from "../../../src/modules/anchor/rules.ts";
import { minimalChange as docMinimalChange } from "../../../src/modules/docmodel/diff.ts";
import { Edits } from "../../../src/shared/markdown/edits.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { follow, Moves, placeOf } from "../../../src/shared/markdown/place.ts";
import { minimalChange } from "../../../src/shared/markdown/tree.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

const anchorMod: Module = { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") };
const docMod: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };

const NOTE_PATH = "Notes/Harbour.md";
const OTHER_PATH = "Notes/Tide.md";
const INITIAL_TEXT = "# Harbour\n\nThe fee is 40 crowns for every boat. The pump team meets on Monday.\n\nSkippers report cargo before the northern gate opens.\n";
const OTHER_TEXT = "# Tide\n\nLow water stands at noon.\n";

const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;

async function startNode(
  world: World,
  person: string,
  options: {
    readonly workspace?: Setup["workspace"];
    readonly extraModules?: readonly Module[];
    readonly notes?: Readonly<Record<string, string>>;
  } = {},
) {
  const clock: Clock = {
    now: () => world.now,
    wait: (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
      if (signal.aborted) { resolve(); return; }
      const stop = world.later(ms, resolve);
      signal.addEventListener("abort", () => { stop(); resolve(); }, { once: true });
    }),
    woke: () => {},
    frame: () => world.pause(1),
    idle: () => world.pause(1),
  };
  const services: TestServicesKit = createTestServices({ clock, person });
  for (const [path, body] of Object.entries(options.notes ?? { [NOTE_PATH]: INITIAL_TEXT, [OTHER_PATH]: OTHER_TEXT })) {
    services.files.seed(path, body);
  }
  const allModules: Module[] = [...services.modules, docMod, anchorMod, ...(options.extraModules ?? [])];
  class NodeDevice extends BaseDevice {
    override setup(): Setup {
      return services.setup({
        ...super.setup(),
        workspace: options.workspace ?? { kind: "solo", name: "" },
      });
    }
  }
  const device = new NodeDevice(world, allModules, person);
  await device.open();
  await world.finish(services.attach(device.orbit));
  for (const mod of [docMod, anchorMod, ...(options.extraModules ?? [])]) {
    await world.finish(device.orbit.part(mod.of.id).start());
  }
  await world.run();

  let api: Anchors | undefined;
  const stopItems = device.orbit.me.items(anchors, items => {
    api = items[0]?.code;
  });
  await world.run();

  const call = <I, O>(op: any, input: I, opts: any = {}) => world.finish(device.orbit.me.call(op, input, opts)) as Promise<{ out: O; act?: string }>;
  const as = (by: any) => <I, O>(op: any, input: I, opts: any = {}) => world.finish(device.orbit.as(by, "agent").call(op, input, opts)) as Promise<{ out: O; act?: string }>;
  const close = async () => {
    stopItems();
    await device.close();
    await world.finish(services.dispose());
  };

  return {
    device,
    orbit: device.orbit,
    services,
    get anchors(): Anchors {
      assert.ok(api, "anchor.anchors point should provide Anchors");
      return api;
    },
    call,
    as,
    get: (id: AnchorKey) => device.orbit.me.get(passages, id),
    seen: (id: AnchorKey) => device.orbit.me.get(seen, id),
    close,
  };
}

async function startPair(notes?: Readonly<Record<string, string>>) {
  const world = new World(17);
  const hub = new Hub(world);
  const ann = await startNode(world, "gh-ann", notes ? { notes } : {});
  const bo = await startNode(world, "gh-bo", notes ? { notes } : {});
  const meet = async () => {
    for (let round = 0; round < 2; round++) {
      for (const node of [ann, bo]) {
        await world.finish(hub.meet(node.device, "git"));
        await world.run();
      }
    }
  };
  const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
  const { out: { file: other } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: OTHER_PATH });
  await meet();
  return {
    world,
    hub,
    ann,
    bo,
    file,
    other,
    meet,
    close: async () => {
      await ann.close();
      await bo.close();
    },
  };
}

for (const after of ["Fees: 40 food, 55 rent", "Fees: 40 food, 40 rent"]) {
  for (const editorFirst of [false, true]) for (const change of ["whole", "small", "several"] as const) {
    test(`another device's edit, repeated by the editor as ${change} before the file event=${editorFirst}, proves nothing: ${after}`, { tags: ["anchor.follow-typing", "anchor.agent-read"] }, async t => {
      const body = "# Fees\n\nFees: 40 rent, paid every May by the skipper.\n", disk = body.replace("Fees: 40 rent", after);
      const { world, ann, bo, file, meet, close } = await startPair({ [NOTE_PATH]: body, [OTHER_PATH]: OTHER_TEXT });
      t.after(close);
      const from = body.indexOf("40"), evidence = await ann.anchors.read(file, ann.anchors.versionOf(body), { from, to: from + 2 });
      const { out: { anchor } } = await ann.call<typeof evidence, { anchor: AnchorKey }>(createAnchor, evidence);
      await meet();
      let last: Shown | undefined;
      const stop = ann.anchors.watch(file, all => { last = all.get(anchor); });
      await world.run();
      ann.anchors.see(file, body);
      await world.run();
      ann.services.files.put(NOTE_PATH, disk);
      if (!editorFirst) await world.run(world.now + 200);
      const middle = body.replace("40 rent", "40 food, rent");
      const steps = change === "whole" ? [Edits.of([{ from: 0, to: body.length, insert: disk }])]
        : change === "small" ? [Edits.of([minimalChange(body, disk)])]
        : [Edits.of([minimalChange(body, middle)]), Edits.of([minimalChange(middle, disk)])];
      ann.anchors.see(file, body);
      ann.anchors.see(file, disk, steps);
      await world.run();
      const report = async (node: typeof ann) => (await world.finish(node.orbit.me.call(getPassage, { anchors: [anchor] }))).out.passages[0]!.now;
      const here = await report(ann);
      assert.ok(!("target" in here && here.target), "a writer must not receive the price of food as the rent");
      assert.equal(ann.get(anchor)?.step, null);
      assert.ok(last?.standing.is !== "here" || !last.standing.proven);
      if (after.endsWith("40 rent")) {
        assert.equal(last?.standing.is, "unsure");
        if (last?.standing.is === "unsure") assert.deepEqual(last.standing.among.map(one => one.words?.from), [disk.indexOf("40 food"), disk.indexOf("40 rent")]);
      }
      bo.services.files.put(NOTE_PATH, disk);
      await world.run();
      await meet();
      const there = await report(bo);
      assert.ok(!("target" in there && there.target));
      stop();
    });
  }
}

test("anchor.create works inside with:[createAnchor] of comment/task operations and syncs unchanged across devices", { tags: ["anchor.find"] }, async () => {
  const notesCol = collection({
    id: "synthetic.items",
    feature: "anchor.find",
    key: { key: key("item") },
    fields: { file: text(80), anchor: maybe(key("anchor")), body: text(400) },
  });
  const makeFromSpan = operation({
    id: "synthetic.create-from-passage",
    feature: "anchor.find",
    does: "write",
    agent: "may",
    name: { zh: "由原文创建", en: "Create from passage" },
    what: { zh: "在 with 中调用 anchor.create。", en: "Calls anchor.create via with." },
    input: shape({ at: text(400), since: text(80), from: maybe(text(40)), body: text(400) }),
    output: shape({ item: key("item"), anchor: key("anchor") }),
    writes: [writes(notesCol, { create: true })],
    with: [createAnchor],
    says: () => "create from passage",
  });
  let hostAnchors: Anchors | undefined;
  const syntheticContract = contract({
    id: "synthetic",
    name: { zh: "测试", en: "Synthetic" },
    what: { zh: "测试 with 调用。", en: "Tests with calls." },
    collections: [notesCol],
    operations: { makeFromSpan },
  });
  const syntheticMod: Module = {
    of: syntheticContract,
    load: async () => ({
      default: implement(syntheticContract, ctx => {
        ctx.items(anchors, items => {
          hostAnchors = items[0]?.code;
        });
        return {
          operations: {
            makeFromSpan: {
              async look({ at, since, from }) {
                assert.ok(hostAnchors);
                const parsedSpan = from ? JSON.parse(from) as { from: number; to: number } : undefined;
                return await hostAnchors.read(at, since, parsedSpan);
              },
              do(tx, { body }, read) {
                if (!body.trim()) throw new Refusal("empty", "empty");
                const { anchor } = tx.do(createAnchor, read);
                const item = tx.create(notesCol, { file: read.file, anchor, body });
                return { item, anchor };
              },
            },
          },
        };
      }),
    }),
  };

  const world = new World(3);
  const ann = await startNode(world, "gh-ann", { extraModules: [syntheticMod] });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const span = { from, to: from + "40 crowns".length };

    await assert.rejects(
      ann.call(makeFromSpan, { at: file, since, from: JSON.stringify(span), body: "   " }),
      refused("empty"),
    );
    assert.equal([...ann.orbit.me.all(passages)].length, 0);

    const { out } = await ann.call<any, { item: string; anchor: AnchorKey }>(makeFromSpan, {
      at: file,
      since,
      from: JSON.stringify(span),
      body: "Check the crowns figure",
    }, { key: "req-with-1" });
    const retry = await ann.call<any, { item: string; anchor: AnchorKey }>(makeFromSpan, {
      at: file,
      since,
      from: JSON.stringify(span),
      body: "Check the crowns figure",
    }, { key: "req-with-1" });
    assert.equal(out.anchor, retry.out.anchor);

    const row = ann.get(out.anchor);
    assert.ok(row);
    assert.equal(row.file, file);
    assert.equal(row.read?.words, "40 crowns");
    assert.deepEqual(row.read?.span, span);
    const explicitKey = "anchor:explicit001" as AnchorKey;
    const read1 = await ann.anchors.read(file, since, span);
    const createdExplicit = await ann.call<any, { anchor: AnchorKey }>(createAnchor, { ...read1, anchor: explicitKey });
    assert.equal(createdExplicit.out.anchor, explicitKey);
    const repeatedExplicit = await ann.call<any, { anchor: AnchorKey }>(createAnchor, { ...read1, anchor: explicitKey });
    assert.equal(repeatedExplicit.out.anchor, explicitKey);
    const otherFrom = INITIAL_TEXT.indexOf("pump team");
    const read2 = await ann.anchors.read(file, since, { from: otherFrom, to: otherFrom + "pump team".length });
    await assert.rejects(ann.call(createAnchor, { ...read2, anchor: explicitKey }), refused("taken"));
  } finally {
    await ann.close();
  }
});

test("an unsent passage follows an insertion above but reports truncation and a changed tail", { tags: ["anchor.find"] }, async () => {
  const world = new World(9), words = "A long passage ".repeat(24) + "last word";
  const body = "# Harbour\n\n" + words + "\n";
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: body } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const { anchors } = ann, start = body.indexOf(words);
    const { read } = await anchors.read(file, anchors.see(file, body).version, { from: start, to: start + words.length });
    const locate = (text: string) => anchors.locate(file, anchors.see(file, text).version, read);
    const above = "New paragraph.\n\n" + body;
    const shifted = await locate(above);
    assert.equal(shifted?.changed, false);
    assert.equal(shifted?.span?.from, above.indexOf(words));
    assert.equal((await locate(body.replace("last word", "new ending")))?.changed, true);
    assert.equal((await locate("# Harbour\n"))?.changed, true);
  } finally { await ann.close(); }
});

test("anchors.read handles exact {from,to} on repeated words, live unsaved text via see(), and refuses stale/unproven", { tags: ["anchor.agent-read"] }, async () => {
  const world = new World(5);
  const twinsText = "# Harbour\n\nRent is 40, food is 40.\n";
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: twinsText } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const tree = parse(twinsText);
    const since = ann.anchors.versionOf(twinsText);
    const second = { from: twinsText.lastIndexOf("40"), to: twinsText.lastIndexOf("40") + 2 };
    const place = placeOf(tree, file, spotAt(tree, second)!);

    await assert.rejects(ann.anchors.read(place, since), refused("unproven"));
    await assert.rejects(ann.anchors.read(place, "wrong-version"), refused("stale"));
    await assert.rejects(ann.anchors.read(place, since, { from: 0, to: 4 }), refused("unproven"));

    const got = await ann.anchors.read(place, since, second);
    assert.equal(got.file, file);
    assert.equal(got.read.words, "40");
    assert.deepEqual(got.read.span, second);

    const unsaved = "# Harbour\n\nRent is 55, food is 40.\n";
    const live = ann.anchors.see(file, unsaved);
    const from55 = unsaved.indexOf("55");
    const liveGot = await ann.anchors.read(file, live.version, { from: from55, to: from55 + 2 });
    assert.equal(liveGot.read.words, "55");
    assert.equal(liveGot.read.version, live.version);
  } finally {
    await ann.close();
  }
});

test("anchor.get-passage reports here/target, around changed, rewritten, unsure, gone (no-source without Git), deleted, and history trail when provided", { tags: ["anchor.find", "anchor.around-changed", "anchor.agent-read"] }, async () => {
  const world = new World(9);
  const ann = await startNode(world, "gh-ann");
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, since, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    const first = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(first.out.passages.length, 1);
    assert.equal(first.out.passages[0].was.text, "40 crowns");
    assert.equal(first.out.passages[0].was.pointedBy, "gh-ann");
    assert.equal(first.out.passages[0].now.is, "here");
    assert.equal(first.out.passages[0].now.words, "same");
    assert.equal(first.out.passages[0].now.around, "same");
    assert.ok(first.out.passages[0].now.target);

    // Edit surrounding paragraph unseen -> words same, around changed, no target
    ann.services.files.seed(NOTE_PATH, INITIAL_TEXT.replace("every boat", "small boats"));
    const aroundChanged = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(aroundChanged.out.passages[0].now.is, "here");
    assert.equal(aroundChanged.out.passages[0].now.words, "same");
    assert.equal(aroundChanged.out.passages[0].now.around, "changed");
    assert.equal(aroundChanged.out.passages[0].now.target, null);

    // Rewrite the words in the paragraph -> rewritten
    ann.services.files.seed(NOTE_PATH, INITIAL_TEXT.replace("40 crowns", "eighty silver"));
    const rewritten = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(rewritten.out.passages[0].now.is, "rewritten");

    // Duplicate paragraph without distinguishing neighbours -> unsure with candidates and no places
    const para = "The fee is 40 crowns for every boat. The pump team meets on Monday.";
    ann.services.files.seed(NOTE_PATH, `# Renamed\n\n${para}\n\n${para}\n`);
    const unsure = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(unsure.out.passages[0].now.is, "unsure");
    assert.equal(unsure.out.passages[0].now.why, "alike");
    assert.equal(unsure.out.passages[0].now.among.length, 2);
    assert.equal("place" in unsure.out.passages[0].now.among[0], false);

    // Remove paragraph completely -> gone with history:"no-source", zero processes started
    ann.services.files.seed(NOTE_PATH, "# Harbour\n\nNothing left here.\n");
    const gone = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(gone.out.passages[0].now.is, "gone");
    assert.equal(gone.out.passages[0].now.history, "no-source");
    assert.equal(ann.services.processes.calls.length, 0);

    // Delete file -> deleted
    await ann.services.files.service.trash(NOTE_PATH);
    await world.run();
    const deleted = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(deleted.out.passages[0].now.is, "deleted");
  } finally {
    await ann.close();
  }
});

test("anchor.get-passage uses history.get-versions point once registered without spawning any process", async () => {
  const world = new World(12);
  let historyCalls = 0;
  const v1Text = INITIAL_TEXT;
  const v2Text = INITIAL_TEXT.replace("40 crowns", "55 crowns");
  const v3Text = "# Harbour\n\nTotally rewritten harbour charter.\n\nThe fee is 55 crowns for every boat. The pump team meets on Monday.\n";
  const v1 = versionOf(parse(v1Text));
  const v2 = versionOf(parse(v2Text));
  const v3 = versionOf(parse(v3Text));

  const fakeHistoryContract = contract({
    id: "fake-history",
    name: { zh: "历史", en: "Fake history" },
    what: { zh: "测试历史提供者。", en: "Fake history provider for trail." },
    gives: [give(versionHistory, { id: "fake-history.versions", feature: "anchor.follow-versions", data: {} })],
  });
  const provider: VersionsNeed = {
    async getVersions(wanted) {
      historyCalls += 1;
      return wanted.map(() => ({
        is: "versions" as const,
        texts: [
          { version: v1, at: "2026-12-29T01:00:00.000Z", text: v1Text, more: false },
          { version: v2, at: "2026-12-29T01:10:00.000Z", text: v2Text, more: false },
          { version: v3, at: "2026-12-29T01:20:00.000Z", text: v3Text, more: false },
        ],
      }));
    },
  };
  const fakeHistoryMod: Module = {
    of: fakeHistoryContract,
    load: async () => ({ default: implement(fakeHistoryContract, () => ({ gives: { "fake-history.versions": provider } })) }),
  };

  const ann = await startNode(world, "gh-ann", { extraModules: [fakeHistoryMod] });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const from = v1Text.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, v1, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    ann.services.files.seed(NOTE_PATH, v3Text);
    const res = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(historyCalls, 1);
    assert.equal(res.out.passages[0].now.is, "here");
    assert.equal(res.out.passages[0].now.text, "55 crowns");
    assert.equal(res.out.passages[0].now.words, "changed");
    assert.equal(res.out.passages[0].now.target, null);
    assert.equal(ann.services.processes.calls.length, 0);
  } finally {
    await ann.close();
  }
});

test("anchor.move moves within same note, goes back to original, refuses invalid inputs before write, supports undo and history of choices", { tags: ["anchor.choose-again"] }, async () => {
  const { ann, bo, file, other, meet, world, close } = await startPair();
  try {
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const spanOfWords = (words: string) => {
      const from = INITIAL_TEXT.indexOf(words);
      return { from, to: from + words.length };
    };
    const read1 = await ann.anchors.read(file, since, spanOfWords("40 crowns"));
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    assert.deepEqual({ ...bo.get(anchor)!.read }, read1.read);

    // Refusals before any write
    const otherSince = ann.anchors.versionOf(OTHER_TEXT);
    await assert.rejects(
      ann.call(moveAnchor, { anchor, to: { at: other, since: otherSince, span: { from: 0, to: 6 } } }),
      refused("other-note"),
    );
    await assert.rejects(
      ann.call(moveAnchor, { anchor, to: { at: file, since: "old-version", span: spanOfWords("northern gate") } }),
      refused("stale"),
    );
    await assert.rejects(
      ann.call(moveAnchor, { anchor, to: { at: file, since, span: { from: 9999, to: 10000 } } }),
      refused("unproven"),
    );
    assert.equal(ann.get(anchor)!.chosen, null);

    // Bo moves to "northern gate"
    const moveAct = await bo.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("northern gate") } });
    await meet();
    assert.equal(ann.get(anchor)!.chosen?.words, "northern gate");
    assert.deepEqual({ ...ann.get(anchor)!.read }, read1.read);
    assert.equal(ann.get(anchor)!.$.made.by?.person, "gh-ann");
    assert.equal(ann.get(anchor)!.$.last.by?.person, "gh-bo");

    // Ann goes back to the original
    await ann.call(moveAnchor, { anchor });
    await meet();
    assert.equal(ann.get(anchor)!.chosen, null);
    assert.equal(bo.get(anchor)!.chosen, null);

    // Full history of choices in store log
    const rawHistory = await world.finish(ann.orbit.store.history(passages, anchor));
    assert.deepEqual(
      rawHistory.map(act => [act.op, act.by.person]),
      [["anchor.create", "gh-ann"], ["anchor.move", "gh-bo"], ["anchor.move", "gh-ann"]],
    );
    const projected = choiceHistoryOf(ann.get(anchor)!, rawHistory);
    assert.deepEqual(
      projected.map(one => ({ op: one.op, by: one.by, original: one.original, text: one.text })),
      [
        { op: "anchor.create", by: "gh-ann", original: true, text: "40 crowns" },
        { op: "anchor.move", by: "gh-bo", original: false, text: "northern gate" },
        { op: "anchor.move", by: "gh-ann", original: true, text: "40 crowns" },
      ],
    );

    // Undo a move restores previous chosen
    const move2 = await ann.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("pump team") } });
    assert.equal(ann.get(anchor)!.chosen?.words, "pump team");
    await ann.call(undo, { act: move2.act! });
    assert.equal(ann.get(anchor)!.chosen, null);
    assert.ok(moveAct.act);
  } finally {
    await close();
  }
});

test("two devices choose concurrently: both stand, target is null, and ops.resolve-conflict settles for both", { tags: ["anchor.choose-again"] }, async () => {
  const { ann, bo, file, meet, close } = await startPair();
  try {
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const spanOfWords = (words: string) => {
      const from = INITIAL_TEXT.indexOf(words);
      return { from, to: from + words.length };
    };
    const read1 = await ann.anchors.read(file, since, spanOfWords("40 crowns"));
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    await ann.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("northern gate") } });
    await bo.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("pump team") } });
    await meet();

    for (const who of [ann, bo]) {
      const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
      const report = res.out.passages[0];
      assert.equal(report.now.is, "unsure");
      assert.equal(report.now.why, "two-choices");
      assert.deepEqual(report.now.among.map((c: any) => c.text).sort(), ["northern gate", "pump team"]);
      assert.equal(report.choices.length, 2);
    }

    await ann.call(
      resolveConflict,
      { of: passages.id, key: anchor, field: "chosen", take: "shown" },
      { expect: ann.get(anchor)!.$.revision },
    );
    await meet();

    for (const who of [ann, bo]) {
      assert.deepEqual(who.get(anchor)!.$.open, []);
      const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(res.out.passages[0].now.is, "here");
      assert.ok(res.out.passages[0].now.target);
    }
    assert.deepEqual(ann.get(anchor)!.chosen, bo.get(anchor)!.chosen);
  } finally {
    await close();
  }
});

for (const [back, chooses] of [[0, 1], [1, 0]] as const) {
  for (const first of ["back", "choice"] as const) {
    for (const take of ["original", "choice"] as const) {
      test(`device ${back} goes back to original while device ${chooses} chooses (${first} first, settle ${take}) (#2136)`, async () => {
        const { ann, bo, file, meet, world, close } = await startPair();
        try {
          const all = [ann, bo] as const;
          const since = ann.anchors.versionOf(INITIAL_TEXT);
          const spanOfWords = (words: string) => {
            const from = INITIAL_TEXT.indexOf(words);
            return { from, to: from + words.length };
          };
          const read1 = await ann.anchors.read(file, since, spanOfWords("40 crowns"));
          const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
          await meet();

          await ann.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("pump team") } });
          await meet();

          const doBack = () => all[back]!.call(moveAnchor, { anchor });
          const doChoice = () => all[chooses]!.call(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("northern gate") } });
          if (first === "back") {
            await doBack();
            await world.run();
            await doChoice();
          } else {
            await doChoice();
            await world.run();
            await doBack();
          }
          await meet();

          for (const who of all) {
            const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
            const report = res.out.passages[0];
            assert.equal(report.now.is, "unsure");
            assert.equal(report.now.why, "two-choices");
            assert.deepEqual(report.now.among.map((c: any) => c.text).sort(), ["40 crowns", "northern gate"]);
            assert.deepEqual(
              report.choices.map((one: any) => [one.original, one.by, one.text]).sort(),
              [
                [false, ["gh-ann", "gh-bo"][chooses], "northern gate"],
                [true, ["gh-ann", "gh-bo"][back], "40 crowns"],
              ],
            );
          }

          const annReport = (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0];
          const taken = annReport.choices.find((one: any) => one.original === (take === "original"));
          assert.ok(taken);
          await ann.call(
            resolveConflict,
            { of: passages.id, key: anchor, field: "chosen", take: taken.take },
            { expect: ann.get(anchor)!.$.revision },
          );
          await meet();

          for (const who of all) {
            assert.deepEqual(who.get(anchor)!.$.open, []);
            const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
            assert.equal(res.out.passages[0].now.is, "here");
            assert.equal(res.out.passages[0].now.text, take === "original" ? "40 crowns" : "northern gate");
            assert.ok(res.out.passages[0].now.target);
          }
          assert.deepEqual({ ...bo.get(anchor)!.read }, read1.read);
        } finally {
          await close();
        }
      });
    }
  }
}

test("anchors.watch updates on create, move, live edits, file edits, and stops cleanly on unsubscribe or module disable", { tags: ["anchor.follow-typing"] }, async () => {
  const world = new World(21);
  const ann = await startNode(world, "gh-ann");
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const snapshots: ReadonlyMap<AnchorKey, Shown>[] = [];
    const stop = ann.anchors.watch(file, map => {
      snapshots.push(map);
    });
    await world.run();
    assert.ok(snapshots.length >= 1);
    assert.equal(snapshots.at(-1)!.size, 0);

    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, since, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await world.run();

    const afterCreate = snapshots.at(-1)!.get(anchor);
    assert.ok(afterCreate);
    assert.equal(afterCreate.standing.is, "here");
    assert.deepEqual(afterCreate.span, { from, to: from + "40 crowns".length });
    assert.ok(afterCreate.target);

    const editedText = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    ann.anchors.see(file, INITIAL_TEXT);
    ann.anchors.see(file, editedText, [shift]);
    await world.run();

    const afterEdit = snapshots.at(-1)!.get(anchor);
    assert.ok(afterEdit);
    assert.equal(afterEdit.standing.is, "here");
    assert.equal(afterEdit.now.is === "here" && afterEdit.now.text, "55 crowns");
    assert.equal(afterEdit.now.is === "here" && afterEdit.now.words, "changed");
    assert.ok(afterEdit.target);

    // Agent is refused for setStep; person succeeds
    await assert.rejects(
      ann.as({ person: "gh-ann", agent: { id: "alphaino" } })(setStep, { anchors: [anchor] }),
      refused("not-seen"),
    );
    await ann.call(setSeen, { anchors: [anchor] });
    assert.ok(ann.seen(anchor)?.step);
    await ann.call(setStep, { anchors: [anchor] });
    assert.ok(ann.get(anchor)?.step);

    // Unsubscribe stops further callbacks
    const countBefore = snapshots.length;
    stop();
    const pumpFrom = editedText.indexOf("pump team");
    await ann.call(moveAnchor, { anchor, to: { at: file, since: ann.anchors.versionOf(editedText), span: { from: pumpFrom, to: pumpFrom + "pump team".length } } });
    await world.run();
    assert.equal(snapshots.length, countBefore);

    // Disabling anchor module drops the point cleanly
    await ann.call(switchModule, { module: "anchor", on: false, for: "person" }, { press: ann.orbit.press() });
    await world.run();
    assert.throws(() => ann.anchors);
  } finally {
    await ann.close();
  }
});

test("setStep and setSeen refuse unclaimed steps and a shared step proves target on the other device", async () => {
  const { ann, bo, file, meet, close } = await startPair();
  try {
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, since, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    await assert.rejects(ann.call(setStep, { anchors: [anchor] }), refused("not-seen"));
    await assert.rejects(ann.call(setSeen, { anchors: [anchor] }), refused("not-seen"));

    const editedText = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    ann.anchors.see(file, INITIAL_TEXT);
    ann.anchors.see(file, editedText, [shift]);
    ann.services.files.seed(NOTE_PATH, editedText);
    bo.services.files.seed(NOTE_PATH, editedText);

    // Before sharing step, Bo cannot prove target (words rewritten)
    const boBefore = await bo.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(boBefore.out.passages[0].now.is, "rewritten");

    // Ann shares step -> Bo now finds "55 crowns" with a proven target
    await ann.call(setStep, { anchors: [anchor] });
    await meet();
    const boAfter = await bo.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(boAfter.out.passages[0].now.is, "here");
    assert.equal(boAfter.out.passages[0].now.text, "55 crowns");
    assert.ok(boAfter.out.passages[0].now.target);
  } finally {
    await close();
  }
});

test("anchor resolves aliased file keys via document.same without string comparison, and reads zero files at startup", { tags: ["anchor.find"] }, async () => {
  const world = new World(29);
  const ann = await startNode(world, "gh-ann");
  try {
    let readCount = 0;
    const origRead = ann.services.files.service.read.bind(ann.services.files.service);
    const rawService = ann.services.files.service as { read: typeof origRead };
    rawService.read = async (path: string) => {
      readCount += 1;
      return origRead(path);
    };
    await world.run();
    assert.equal(readCount, 0);

    const { out: { file: keyA } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const { out: { file: keyB } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: OTHER_PATH });
    await ann.call(updateRegister, { merged: [{ alias: keyB, into: keyA }] });
    await world.run();

    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(keyB, since, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, { file: keyB, read: read1.read });

    const report = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(report.out.passages[0].now.is, "here");
    assert.equal(report.out.passages[0].now.text, "40 crowns");
    assert.ok(report.out.passages[0].now.target);

    const pumpFrom = INITIAL_TEXT.indexOf("pump team");
    await ann.call(moveAnchor, { anchor, to: { at: keyA, since, span: { from: pumpFrom, to: pumpFrom + "pump team".length } } });
    assert.equal(ann.get(anchor)!.chosen?.words, "pump team");
  } finally {
    await ann.close();
  }
});

test("old record with repeated word shows the exact offset and withholds target via leadsTo", async () => {
  const twinsText = "# Harbour\n\nRent is 40, food is 40.\n";
  const world = new World(31);
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: twinsText } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const secondFrom = twinsText.lastIndexOf("40");
    const oldAnchor = "anchor:oldrepeated01" as AnchorKey;
    const sum = "0123456789abcdef0123";
    await world.finish(ann.orbit.store.commit({
      by: { person: "gh-old" },
      via: "migration",
      op: "transfer.take-over",
      do: [{
        in: passages.id,
        id: oldAnchor,
        made: true,
        seen: [],
        old: {
          from: "team/orbit-comments",
          place: "state/anchors/legacy.json",
          by: { person: "gh-old" },
          at: "2026-11-10T08:00:00.000Z",
          made: { by: { person: "gh-old" }, at: "2026-11-10T08:00:00.000Z" },
          sum,
        },
        set: {
          file,
          read: null,
          old: {
            first: {
              text: digestOld(twinsText),
              from: secondFrom,
              length: 2,
              quote: "40",
              before: "food is ",
              after: ".",
              headings: ["Harbour"],
            },
            last: null,
          },
          chosen: null,
          step: null,
        },
      }],
    }, ann.orbit.me.signal));

    const res = await ann.call<any, any>(getPassage, { anchors: [oldAnchor] });
    const report = res.out.passages[0];
    assert.equal(report.was.text, "40");
    assert.equal(report.was.pointedBy, "gh-old");
    assert.equal(report.now.is, "here");
    assert.equal(report.now.text, "40");
    assert.equal(report.now.target, null);

    let watched: ReadonlyMap<AnchorKey, Shown> | undefined;
    const stop = ann.anchors.watch(file, map => { watched = map; });
    await world.run();
    stop();
    const shown = watched?.get(oldAnchor);
    assert.ok(shown);
    assert.deepEqual(shown.span, { from: secondFrom, to: secondFrom + 2 });
    assert.equal(shown.standing.is === "here" && shown.standing.proven, false);
    assert.equal(shown.target, null);
  } finally {
    await ann.close();
  }
});

test("rent is 40, food is 30 (^budget): unseen edit withholds target on both devices until a person re-selects (#2122, #2141)", { tags: ["anchor.around-changed", "anchor.choose-again"] }, async () => {
  const thenText = "Rent is 40, food is 30. ^budget\n";
  const laterText = "Rent is 50, food is 40. ^budget\n";
  const { ann, bo, file, meet, close } = await startPair({ [NOTE_PATH]: thenText, [OTHER_PATH]: OTHER_TEXT });
  try {
    const thenVersion = ann.anchors.versionOf(thenText);
    const read1 = await ann.anchors.read(file, thenVersion, { from: 8, to: 10 });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    for (const who of [ann, bo]) {
      const before = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(before.out.passages[0].now.is, "here");
      assert.equal(before.out.passages[0].now.text, "40");
      assert.ok(before.out.passages[0].now.target);
    }

    ann.services.files.seed(NOTE_PATH, laterText);
    bo.services.files.seed(NOTE_PATH, laterText);
    for (const who of [ann, bo]) {
      const after = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(after.out.passages[0].now.is, "here");
      assert.equal(after.out.passages[0].now.text, "40");
      assert.equal(after.out.passages[0].now.target, null);
    }

    const laterVersion = bo.anchors.versionOf(laterText);
    await bo.call(moveAnchor, { anchor, to: { at: file, since: laterVersion, span: { from: 8, to: 10 } } });
    await meet();
    for (const who of [ann, bo]) {
      const fixed = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(fixed.out.passages[0].now.is, "here");
      assert.equal(fixed.out.passages[0].now.text, "50");
      assert.ok(fixed.out.passages[0].now.target);
    }
    assert.deepEqual({ ...ann.get(anchor)!.read }, read1.read);
  } finally {
    await close();
  }
});

test("competing choices resolving to the same span still show the span, list both choices, and withhold target until settled (talk-10)", async () => {
  const { ann, bo, file, meet, close } = await startPair();
  try {
    const v1 = ann.anchors.versionOf(INITIAL_TEXT);
    const crownsFrom = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, v1, { from: crownsFrom, to: crownsFrom + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    // Ann chooses "northern gate" in v1; Bo adds a header line and chooses the same "northern gate" in v2
    const v2Text = "Preface line.\n\n" + INITIAL_TEXT;
    bo.services.files.seed(NOTE_PATH, v2Text);
    const v2 = bo.anchors.versionOf(v2Text);

    const gate1 = INITIAL_TEXT.indexOf("northern gate");
    const gate2 = v2Text.indexOf("northern gate");
    await ann.call(moveAnchor, { anchor, to: { at: file, since: v1, span: { from: gate1, to: gate1 + "northern gate".length } } });
    await bo.call(moveAnchor, { anchor, to: { at: file, since: v2, span: { from: gate2, to: gate2 + "northern gate".length } } });
    ann.services.files.seed(NOTE_PATH, v2Text);
    await meet();

    for (const who of [ann, bo]) {
      const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
      const report = res.out.passages[0];
      assert.equal(report.now.is, "here");
      assert.equal(report.now.text, "northern gate");
      assert.equal(report.now.target, null);
      assert.equal(report.choices.length, 2);
    }

    await ann.call(
      resolveConflict,
      { of: passages.id, key: anchor, field: "chosen", take: "shown" },
      { expect: ann.get(anchor)!.$.revision },
    );
    await meet();

    for (const who of [ann, bo]) {
      const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(res.out.passages[0].now.is, "here");
      assert.ok(res.out.passages[0].now.target);
      assert.equal(res.out.passages[0].choices.length, 1);
    }
  } finally {
    await close();
  }
});

test("createAnchor refuses cross-file evidence before writing, and a choice ends a concurrent step without conflict", async () => {
  const { ann, bo, file, other, meet, close } = await startPair();
  try {
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, since, { from, to: from + "40 crowns".length });

    await assert.rejects(
      ann.call(createAnchor, { file: other, read: read1.read }),
      refused("other-note"),
    );
    assert.equal([...ann.orbit.me.all(passages)].length, 0);

    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    await meet();

    const editedText = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    ann.anchors.see(file, INITIAL_TEXT);
    ann.anchors.see(file, editedText, [shift]);
    await ann.call(setStep, { anchors: [anchor] });

    const pumpFrom = INITIAL_TEXT.indexOf("pump team");
    await bo.call(moveAnchor, { anchor, to: { at: file, since, span: { from: pumpFrom, to: pumpFrom + "pump team".length } } });
    ann.anchors.see(file, INITIAL_TEXT);
    await meet();

    for (const who of [ann, bo]) {
      assert.deepEqual(who.get(anchor)!.$.open, []);
      const res = await who.call<any, any>(getPassage, { anchors: [anchor] });
      assert.equal(res.out.passages[0].now.is, "here");
      assert.equal(res.out.passages[0].now.text, "pump team");
      assert.ok(res.out.passages[0].now.target);
    }
  } finally {
    await close();
  }
});

test("getPassage handles empty list, unknown anchor, and note deletion followed by restoration", { tags: ["anchor.not-found"] }, async () => {
  const world = new World(37);
  const ann = await startNode(world, "gh-ann");
  try {
    const empty = await ann.call<any, any>(getPassage, { anchors: [] });
    assert.deepEqual(empty.out.passages, []);

    const missing = await ann.call<any, any>(getPassage, { anchors: ["anchor:missing0001"] });
    assert.equal(missing.out.passages[0].now.is, "unknown");
    assert.equal(missing.out.passages[0].was, null);

    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, since, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    await ann.services.files.service.trash(NOTE_PATH);
    await world.run();
    const whenDeleted = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(whenDeleted.out.passages[0].now.is, "deleted");

    ann.services.files.seed(NOTE_PATH, INITIAL_TEXT);
    await ann.call(ensureFile, { path: NOTE_PATH });
    await world.run();
    const whenRestored = await ann.call<any, any>(getPassage, { anchors: [anchor] });
    assert.equal(whenRestored.out.passages[0].now.is, "here");
    assert.equal(whenRestored.out.passages[0].now.text, "40 crowns");
    assert.ok(whenRestored.out.passages[0].now.target);
  } finally {
    await ann.close();
  }
});

const insertAt = (textValue: string, pos: number, chunk: string) =>
  textValue.slice(0, pos) + chunk + textValue.slice(pos);

const insertStep = (pos: number, count: number) => {
  const step = {
    mapPos: (at: number, side = -1) => (at < pos ? at : at > pos ? at + count : side > 0 ? at + count : at),
    invertedDesc: {
      mapPos: (at: number) => (at <= pos ? at : at >= pos + count ? at - count : pos),
      get invertedDesc() {
        return step;
      },
    },
  };
  return step;
};

async function setupLiveNote(textValue = INITIAL_TEXT, words = "40 crowns") {
  const world = new World(41);
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: textValue, [OTHER_PATH]: OTHER_TEXT } });
  const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
  const from = textValue.indexOf(words);
  const read1 = await ann.anchors.read(file, ann.anchors.versionOf(textValue), { from, to: from + words.length });
  const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
  const now = async () => (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0].now;
  return { world, ann, file, anchor, now };
}

for (const watch of [false, true]) {
  test(`typing continues across an autosave without sliding the passage onto other words (watch=${watch})`, { tags: ["anchor.follow-typing"] }, async () => {
    const { world, ann, file, anchor, now } = await setupLiveNote();
    try {
      let lastShown: Shown | undefined;
      if (watch) {
        ann.anchors.watch(file, map => { lastShown = map.get(anchor); });
        await world.run();
      }
      await now();
      ann.anchors.see(file, INITIAL_TEXT);
      const q = INITIAL_TEXT.indexOf("The fee");
      const b = insertAt(INITIAL_TEXT, q, "Note: ");
      ann.anchors.see(file, b, [insertStep(q, 6)]);
      await world.run();
      ann.services.files.put(NOTE_PATH, b);
      const c = insertAt(b, q, "Since May ");
      ann.anchors.see(file, c, [insertStep(q, 10)]);
      await world.run();
      const d = insertAt(c, q, "x");
      ann.anchors.see(file, d, [insertStep(q, 1)]);
      await world.run();

      const nd = await now();
      assert.equal(nd.is, "here");
      assert.equal(nd.text, "40 crowns");
      assert.equal(nd.version, ann.anchors.versionOf(d));
      assert.ok(nd.target);
      const expectedFrom = d.indexOf("40 crowns");
      if (watch) {
        assert.deepEqual(lastShown?.span, { from: expectedFrom, to: expectedFrom + "40 crowns".length });
      }
      await ann.call(setStep, { anchors: [anchor] });
      assert.equal(ann.get(anchor)!.step, null, "no shared act when the record already finds the words");
      await ann.call(setSeen, { anchors: [anchor] });
      assert.deepEqual(ann.seen(anchor)?.step?.span, { from: expectedFrom, to: expectedFrom + "40 crowns".length });
    } finally {
      await ann.close();
    }
  });
}

test("typed twice, autosave of first, agent reads, then third keystroke keeps passage exact without race", { tags: ["anchor.follow-typing"] }, async () => {
  const { world, ann, file, anchor, now } = await setupLiveNote();
  try {
    ann.anchors.see(file, INITIAL_TEXT);
    const q = INITIAL_TEXT.indexOf("The fee");
    const b = insertAt(INITIAL_TEXT, q, "Note: ");
    ann.anchors.see(file, b, [insertStep(q, 6)]);
    ann.services.files.put(NOTE_PATH, b);
    await world.run();

    const c = insertAt(b, q, "Since May ");
    ann.anchors.see(file, c, [insertStep(q, 10)]);
    await world.run();
    const nc = await now();
    assert.equal(nc.is, "here");
    assert.equal(nc.text, "40 crowns");

    const d = insertAt(c, q, "x");
    ann.anchors.see(file, d, [insertStep(q, 1)]);
    await world.run();
    const nd = await now();
    assert.equal(nd.is, "here");
    assert.equal(nd.text, "40 crowns");
    assert.ok(nd.target);
  } finally {
    await ann.close();
  }
});

test("same-size external write while live text is buffered replaces live snapshot with disk text", async () => {
  const { world, ann, file, now } = await setupLiveNote();
  try {
    const q = INITIAL_TEXT.indexOf("Skippers");
    const b = insertAt(INITIAL_TEXT, q, "New. ");
    ann.anchors.see(file, INITIAL_TEXT);
    ann.anchors.see(file, b, [insertStep(q, 5)]);
    const external = INITIAL_TEXT.replace("40 crowns", "99 crowns");
    ann.services.files.put(NOTE_PATH, external);
    await world.run();
    const currentNow = await now();
    assert.equal(currentNow.version, ann.anchors.versionOf(external));
    assert.notEqual(currentNow.version, ann.anchors.versionOf(b));
  } finally {
    await ann.close();
  }
});

for (const how of ["autosave", "outside"] as const) {
  test(`typing above the paragraph across ${how} keeps passage on its own words and span`, { tags: ["anchor.follow-typing"] }, async () => {
    const { world, ann, file, anchor, now } = await setupLiveNote();
    try {
      let lastShown: Shown | undefined;
      ann.anchors.watch(file, map => { lastShown = map.get(anchor); });
      await world.run();
      ann.anchors.see(file, INITIAL_TEXT);

      const q = INITIAL_TEXT.indexOf("Harbour") + "Harbour".length;
      const b = insertAt(INITIAL_TEXT, q, " fees");
      ann.anchors.see(file, b, [insertStep(q, 5)]);
      await world.run();

      if (how === "autosave") {
        ann.services.files.put(NOTE_PATH, b);
      } else {
        ann.services.files.put(NOTE_PATH, INITIAL_TEXT + "\nA line from another device.\n");
      }

      const c = insertAt(b, q + 5, " and moor");
      ann.anchors.see(file, c, [insertStep(q + 5, 9)]);
      await world.run();

      const d = insertAt(c, q + 14, "i");
      ann.anchors.see(file, d, [insertStep(q + 14, 1)]);
      await world.run();

      const nd = await now();
      const truth = d.indexOf("40 crowns");
      assert.equal(nd.is, "here");
      assert.equal(nd.text, "40 crowns");
      assert.ok(nd.target);
      assert.deepEqual(lastShown?.span, { from: truth, to: truth + "40 crowns".length });
      await ann.call(setStep, { anchors: [anchor] });
      assert.equal(ann.get(anchor)!.step, null, "an unchanged paragraph needs no shared step");
      await ann.call(setSeen, { anchors: [anchor] });
      assert.deepEqual(ann.seen(anchor)?.step?.span, { from: truth, to: truth + "40 crowns".length });

      ann.services.files.put(NOTE_PATH, d);
      await world.run();
      const saved = await now();
      assert.equal(saved.is, "here");
      assert.equal(saved.text, "40 crowns");
    } finally {
      await ann.close();
    }
  });
}

test("edits passed to see() without a prior see() or after note deletion are dropped instead of applied to disk text", { tags: ["anchor.follow-typing"] }, async () => {
  const { world, ann, file, anchor, now } = await setupLiveNote();
  try {
    const q = INITIAL_TEXT.indexOf("The fee");
    const external = insertAt(INITIAL_TEXT, 0, "Header line from another device.\n\n");
    ann.services.files.put(NOTE_PATH, external);
    await world.run();
    await now();

    const editedFromOld = insertAt(INITIAL_TEXT, q, "Note: ");
    ann.anchors.see(file, editedFromOld, [insertStep(q, 6)]);
    await world.run();
    const afterDropped = await now();
    assert.ok(afterDropped.is !== "here" || afterDropped.text === "40 crowns");
    assert.equal(afterDropped.target, null);
    await assert.rejects(ann.call(setStep, { anchors: [anchor] }), refused("not-seen"));

    await ann.services.files.service.trash(NOTE_PATH);
    await world.run();
    assert.equal((await now()).is, "deleted");

    ann.services.files.seed(NOTE_PATH, INITIAL_TEXT);
    await ann.call(ensureFile, { path: NOTE_PATH });
    await world.run();
    const afterRestoreEdit = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    ann.anchors.see(file, afterRestoreEdit, [shift]);
    await world.run();
    await assert.rejects(ann.call(setStep, { anchors: [anchor] }), refused("not-seen"));
  } finally {
    await ann.close();
  }
});

test("anchor.create refuses forged words, mismatched digest, invalid long-range lengths, and bad empty evidence before writing", { tags: ["anchor.agent-read", "anchor.long-range"] }, async () => {
  const world = new World(43);
  const longBody = "# Long\n\n" + Array.from({ length: 120 }, (_, i) => `Paragraph ${i} carries cargo ${i * 13 + 7} through the northern lock.`).join(" ") + "\n";
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: INITIAL_TEXT, [OTHER_PATH]: longBody } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const { out: { file: longFile } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: OTHER_PATH });
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const valid = await ann.anchors.read(file, ann.anchors.versionOf(INITIAL_TEXT), { from, to: from + "40 crowns".length });

    await assert.rejects(
      ann.as({ person: "gh-ann", agent: { id: "alphaino" } })(createAnchor, {
        file,
        read: { ...valid.read, words: "99 crowns" },
      }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file, read: { ...valid.read, end: "extra" } }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file, read: { ...valid.read, sum: "0000000000000000" } }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file, read: { ...valid.read, words: "40", length: 2, span: { from, to: from + 2 }, sum: valid.read.sum } }),
      refused("invalid"),
    );

    const whole = await ann.anchors.read(file, ann.anchors.versionOf(INITIAL_TEXT));
    await assert.rejects(
      ann.call(createAnchor, { file, read: { ...whole.read, words: "invented" } }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file, read: { ...whole.read, sum: valid.read.sum } }),
      refused("invalid"),
    );

    const longFrom = longBody.indexOf("Paragraph 0");
    const longTo = longBody.length - 1;
    const validLong = await ann.anchors.read(longFile, ann.anchors.versionOf(longBody), { from: longFrom, to: longTo });
    assert.ok(validLong.read.length > 4_000);

    await assert.rejects(
      ann.as({ person: "gh-ann", agent: { id: "alphaino" } })(createAnchor, {
        file: longFile,
        read: { ...validLong.read, words: validLong.read.words.slice(0, 100) },
      }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file: longFile, read: { ...validLong.read, end: validLong.read.end.slice(0, 50) } }),
      refused("invalid"),
    );
    await assert.rejects(
      ann.call(createAnchor, { file: longFile, read: { ...validLong.read, sum: "" } }),
      refused("invalid"),
    );

    assert.equal([...ann.orbit.me.all(passages)].length, 0);

    const { out: { anchor: wholeAnchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, whole);
    const { out: { anchor: longAnchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, validLong);
    assert.ok(ann.get(wholeAnchor));
    assert.ok(ann.get(longAnchor));
  } finally {
    await ann.close();
  }
});

test("gone passage reports last.text as the passage as it last stood rather than the start of the old note, and trail steps to current text when history is behind", { tags: ["anchor.not-found", "anchor.compare"] }, async () => {
  const wrap = (middle: string) =>
    "# Rent\n\nSkippers report cargo before the northern gate opens.\n\n"
    + middle
    + (middle ? "\n\n" : "")
    + "The pump team meets on Monday in the old hall.\n";
  const v1Text = wrap("Boats pay forty crowns weekly before leaving our harbour quay.");
  const v2Text = wrap("Boats pay forty crowns monthly after entering some northern quay.");
  const v3Gone = wrap("");
  const v3Changed = wrap("Ships owe sixty crowns monthly after entering some northern dock.");

  let historyTexts: string[] = [];
  let versionOfText: (raw: string) => string = () => "";
  const historyContract = contract({
    id: "fakehistorylast",
    name: { zh: "测试历史", en: "Test history" },
    what: { zh: "测试。", en: "Test." },
    gives: [give(versionHistory, { id: "fakehistorylast.v", feature: "anchor.follow-versions", data: {} })],
  } as any);
  const historyMod: Module = {
    of: historyContract,
    load: async () => ({
      default: implement(historyContract as any, () => ({
        gives: {
          "fakehistorylast.v": {
            getVersions: async (wanted: readonly any[]) =>
              wanted.map(() => ({
                is: "versions" as const,
                texts: historyTexts.map((body, idx) => ({
                  version: versionOfText(body),
                  at: `2026-12-29T0${idx}:00:00.000Z`,
                  text: body,
                  more: false,
                })),
              })),
          },
        },
      }) as any),
    }),
  };

  const world = new World(47);
  const ann = await startNode(world, "gh-ann", {
    notes: { [NOTE_PATH]: v1Text, [OTHER_PATH]: OTHER_TEXT },
    extraModules: [historyMod],
  });
  try {
    versionOfText = ann.anchors.versionOf;
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const from = v1Text.indexOf("Boats pay");
    const to = v1Text.indexOf("\n\nThe pump");
    const read1 = await ann.anchors.read(file, ann.anchors.versionOf(v1Text), { from, to });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    historyTexts = [v1Text, v2Text, v3Gone];
    ann.services.files.put(NOTE_PATH, v3Gone);
    await world.run();
    const goneReport = (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0];
    assert.equal(goneReport.now.is, "gone");
    assert.equal(goneReport.now.last.version, ann.anchors.versionOf(v2Text));
    assert.equal(goneReport.now.last.at, "2026-12-29T01:00:00.000Z");
    assert.equal(goneReport.now.last.text, "Boats pay forty crowns monthly after entering some northern quay.");

    historyTexts = [v1Text, v2Text];
    ann.services.files.put(NOTE_PATH, v3Changed);
    await world.run();
    const behindReport = (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0];
    assert.equal(behindReport.now.is, "here");
    assert.equal(behindReport.now.text, "Ships owe sixty crowns monthly after entering some northern dock.");
    assert.equal(behindReport.now.target, null);
  } finally {
    await ann.close();
  }
});

test("a shared agent cannot read a private page through a shared passage, even when the file moves during the read", { tags: ["anchor.agent-read"] }, async t => {
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  const world = new World(104), node = await startNode(world, "me", { extraModules: [client] });
  const { me } = node.orbit, stop = new AbortController();
  t.after(async () => { stop.abort(); await node.close(); });
  const file = (await world.finish(me.call(ensureFile, { path: NOTE_PATH }))).out.file;
  const board = (await world.finish(me.call(ensureFile, { path: OTHER_PATH }))).out.file;
  const evidence = await node.anchors.read(file, node.anchors.versionOf(INITIAL_TEXT));
  const { out: { anchor } } = await world.finish(me.call(createAnchor, evidence));
  const run = entry.open({ from: me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }), answer: { at: board } });
  const answer = async () => (await world.finish(run.call(getPassage, { anchors: [anchor] }))).out;
  assert.equal((await answer()).passages[0]?.now.is, "here");
  const { files } = node.services, path = "Private/Spec.md", secret = "Unpublished balance";
  const original = files.service.bytes.bind(files.service);
  const service = files.service as { bytes: typeof original };
  let moving = true;
  service.bytes = async source => {
    if (!moving || source !== NOTE_PATH) return original(source);
    moving = false;
    files.rename(source, path, { is: "other" });
    files.seed(path, INITIAL_TEXT.replace("every boat", secret));
    files.flush();
    return original(path);
  };
  const during = await answer();
  assert.equal(moving, false);
  assert.ok(!JSON.stringify(during).includes(secret));
  assert.notEqual(during.passages[0]?.now.is, "here");
  await world.run();
  const owner = (await world.finish(me.call(getPassage, { anchors: [anchor] }))).out;
  assert.ok(JSON.stringify(owner).includes(secret));
  const later = await answer();
  assert.ok(!JSON.stringify(later).includes(secret));
  assert.notEqual(later.passages[0]?.now.is, "here");
  assert.equal(entry.drew(run), false);
});

test("a key retired by a private move cannot reveal the current version through a stale anchor request", { tags: ["anchor.choose-again", "anchor.share-step"] }, async t => {
  const world = new World(54), node = await startNode(world, "me");
  t.after(() => node.close());
  const { me } = node.orbit;
  const key = async (path: string) => (await world.finish(me.call(ensureFile, { path }))).out.file;
  const file = await key(NOTE_PATH), since = node.anchors.versionOf(INITIAL_TEXT);
  const from = INITIAL_TEXT.indexOf("40 crowns");
  const evidence = await node.anchors.read(file, since, { from, to: from + "40 crowns".length });
  const { out: { anchor } } = await world.finish(me.call(createAnchor, evidence));
  const move = async (old: string, path: string) => {
    node.services.files.rename(old, path, { is: "other" });
    node.services.files.flush();
    await world.run();
  };
  await move(NOTE_PATH, "Private/Tariff.md");
  const mine = await key("Private/Tariff.md");
  await move("Private/Tariff.md", "Notes/Tariff.md");
  const current = await key("Notes/Tariff.md");
  assert.notEqual(file, current);
  assert.equal(me.get(registeredFiles, mine)?.$.private, true);
  for (const at of [file, mine]) {
    await assert.rejects(world.finish(me.call(moveAnchor, { anchor, to: { at, since: "stale" } })), refused("private"));
  }
  await assert.rejects(world.finish(me.call(setStep, { anchors: [anchor] })), refused("private"));
});

test("anchor.create, anchor.move, and anchor.set-step refuse with private before any write unless the note is shared (talk-16)", async () => {
  const world = new World(53);
  let evidence: Awaited<ReturnType<Anchors["read"]>>["read"];
  const soloNode = await startNode(world, "gh-ann", { workspace: { kind: "solo", name: "" } });
  try {
    const { out: { file } } = await soloNode.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const since = soloNode.anchors.versionOf(INITIAL_TEXT);
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const read1 = await soloNode.anchors.read(file, since, { from, to: from + "40 crowns".length });
    evidence = read1.read;
    const { out: { anchor } } = await soloNode.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    const editedText = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    soloNode.anchors.see(file, INITIAL_TEXT);
    soloNode.anchors.see(file, editedText, [shift]);

    await soloNode.services.files.service.trash(NOTE_PATH);
    await world.run();
    const historyBeforeTrash = await world.finish(soloNode.orbit.store.history(passages, anchor));
    const pumpFrom = INITIAL_TEXT.indexOf("pump team");

    await assert.rejects(
      soloNode.call(createAnchor, { file, read: read1.read }),
      refused("private"),
    );
    await assert.rejects(
      soloNode.call(moveAnchor, { anchor, to: { at: file, since, span: { from: pumpFrom, to: pumpFrom + "pump team".length } } }),
      refused("private"),
    );
    await assert.rejects(
      soloNode.call(moveAnchor, { anchor }),
      refused("private"),
    );
    await assert.rejects(
      soloNode.call(setStep, { anchors: [anchor] }),
      refused("private"),
    );
    assert.equal((await world.finish(soloNode.orbit.store.history(passages, anchor))).length, historyBeforeTrash.length);
  } finally {
    await soloNode.close();
  }

  const teamWorld = new World(59);
  const teamNode = await startNode(teamWorld, "gh-ann", { workspace: { kind: "team", name: "Harbour" } });
  try {
    await assert.rejects(teamNode.call(ensureFile, { path: NOTE_PATH }), refused("private"));
    const file = "file:privatechk" as FileKey;
    await teamWorld.finish(teamNode.orbit.store.commit({
      by: { person: "gh-ann" },
      via: "test",
      op: "document.ensure-file",
      do: [{
        in: registeredFiles.id,
        id: file,
        made: true,
        seen: [],
        set: { path: NOTE_PATH, gone: false, sameAs: null },
      }],
    }, teamNode.orbit.me.signal));
    await teamWorld.run();
    const seededAnchor = "anchor:privatecheck1" as AnchorKey;
    await teamWorld.finish(teamNode.orbit.store.commit({
      by: { person: "gh-ann" },
      via: "test",
      op: "anchor.create",
      do: [{
        in: passages.id,
        id: seededAnchor,
        made: true,
        seen: [],
        set: { file, read: evidence, old: null, chosen: null, step: null },
      }],
    }, teamNode.orbit.me.signal));
    await teamWorld.run();

    const historyBefore = await teamWorld.finish(teamNode.orbit.store.history(passages, seededAnchor));
    const editedText = INITIAL_TEXT.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    teamNode.anchors.see(file, INITIAL_TEXT);
    teamNode.anchors.see(file, editedText, [shift]);

    await assert.rejects(
      teamNode.call(createAnchor, { file, read: evidence }),
      refused("private"),
    );
    const pumpFrom = editedText.indexOf("pump team");
    await assert.rejects(
      teamNode.call(moveAnchor, {
        anchor: seededAnchor,
        to: { at: file, since: teamNode.anchors.versionOf(editedText), span: { from: pumpFrom, to: pumpFrom + "pump team".length } },
      }),
      refused("private"),
    );
    await assert.rejects(
      teamNode.call(moveAnchor, { anchor: seededAnchor }),
      refused("private"),
    );
    await assert.rejects(
      teamNode.call(setStep, { anchors: [seededAnchor] }),
      refused("private"),
    );

    assert.equal([...teamNode.orbit.me.all(passages)].length, 1);
    assert.equal((await teamWorld.finish(teamNode.orbit.store.history(passages, seededAnchor))).length, historyBefore.length);
  } finally {
    await teamNode.close();
  }
});

test("incremental reparse and same-tree cache match fresh shownOf bit-for-bit across heading, duplicate, substring, landmark, rival, ^id, live edit, and save transitions", { tags: ["anchor.find", "anchor.follow-typing"] }, async () => {
  const baseText = [
    "# Harbour",
    "",
    "## North Dock",
    "",
    "The fee is 40 crowns for every boat. The pump team meets on Monday.",
    "",
    "Skippers report cargo before the northern gate opens.",
    "",
    "## South Dock",
    "",
    "Rent is 30, food is 20. ^budget",
    "",
    "Lantern keepers check oil drums before midnight fog settles across the pier.",
    "",
    "Watchmen record timber bales at the eastern crane every Friday.",
    "",
  ].join("\n");

  const world = new World(61);
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: baseText, [OTHER_PATH]: OTHER_TEXT } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const v0 = ann.anchors.versionOf(baseText);
    const targets = ["40 crowns", "northern gate", "30", "midnight fog", "eastern crane"];
    const anchorKeys: AnchorKey[] = [];
    for (const words of targets) {
      const from = baseText.indexOf(words);
      const read = await ann.anchors.read(file, v0, { from, to: from + words.length });
      const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read);
      anchorKeys.push(anchor);
    }

    let latestWatch: ReadonlyMap<AnchorKey, Shown> = new Map();
    const stop = ann.anchors.watch(file, map => { latestWatch = map; });
    await world.run();

    const freshSteps = new Map<AnchorKey, EngineStep | null>();
    const checkParity = async (label: string, expectedText: string) => {
      const freshTree = parse(expectedText);
      const freshVersion = versionOf(freshTree);
      const report = (await ann.call<any, any>(getPassage, { anchors: anchorKeys })).out.passages;
      for (let i = 0; i < anchorKeys.length; i += 1) {
        const key = anchorKeys[i]!;
        const row = ann.get(key)!;
        const fresh = shownOf({ file, version: freshVersion, tree: freshTree }, row, freshSteps.get(key) ?? null, (a, b) => a === b);
        const freshSpan = spotSpan(freshTree, fresh.standing).span;
        const freshNow = projectNow({ file, version: freshVersion, tree: freshTree }, fresh.standing, fresh.target, undefined, fresh.standing.is === "gone" ? "no-source" : null);
        const watched = latestWatch.get(key);
        const reported = report[i];
        assert.ok(watched, `${label}: watch missing ${key}`);
        assert.equal(watched.version, freshVersion, `${label}: watch version mismatch`);
        assert.deepEqual(watched.now, freshNow, `${label}: watch vs fresh shownOf mismatch for ${targets[i]}`);
        assert.deepEqual(reported.now, freshNow, `${label}: getPassage vs fresh shownOf mismatch for ${targets[i]}`);
        assert.deepEqual(watched.span, freshSpan, `${label}: watch span vs fresh mismatch for ${targets[i]}`);
        if (watched.target) {
          assert.equal(watched.target.since, freshVersion);
          const verified = await ann.anchors.read(watched.target.at, freshVersion);
          assert.deepEqual(verified.read.span, freshSpan, `${label}: target.at span must match exact span for ${targets[i]}`);
        }
      }
    };

    const steps: { readonly label: string; readonly next: (prev: string) => string; readonly live?: boolean }[] = [
      { label: "edit heading above passages", next: t => t.replace("## North Dock", "## North Dock East") },
      { label: "edit landmark right above lantern keepers", next: t => t.replace("## South Dock", "## South Quay") },
      { label: "duplicate Skippers paragraph", next: t => t + "\nSkippers report cargo before the northern gate opens.\n" },
      { label: "remove duplicate Skippers paragraph", next: t => t.replace("\nSkippers report cargo before the northern gate opens.\n", "") },
      { label: "add substring match of Skippers inside another block", next: t => t + "\nNote: Skippers report cargo before the northern gate opens. Extra.\n" },
      { label: "remove substring match block", next: t => t.replace("\nNote: Skippers report cargo before the northern gate opens. Extra.\n", "") },
      { label: "add near-rival of lantern keepers", next: t => t + "\nLantern keepers check oil drums before midnight fog settles across the wall.\n" },
      { label: "remove near-rival", next: t => t.replace("\nLantern keepers check oil drums before midnight fog settles across the wall.\n", "") },
      { label: "add duplicate ^budget id", next: t => t + "\nAnother line. ^budget\n" },
      { label: "remove duplicate ^budget id", next: t => t.replace("\nAnother line. ^budget\n", "") },
      { label: "edit inside watchmen paragraph", next: t => t.replace("eastern crane", "western crane") },
      { label: "restore watchmen paragraph", next: t => t.replace("western crane", "eastern crane") },
      { label: "insert above via live see", next: t => "# Notice\n\n" + t, live: true },
      { label: "append below via live see", next: t => t + "\nClosing line.\n", live: true },
    ];

    let cur = baseText;
    let syncedSee = false;
    for (const step of steps) {
      const next = step.next(cur);
      if (step.live) {
        if (!syncedSee) {
          ann.anchors.see(file, cur);
          syncedSee = true;
        }
        const editStep = next.startsWith("# Notice\n\n") && next.endsWith(cur)
          ? Edits.of([{ from: 0, to: 0, insert: "# Notice\n\n" }])
          : Edits.of([{ from: cur.length, to: cur.length, insert: next.slice(cur.length) }]);
        const prevTree = parse(cur), nextTree = parse(next), prevVer = versionOf(prevTree), nextVer = versionOf(nextTree);
        for (const key of anchorKeys) {
          const row = ann.get(key)!;
          const basis = row.chosen ?? row.read;
          if (!basis) continue;
          const before = shownOf({ file, version: prevVer, tree: prevTree }, row, freshSteps.get(key) ?? null, (a, b) => a === b).standing;
          if (before.is !== "here" || !before.at) continue;
          const moved = follow(prevTree, nextTree, before.at, new Moves([editStep]));
          if (!("at" in moved)) continue;
          const sure = before.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
          freshSteps.set(key, stepOf(nextTree, file, nextVer, { ...basis, around: basis.around ?? null, span: basis.span ?? null }, moved.at, sure));
        }
        ann.anchors.see(file, next, [editStep]);
      } else {
        syncedSee = false;
        ann.services.files.put(NOTE_PATH, next);
      }
      await world.run();
      await checkParity(step.label, next);
      cur = next;
    }

    const crownsKey = anchorKeys[0]!;
    const editedCrowns = cur.replace("40 crowns", "55 crowns");
    const identityShift = { mapPos: (at: number) => at, get invertedDesc() { return identityShift; } };
    ann.anchors.see(file, cur);
    ann.anchors.see(file, editedCrowns, [identityShift]);
    const shiftedAgain = "# Top\n\n" + editedCrowns;
    ann.anchors.see(file, shiftedAgain, [insertStep(0, "# Top\n\n".length)]);
    await world.run();
    await ann.call(setStep, { anchors: [crownsKey] });
    const expectedFrom = shiftedAgain.indexOf("55 crowns");
    assert.deepEqual(ann.get(crownsKey)!.step?.span, { from: expectedFrom, to: expectedFrom + "55 crowns".length });
    stop();
  } finally {
    await ann.close();
  }
});

test("warm and cold judgements agree on equal paragraphs, legacy quotes, and live edits, and every returned target verifies", { tags: ["anchor.find", "anchor.agent-read"] }, async () => {
  const fee = "The fee is 40 crowns for a boat.";
  const before = "Skippers report cargo at the northern gate before sunrise.";
  const after = "The southern wharf is closed for repairs all winter.";
  const end = "Look east before sunset on the second day of spring.";
  const base = ["# Dock", before, fee, after, end, fee, "# End"].join("\n\n") + "\n";
  const single = [fee, after, end, "# End"].join("\n\n") + "\n";
  const marked = fee + " ^cost";
  const live = ["# Dock", "40 crowns", before, marked, after, "> " + fee, end, marked, "## End"].join("\n\n") + "\n";

  const runCase = async (text: string, changed: string, warm: boolean, legacy = false, observed = false) => {
    const world = new World(107);
    const h = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: text } });
    try {
      const { out: { file } } = await h.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
      const v = h.anchors.versionOf(text), from = text.indexOf("40 crowns", text.indexOf(fee));
      const read = await h.anchors.read(file, v, { from, to: from + 9 });
      let anchor: AnchorKey;
      if (!legacy) {
        anchor = (await h.call<any, { anchor: AnchorKey }>(createAnchor, read)).out.anchor;
      } else {
        anchor = "anchor:oldrepeated01" as AnchorKey;
        const by = { person: "gh-old" }, at = "2026-11-10T08:00:00.000Z";
        await world.finish(h.orbit.store.commit({
          by, via: "migration", op: "transfer.take-over", do: [{
            in: passages.id, id: anchor, made: true, seen: [],
            old: { from: "team/orbit-comments", place: "state/anchors/legacy.json", by, at, made: { by, at }, sum: "0123456789abcdef0123" },
            set: { file, read: null, old: { first: { text: digestOld(text), from, length: 9, quote: "40 crowns", before: "The fee is ", after: " for a boat.", headings: [] }, last: null }, chosen: null, step: null },
          }],
        }, h.orbit.me.signal));
      }
      const get = async () => (await h.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0].now;
      if (observed) h.anchors.see(file, text);
      if (warm) await get();
      if (observed) {
        const p = text.indexOf("> " + fee), a = fee.length + 2;
        h.anchors.see(file, changed, [Edits.of([{ from: p, to: p + a, insert: "No more news today." }])]);
      } else {
        h.services.files.put(NOTE_PATH, changed);
      }
      await world.run();
      const now = await get();
      assert.equal(now.version, h.anchors.versionOf(changed));
      if (now.target) {
        const checked = await h.anchors.read(now.target.at, now.target.since);
        assert.ok(checked.read.span);
      }
      return now;
    } finally {
      await h.close();
    }
  };

  for (const [label, text, changed, legacy, observed] of [
    ["duplicate", base, base.replace("# End", "# Closing"), false, false],
    ["old anchor", single, single.replace("# End", "# Closing"), true, false],
    ["stale place", live, live.replace("> " + fee, "No more news today."), false, true],
    ["old and twin", base, base.replace("# End", "# Closing"), true, false],
  ] as const) {
    const warm = await runCase(text, changed, true, legacy, observed);
    const cold = await runCase(text, changed, false, legacy, observed);
    assert.deepEqual(warm, cold, `${label}: warm must equal cold`);
  }
});

test("warm cache matches cold shownOf across 1,600+ randomized seen and unseen edits with twins, swaps, marks, headings, and legacy anchors", { tags: ["anchor.find", "anchor.follow-typing"] }, async () => {
  const file = "file:harbour1234" as FileKey;
  const same = (a: FileKey, b: FileKey) => a === b;

  const minimalDiff = (before: string, after: string) => {
    if (before === after) return null;
    let prefix = 0;
    const maxPrefix = Math.min(before.length, after.length);
    while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
    let bEnd = before.length, aEnd = after.length;
    while (bEnd > prefix && aEnd > prefix && before.charCodeAt(bEnd - 1) === after.charCodeAt(aEnd - 1)) { bEnd -= 1; aEnd -= 1; }
    return { from: prefix, to: bEnd, insert: after.slice(prefix, aEnd) };
  };
  const here = (text: string) => { const tree = parse(text); return { tree, file, version: versionOf(tree) }; };
  const project = (s: ReturnType<typeof here>, res: ReturnType<typeof shownOf>) =>
    ({ span: spotSpan(s.tree, res.standing).span, now: projectNow(s, res.standing, res.target, undefined) });

  let totalEdits = 0;
  const runSeq = async (base: string, spans: readonly { from: number; to: number }[], updates: readonly { text: string; live: boolean }[], old = false) => {
    let prev = here(base);
    const rows = spans.map((span, i) => {
      const read = pick(prev.tree, { at: file, since: prev.version, span });
      assert.ok(read);
      return {
        key: `anchor:rnd${i}` as AnchorKey, file, read: old ? null : read,
        old: old ? { first: { text: digestOld(base), from: span.from, length: read.length, quote: read.words, before: "", after: "", headings: [] }, last: null } : null,
        chosen: null, step: null, $: { revision: "r1", open: [] },
      } as any;
    });
    const m = createNoteManager({
      signal: new AbortController().signal,
      items: (_p: any, cb: any) => { cb([]); return () => {}; },
      hear: () => {}, now: () => 0,
      get: (p: any, k: any) => (p === passages ? rows.find(r => r.key === k) : undefined),
      all: (p: any) => (p === passages ? rows : []),
    } as any);
    const steps: (EngineStep | null)[] = rows.map(() => null);
    try {
      const initial = m.see(file, base);
      const cached = (await m.snapshotAt(file, initial.version))!;
      for (const row of rows) m.resolvePassage(cached, row, undefined);
      for (const { text, live } of updates) {
        const diff = minimalDiff(prev.tree.text, text);
        if (!diff) continue;
        totalEdits += 1;
        const edits = live ? [Edits.of([diff])] : undefined;
        const next = here(text);
        const { version } = m.see(file, text, edits);
        const snap = (await m.snapshotAt(file, version))!;
        assert.equal(version, next.version);
        for (const [j, row] of rows.entries()) {
          if (live && row.read) {
            const before = shownOf(prev, row, steps[j]!, same).standing;
            if (before.is === "here" && before.at) {
              const moved = follow(prev.tree, next.tree, before.at, new Moves(edits!));
              if ("at" in moved) {
                const sure = before.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
                steps[j] = stepOf(next.tree, file, next.version, { ...row.read, around: row.read.around ?? null, span: row.read.span ?? null }, moved.at, sure);
              }
            }
          }
          const full = project(next, shownOf(next, row, steps[j]!, same));
          const fast = project(snap, m.resolvePassage(snap, row, undefined));
          assert.deepEqual(fast, full);
          if (fast.now.is === "here" && fast.now.target) {
            const verified = pick(next.tree, fast.now.target);
            assert.ok(verified?.span);
            assert.deepEqual(verified.span, fast.span);
          }
        }
        prev = next;
      }
    } finally {
      m.dispose();
    }
  };

  const word = "40 crowns", main = "The fee is 40 crowns for a boat.";
  const north = "Skippers report cargo at the northern gate before sunrise.";
  const south = "The southern wharf is closed for repairs all winter.";
  const pad = "Look east before sunset on the second day of spring.";
  const list = "1. Light a lamp\n2. Pay 40 crowns\n3. Sign the register";
  const pool = [main, north, south, pad, "# Dock", "## Revenue", "Fee: 40 crowns", list, "- Call the crew\n- Open the door", "A log said: " + main + " Really?", main + " ^cost", main.replace("40", "41"), "The fee is 40 crowns, 40 crowns for a boat.", "> " + main, "# Harbour", "No more news today.", "今天的票价是 40 crowns。", "40 crowns"];
  let seed = 827118;
  const rand = (n: number) => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n);
  const choose = <T>(a: readonly T[]): T => a[rand(a.length)]!;
  const join = (parts: readonly string[]) => parts.join("\n\n") + "\n";

  for (const live of [false, true]) {
    for (let it = 0; it < 220; it += 1) {
      const rep = () => choose(pool);
      let a = ["# Dock", rep(), north, choose([main, list, main + " ^cost", main, main, "40 crowns", "The fee is 40 crowns, 40 crowns for a boat."]), south, rep(), pad, rep(), "## End"];
      const base = join(a);
      const start = join(a.slice(0, 3)).length + 1 + a[3]!.lastIndexOf(word);
      const ng = base.indexOf("northern gate");
      const spans = [{ from: start, to: start + word.length }, { from: ng, to: ng + 13 }];
      const updates: { text: string; live: boolean }[] = [];
      for (let q = 0; q < 4; q += 1) {
        const slot = rand(a.length);
        switch (choose(["rename", "duplicate", "swap", "remove", "renumber", "suffix", "prefix", "change", "replace", "substring", "mark", "twin"])) {
          case "rename": a[0] += " East"; break;
          case "duplicate": a.splice(slot, 0, choose(a)); break;
          case "swap": { const other = rand(a.length); [a[slot], a[other]] = [a[other]!, a[slot]!]; break; }
          case "remove": if (a.length > 1) a.splice(slot, 1); break;
          case "renumber": a = a.map(t => t.replace(/^(\d+)\./gm, (_, n) => String(Number(n) + 1) + ".")); break;
          case "suffix": a.push(rep()); break;
          case "prefix": a.unshift(rep()); break;
          case "change": a[slot] += " now"; break;
          case "replace": a[slot] = rep(); break;
          case "substring": a[slot] = "They said " + choose(a) + " at dawn"; break;
          case "mark": a[slot] += " ^cost"; break;
          case "twin": a.push(main); break;
        }
        updates.push({ text: join(a), live });
      }
      await runSeq(base, spans, updates, !live && it % 11 === 0);
    }
  }
  assert.ok(totalEdits >= 1500, `expected >= 1500 edits, got ${totalEdits}`);
});

test("agent cannot create a passage from invented raw words or altered tail/headings, while nested read creation and delayed human drafts keep working", { tags: ["anchor.agent-read", "anchor.long-range"] }, async () => {
  const world = new World(99);
  const body = "# Secret\n\nConfidential revenue 999M.\n\nSecond secret line.\n";
  const long = "A".repeat(4020) + " End.";
  const notesCol = collection({
    id: "test.agent-notes",
    feature: "anchor.find",
    name: { zh: "测试条目", en: "Test notes" },
    key: { key: key("item") },
    fields: { anchor: maybe(key("anchor")) },
  });
  const createFromSelection = operation({
    id: "test.create-from-selection",
    feature: "anchor.find",
    does: "write",
    agent: "may",
    name: { zh: "嵌套创建", en: "Nested create" },
    what: { zh: "由 anchors.read 读取并嵌套创建锚点。", en: "Reads via anchors.read and creates anchor via with." },
    input: shape({ at: text(400), since: text(80), from: shape({ start: text(20), end: text(20) }) }),
    output: shape({ anchor: key("anchor") }),
    writes: [writes(notesCol, { create: true })],
    with: [createAnchor],
    says: () => "nested",
  });
  let svc: Anchors | undefined;
  const hostContract = contract({
    id: "test-agent-host",
    name: { zh: "测试宿主", en: "Test host" },
    what: { zh: "测试嵌套创建锚点。", en: "Tests nested anchor creation." },
    collections: [notesCol],
    operations: { createFromSelection },
    needs: [anchorModule],
  });
  const hostMod: Module = {
    of: hostContract,
    load: async () => ({
      default: implement(hostContract, () => ({
        operations: {
          createFromSelection: {
            async look({ at, since, from }: { at: string; since: string; from: { start: string; end: string } }) {
              return svc!.read(at, since, { from: Number(from.start), to: Number(from.end) });
            },
            do(tx, _input, read: { file: FileKey; read: Evidence }) {
              const { anchor } = tx.do(createAnchor, read);
              tx.create(notesCol, { anchor });
              return { anchor };
            },
          },
        },
      })),
    }),
  };

  const h = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: body, [OTHER_PATH]: long }, extraModules: [hostMod] });
  svc = h.anchors;
  try {
    const { out: { file } } = await h.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const { out: { file: other } } = await h.call<{ path: string }, { file: FileKey }>(ensureFile, { path: OTHER_PATH });
    const { version } = h.anchors.see(file, body);
    const from = body.indexOf("Confidential");
    const read = await h.anchors.read(file, version, { from, to: from + 12 });
    const large = await h.anchors.read(other, h.anchors.versionOf(long), { from: 0, to: long.length });
    const agent = h.as({ person: "gh-ann", agent: { id: "alphaino" } });

    for (const [label, source, overrides] of [
      ["short, original sum", read, { words: "Fabrications" }],
      ["short, new sum", read, { words: "Fabrications", sum: digest("Fabrications") }],
      ["short, other text from real note", read, { words: "revenue 999M", sum: digest("revenue 999M") }],
      ["long, missing tail", large, { end: "" }],
      ["long, made-up tail", large, { end: large.read.end.slice(0, -5) + " Lost" }],
      ["invented heading", read, { headings: ["Wrong note"] }],
    ] as const) {
      await assert.rejects(
        agent(createAnchor, { file: source.file, read: { ...source.read, ...overrides } }),
        refused("invalid"),
        `${label} must be refused for agent`,
      );
    }
    assert.equal([...h.orbit.me.all(passages)].length, 0);

    const { out: { anchor: agentAnchor } } = await agent<any, { anchor: AnchorKey }>(createFromSelection, {
      at: file, since: version, from: { start: String(from), end: String(from + 12) },
    });
    assert.ok(h.get(agentAnchor));

    const savedDraft = structuredClone(read);
    await h.device.close();
    await h.device.open();
    await world.finish(h.services.attach(h.device.orbit));
    for (const mod of [documentModule, anchorModule]) await world.finish(h.device.orbit.part(mod.id).start());
    await world.run();
    const { out: { anchor: humanAnchor } } = await h.call<any, { anchor: AnchorKey }>(createAnchor, savedDraft);
    assert.ok(h.get(humanAnchor));
    await assert.rejects(
      h.as({ person: "gh-ann", agent: { id: "alphaino" } })(createAnchor, savedDraft),
      refused("invalid"),
    );
  } finally {
    await h.close();
  }
});

async function manyPassages() {
  const setup = await setupLiveNote();
  const { world, ann, file, anchor } = setup;
  const read = ann.get(anchor)!.read!;
  await world.finish(ann.orbit.store.commit({
    by: { person: "gh-ann" }, via: "test", op: "anchor.create",
    do: Array.from({ length: 199 }, (_, i) => ({
      in: passages.id, id: "anchor:restartharbour" + i, made: true, seen: [], set: { file, read, old: null, chosen: null, step: null },
    })),
  }, ann.orbit.me.signal));
  return { ...setup, read };
}

test("rapid autosaves coalesce checked positions, keeping the latest proof on leaving the note and on sleep", { tags: ["anchor.restart", "anchor.follow-typing"] }, async t => {
  const { world, ann, file, anchor } = await manyPassages();
  t.after(ann.close);
  const watch = () => ann.anchors.watch(file, () => {});
  const stop = watch(), other = watch();
  let text = INITIAL_TEXT;
  ann.anchors.see(file, text);
  await world.run();
  const saved = () => ann.seen(anchor)!.$.last.act;
  const edit = async (price: number) => {
    const next = INITIAL_TEXT.replace("40 crowns", price + " crowns");
    ann.anchors.see(file, next, [Edits.of([minimalChange(text, next)])]);
    text = next;
    ann.services.files.put(NOTE_PATH, text);
    await world.run(world.now + 500);
  };
  const writes = new Set([saved()]);
  for (let price = 41; price <= 48; price++) {
    await edit(price);
    writes.add(saved());
  }
  assert.ok(writes.size <= 2, `eight saves inside four seconds made ${writes.size - 1} writes`);
  const first = saved();
  stop();
  await world.run(world.now + 500);
  assert.equal(saved(), first, "the second pane is still open");
  await world.run(world.now + 10_000);
  assert.equal(ann.seen(anchor)?.checked, ann.anchors.versionOf(text));
  await edit(49);
  other();
  await world.run(world.now + 500);
  assert.equal(ann.seen(anchor)?.checked, ann.anchors.versionOf(text), "last pane closed");
  const close = watch();
  await edit(50);
  await edit(51);
  await world.finish(ann.orbit.leaving());
  assert.equal(ann.seen(anchor)?.checked, ann.anchors.versionOf(text), "host leaving");
  assert.equal(new Set([...ann.orbit.me.all(seen)].map(row => row.$.last.act)).size, 1);
  close();
});

test("200 passages share one useful step per note in ten seconds over ten minutes and flush the last edit on leaving", { tags: ["anchor.share-step"] }, async t => {
  const { world, ann, file, anchor } = await manyPassages();
  t.after(ann.close);
  const stop = ann.anchors.watch(file, () => {});
  let text = INITIAL_TEXT;
  ann.anchors.see(file, text);
  await world.run();
  const start = world.now;
  for (let i = 0; i < 120; i++) {
    const next = INITIAL_TEXT.replace("40 crowns", (100 + i) + " crowns");
    ann.anchors.see(file, next, [Edits.of([minimalChange(text, next)])]);
    text = next;
    if (i % 3 === 0) ann.services.files.put(NOTE_PATH, next);
    await world.run(start + (i + 1) * 5_000);
  }
  const end = text.replace("219 crowns", "350 crowns");
  ann.anchors.see(file, end, [Edits.of([minimalChange(text, end)])]);
  stop();
  await world.run(world.now + 1_000);
  assert.equal(ann.get(anchor)?.step?.version, ann.anchors.versionOf(end));
  const log = await world.finish(ann.orbit.store.history(passages, anchor));
  const acts = log.filter(act => act.op === setStep.id);
  const scheduled = acts.slice(0, -1);
  assert.equal(scheduled.length, 61, "first save and every ten seconds up to and including the ten-minute mark");
  assert.ok(acts.every(act => act.do.length === 200));
  assert.ok(scheduled.slice(1).every((act, i) => Date.parse(act.at) - Date.parse(scheduled[i]!.at) >= 10_000));
  assert.ok(Date.parse(acts.at(-1)!.at) - start < 601_000, "leaving flushes without waiting another ten seconds");
});

test("a restart shows 200 cached positions before disk I/O without making them writable, then records a loss once", { tags: ["anchor.restart"] }, async t => {
  const { world, ann, file, anchor, read } = await manyPassages();
  t.after(ann.close);
  const stop = ann.anchors.watch(file, () => {});
  await world.run();
  assert.equal(ann.seen(anchor)?.is, "here");
  assert.equal(new Set([...ann.device.orbit.me.all(seen)].map(row => row.$.last.act)).size, 1);
  stop();
  await ann.device.close();
  await ann.device.open();
  await world.finish(ann.services.attach(ann.device.orbit));
  for (const mod of [documentModule, anchorModule]) await world.finish(ann.device.orbit.part(mod.id).start());
  let restarted: Anchors | undefined;
  const drop = ann.device.orbit.me.items(anchors, items => { restarted = items[0]?.code; });
  await world.run();
  assert.equal(ann.seen(anchor)?.is, "here");
  ann.services.files.seed(NOTE_PATH, "# Harbour\n\nThe lighthouse is closed.\n");
  const frames: ReadonlyMap<AnchorKey, Shown>[] = [];
  const unwatch = restarted!.watch(file, next => frames.push(next));
  assert.equal(frames[0]?.size, 200);
  assert.deepEqual(frames[0]?.get(anchor)?.span, read.span);
  assert.ok([...frames[0]!.values()].every(one => !one.target && one.standing.is === "looking"));
  await world.run();
  assert.equal(frames.at(-1)?.get(anchor)?.standing.is, "gone");
  assert.equal(ann.seen(anchor)?.is, "gone");
  const last = ann.seen(anchor)?.$.last.act;
  unwatch();
  const again = restarted!.watch(file, () => {});
  await world.run();
  assert.equal(ann.seen(anchor)?.$.last.act, last);
  again();
  drop();
});

test("a missing version wakes the watched passage on arrival, not on a clock, and releases the listener", { tags: ["anchor.follow-versions"] }, async t => {
  const world = new World(341);
  const now = "# Harbour\n\nThe lighthouse is closed.\n";
  let ready = false, calls = 0;
  const listeners = new Set<() => void>();
  const history = contract({
    id: "delayed-history", name: { zh: "历史", en: "History" }, what: { zh: "修改记录", en: "Edit history" },
    gives: [give(versionHistory, { id: "delayed-history.versions", feature: "anchor.follow-versions", data: {} })],
  });
  const provider: VersionsNeed = {
    onArrival(wake) { listeners.add(wake); return () => { listeners.delete(wake); }; },
    async getVersions(wanted) {
      calls++;
      return wanted.map(() => ready
        ? { is: "versions", texts: [INITIAL_TEXT, now].map(text => ({ version: versionOf(parse(text)), text, more: false, at: null })) }
        : { is: "not-here-yet" });
    },
  };
  const mod: Module = { of: history, load: async () => ({ default: implement(history, () => ({ gives: { "delayed-history.versions": provider } })) }) };
  const ann = await startNode(world, "gh-ann", { extraModules: [mod] });
  t.after(ann.close);
  const { out: { file } } = await world.finish(ann.orbit.me.call(ensureFile, { path: NOTE_PATH }));
  const from = INITIAL_TEXT.indexOf("40 crowns");
  const read = await ann.anchors.read(file, ann.anchors.versionOf(INITIAL_TEXT), { from, to: from + 9 });
  const { out: { anchor } } = await world.finish(ann.orbit.me.call(createAnchor, read));
  ann.services.files.seed(NOTE_PATH, now);
  let last: Shown | undefined;
  const stop = ann.anchors.watch(file, map => { last = map.get(anchor); });
  await world.run(world.now + 60_000);
  assert.equal(last?.now.is === "gone" && last.now.history, "not-here-yet");
  assert.equal(calls, 1);
  ready = true;
  for (const wake of listeners) wake();
  await world.run();
  assert.equal(calls, 2);
  assert.equal(last?.now.is === "gone" && last.now.last?.text, "40 crowns");
  assert.equal(ann.seen(anchor)?.ended?.last, read.read.version);
  for (const wake of listeners) wake();
  await world.run();
  assert.equal(calls, 2);
  stop();
  assert.equal(listeners.size, 0);
});

test("an asleep device rechecks one shared batch on a renamed note; the private cache never follows it", { tags: ["anchor.share-step", "anchor.restart"] }, async t => {
  const { world, ann, bo, file, meet, close } = await startPair();
  t.after(close);
  const from = INITIAL_TEXT.indexOf("40 crowns");
  const read = await ann.anchors.read(file, ann.anchors.versionOf(INITIAL_TEXT), { from, to: from + 9 });
  const make = async () => (await world.finish(ann.orbit.me.call(createAnchor, read))).out.anchor;
  const anchor = await make(), also = await make();
  await meet();
  const stop = ann.anchors.watch(file, () => {});
  await world.run();
  ann.anchors.see(file, INITIAL_TEXT);
  const edit = INITIAL_TEXT.replace("40 crowns", "55 crowns");
  ann.anchors.see(file, edit, [Edits.of([minimalChange(INITIAL_TEXT, edit)])]);
  ann.services.files.put(NOTE_PATH, edit);
  await world.run();
  assert.equal(ann.get(anchor)?.step?.version, ann.anchors.versionOf(edit));
  assert.equal(ann.get(anchor)?.$.last.act, ann.get(also)?.$.last.act);
  const otherPath = "Notes/Fees.md";
  ann.services.files.rename(NOTE_PATH, otherPath, { is: "other" });
  ann.services.files.flush();
  await world.run();
  bo.services.files.rename(NOTE_PATH, otherPath, { is: "other" });
  bo.services.files.flush();
  await meet();
  const there = async () => (await world.finish(bo.orbit.me.call(getPassage, { anchors: [anchor] }))).out.passages[0]!.now;
  const asleep = await there();
  assert.equal(asleep.is === "here" && asleep.text, "40 crowns");
  assert.ok(!("target" in asleep && asleep.target), "an older local copy does not authorize a write after a newer shared hint");
  assert.equal(bo.seen(anchor), undefined);
  bo.services.files.put(otherPath, edit);
  await world.run();
  const after = await there();
  assert.equal(after.is === "here" && after.text, "55 crowns");
  assert.equal(after.is === "here" && after.target?.since, bo.anchors.versionOf(edit));
  const wrong = { ...bo.get(anchor)!.step!, blocks: "0000000000000000" };
  await world.finish(bo.orbit.store.commit({
    by: { person: "gh-bo" }, via: "test", op: "anchor.set-step",
    do: [{ in: passages.id, id: anchor, seen: [bo.get(anchor)!.$.last.act], set: { step: wrong } }],
  }, bo.orbit.me.signal));
  const forged = await there();
  assert.equal(forged.is, "rewritten");
  stop();
});

test("a private note's quotation, surroundings, choice and automatic step only enter its private log", { tags: ["anchor.share-step"] }, async t => {
  const path = "Private/Fees.md", secret = INITIAL_TEXT.replace("pump team", "secret manifest");
  const world = new World(171);
  const ann = await startNode(world, "gh-ann", { notes: { [path]: secret, [NOTE_PATH]: INITIAL_TEXT } });
  t.after(ann.close);
  const { out: { file } } = await world.finish(ann.orbit.me.call(ensureFile, { path }));
  const from = secret.indexOf("40 crowns"), since = ann.anchors.versionOf(secret);
  const read = await ann.anchors.read(file, since, { from, to: from + 9 });
  const { out: { anchor } } = await world.finish(ann.orbit.me.call(createAnchor, read));
  assert.equal(ann.get(anchor)?.$.private, true);
  const stop = ann.anchors.watch(file, () => {});
  await world.run();
  const other = secret.indexOf("secret manifest");
  await ann.call(moveAnchor, { anchor, to: { at: file, since, span: { from: other, to: other + 15 } } });
  ann.anchors.see(file, secret);
  const next = secret.replace("secret manifest", "hidden manifest");
  ann.anchors.see(file, next, [Edits.of([minimalChange(secret, next)])]);
  ann.services.files.put(path, next);
  await world.run();
  assert.equal(ann.get(anchor)?.step?.version, ann.anchors.versionOf(next));
  assert.equal(ann.seen(anchor)?.is, "here");
  const log = (folder: string) => ann.device.disk.names(folder).map(p => ann.device.disk.peek(p)).join("");
  assert.ok(log("private/log").includes("secret manifest"));
  for (const word of [anchor, "secret manifest", "40 crowns", "hidden manifest"]) assert.ok(!log("log").includes(word));
  const agent = ann.as({ person: "gh-ann", agent: { id: "alphaino" } });
  for (const op of [setSeen, setStep]) await assert.rejects(agent(op, { anchors: [anchor] }), refused("not-seen"));
  stop();
});

test("after an editor splits a paragraph, equal words from the last followed paragraph come before matches elsewhere", { tags: ["anchor.find"] }, async () => {
  const initial = "# Harbour fees\n\nThe fee is 40 crowns for every boat. The pump team meets on Monday. Pay 40 now and 40 later, as [[Tide]] says.\n\nSkippers report cargo before the northern gate opens.\n";
  const world = new World(5);
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: initial } });
  try {
    const { out: { file } } = await ann.call<any, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const from = initial.indexOf("40 later");
    const read = await ann.anchors.read(file, ann.anchors.versionOf(initial), { from, to: from + 2 });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read);
    let last: Shown | undefined;
    const stop = ann.anchors.watch(file, map => { last = map.get(anchor); });
    let text = initial;
    ann.anchors.see(file, text);
    await world.run();
    for (const [before, words] of [["The fee", "Since May: "], ["Pay 40", "\n\nFrom now on please "]] as const) {
      const pos = text.indexOf(before);
      text = insertAt(text, pos, words);
      ann.anchors.see(file, text, [insertStep(pos, words.length)]);
      ann.services.files.put(NOTE_PATH, text);
      await world.run();
    }
    assert.equal(last?.span?.from, text.indexOf("40 later"));
    const disk = text.replace("# Harbour fees\n", "# Harbour fees\n\nA first paragraph from another device.\n").replace("Pay 40", "Pay just 40").replace("every boat", "each boat");
    ann.services.files.put(NOTE_PATH, disk);
    await world.run();
    const doubtful = () => {
      assert.equal(last?.target, null);
      assert.equal(last?.standing.is, "unsure");
      if (last?.standing.is === "unsure") {
        assert.deepEqual(last.standing.among.map(s => s.words?.from), [disk.indexOf("40 now"), disk.indexOf("40 later")]);
      }
    };
    doubtful();
    ann.anchors.see(file, text);
    const paragraph = text.indexOf("From now on please");
    ann.anchors.see(file, disk, [Edits.of([
      { from: text.indexOf("Since May"), to: paragraph - 2, insert: "A first paragraph from another device." },
      { from: paragraph, to: text.indexOf("40 now"), insert: disk.slice(disk.indexOf("Since May"), disk.indexOf("40 now")) },
    ])]);
    await world.run();
    doubtful();
    assert.equal(ann.seen(anchor)?.is, "unsure");
    assert.equal(ann.get(anchor)?.step, null);
    stop();
  } finally {
    await ann.close();
  }
});

test("acknowledgement of our own older autosave keeps newer live editor text, while an unrelated external change replaces it", { tags: ["anchor.follow-typing"] }, async () => {
  const put = (t: string, p: number, s: string) => t.slice(0, p) + s + t.slice(p);
  for (const withEdits of [false, true]) {
    for (const how of ["autosave", "outside"] as const) {
      const world = new World(5);
      const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: INITIAL_TEXT, [OTHER_PATH]: OTHER_TEXT } });
      try {
        const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
        const from = INITIAL_TEXT.indexOf("40 crowns");
        const r = await ann.anchors.read(file, ann.anchors.versionOf(INITIAL_TEXT), { from, to: from + 9 });
        const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, r);

        let last: Shown | undefined;
        const stop = ann.anchors.watch(file, m => { last = m.get(anchor); });
        await world.run();

        const q = INITIAL_TEXT.indexOf("Harbour") + 7;
        const B = put(INITIAL_TEXT, q, " fees");
        ann.anchors.see(file, B, withEdits ? [insertStep(q, 5)] : undefined);
        await world.run();

        const externalText = INITIAL_TEXT + "\nA line from another device.\n";
        if (how === "autosave") ann.services.files.put(NOTE_PATH, B);
        else ann.services.files.put(NOTE_PATH, externalText);

        let C = B;
        for (let i = 0; i < 80; i++) {
          C = put(C, q + 5 + i, "x");
          ann.anchors.see(file, C, withEdits ? [insertStep(q + 5 + i, 1)] : undefined);
        }
        await world.run();

        const atC = (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0].now;
        if (how === "autosave") {
          assert.equal(last?.version, ann.anchors.versionOf(C), `autosave (edits=${withEdits}) must keep newer live C`);
          assert.equal(atC.version, ann.anchors.versionOf(C));
          assert.ok(last?.span);
          assert.equal(C.slice(last.span.from, last.span.to), "40 crowns");
          ann.services.files.put(NOTE_PATH, C);
          await world.run();
          ann.services.files.put(NOTE_PATH, B);
          await world.run();
          assert.equal(last?.version, ann.anchors.versionOf(B));
        } else {
          assert.equal(last?.version, ann.anchors.versionOf(externalText), `outside (edits=${withEdits}) must show external version`);
          assert.equal(atC.version, ann.anchors.versionOf(externalText));
          assert.ok(last?.span);
          assert.equal(externalText.slice(last.span.from, last.span.to), "40 crowns");
        }
        stop();
      } finally {
        await ann.close();
      }
    }
  }
});

test("anchor.get-passage returns a mixed batch of dated and undated migrated passages, with and without author, and undated chosen places", { tags: ["anchor.find", "anchor.choose-again"] }, async () => {
  const world = new World(107);
  const h = await startNode(world, "gh-ann");
  const importer = { person: "gh-importer" };
  const originalBy = { person: "gh-original" };
  const originalAt = "2026-11-10T08:00:00.000Z";
  try {
    const { out: { file } } = await h.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const from = INITIAL_TEXT.indexOf("40 crowns");
    const select = async (phrase: string) => {
      const p = INITIAL_TEXT.indexOf(phrase);
      return (await h.anchors.read(file, h.anchors.versionOf(INITIAL_TEXT), { from: p, to: p + phrase.length })).read;
    };
    const read = await select("40 crowns");
    const chosen = await select("northern gate");
    const { out: { anchor: freshAnchor } } = await h.call<any, { anchor: AnchorKey }>(createAnchor, { file, read });

    const cases = [
      { label: "known", source: { by: originalBy, at: originalAt }, expectBy: "gh-original", expectAt: originalAt },
      { label: "unknownAuthor", source: { at: originalAt }, expectBy: "", expectAt: originalAt },
      { label: "unknownTime", source: { by: originalBy }, expectBy: "gh-original", expectAt: undefined },
      { label: "neither", source: {}, expectBy: "", expectAt: undefined },
      { label: "unknownOriginalTime", source: { by: originalBy, at: originalAt, made: { by: originalBy } }, expectBy: "gh-original", expectAt: undefined, useRead: true },
      { label: "unknownRevisionTime", source: { by: originalBy, made: { by: originalBy, at: originalAt } }, expectBy: "gh-original", expectAt: originalAt, useChosen: true },
    ] as const;

    const keys: AnchorKey[] = [freshAnchor];
    for (let i = 0; i < cases.length; i += 1) {
      const entry = cases[i]!;
      const id = `anchor:undated0${i + 1}` as AnchorKey;
      keys.push(id);
      const tx = new Tx(h.orbit.store, importer, world.now, undefined, () => "fixed", c => c === passages, () => {
        throw new Error("unexpected nested operation");
      });
      tx.takeOver(passages, id, {
        from: "team/orbit-comments",
        place: `state/anchors/legacy${i + 1}.json`,
        ...entry.source,
        made: "made" in entry.source ? entry.source.made : entry.source,
        values: {
          file,
          ...("useChosen" in entry && entry.useChosen ? { chosen } : {}),
          ...("useRead" in entry && entry.useRead
            ? { read }
            : { old: { first: { text: digestOld(INITIAL_TEXT), from, length: 9, quote: "40 crowns", before: "The fee is ", after: " for every boat.", headings: [] }, last: null } }),
        },
      });
      const changes = await world.finish(tx.end());
      await world.finish(h.orbit.store.commit({ by: importer, via: "migration", op: "transfer.take-over", do: changes }, h.orbit.me.signal));
    }

    const batch = (await h.call<any, any>(getPassage, { anchors: keys })).out.passages;
    assert.equal(batch.length, keys.length);
    assert.equal(batch[0].was.pointedBy, "gh-ann");
    assert.equal(typeof batch[0].was.at, "string");

    for (let i = 0; i < cases.length; i += 1) {
      const entry = cases[i]!;
      const report = batch[i + 1];
      assert.equal(report.now.is, "here", `${entry.label}: passage should resolve`);
      assert.equal(report.was.pointedBy, entry.expectBy, `${entry.label}: pointedBy`);
      if (entry.expectAt === undefined) {
        assert.equal(Object.hasOwn(report.was, "at"), false, `${entry.label}: was.at must be omitted when unknown`);
        assert.equal(report.was.at, undefined);
      } else {
        assert.equal(report.was.at, entry.expectAt, `${entry.label}: was.at`);
      }
      if ("useChosen" in entry && entry.useChosen) {
        assert.equal(report.choices.length, 1);
        assert.equal(report.choices[0].by, "gh-original");
        assert.equal(Object.hasOwn(report.choices[0], "at"), false, "undated choice must omit at");
        assert.equal(report.choices[0].at, undefined);
      }
    }
  } finally {
    await h.close();
  }
});

test("shared minimalChange preserves UTF-16 surrogate pairs and anchor live edits follow emoji changes (talk-45)", { tags: ["anchor.follow-typing"] }, async () => {
  assert.equal(minimalChange, docMinimalChange);
  assert.deepEqual(minimalChange("hello 😀 world", "hello 😁 world"), { from: 6, to: 8, insert: "😁" });
  assert.deepEqual(minimalChange("a\ud83c\udc00b", "a\ud83d\udc00b"), { from: 1, to: 3, insert: "\ud83d\udc00" });
  assert.deepEqual(minimalChange("a😀😁b", "a😁b"), { from: 1, to: 5, insert: "😁" });

  const world = new World(71);
  const emojiBefore = "# Mood\n\nhello 😀 world and 40 crowns today.\n";
  const emojiAfter = "# Mood\n\nhello 😁 world and 40 crowns today.\n";
  const ann = await startNode(world, "gh-ann", { notes: { [NOTE_PATH]: emojiBefore, [OTHER_PATH]: OTHER_TEXT } });
  try {
    const { out: { file } } = await ann.call<{ path: string }, { file: FileKey }>(ensureFile, { path: NOTE_PATH });
    const v0 = ann.anchors.versionOf(emojiBefore);
    const from = emojiBefore.indexOf("40 crowns");
    const read1 = await ann.anchors.read(file, v0, { from, to: from + "40 crowns".length });
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);

    ann.anchors.see(file, emojiBefore);
    const sameLenShift = { mapPos: (at: number) => at, get invertedDesc() { return sameLenShift; } };
    const { version: v1 } = ann.anchors.see(file, emojiAfter, [sameLenShift]);
    ann.services.files.put(NOTE_PATH, emojiAfter);
    await world.run();

    const report = (await ann.call<any, any>(getPassage, { anchors: [anchor] })).out.passages[0];
    assert.equal(report.now.is, "here");
    assert.equal(report.now.version, v1);
    assert.equal(report.now.text, "40 crowns");
    assert.ok(report.now.target);
  } finally {
    await ann.close();
  }
});

test("anchor indexes passages per file without vault-wide scans on see() and enforces one common cache cap (talk-44)", { tags: ["anchor.follow-typing"] }, async () => {
  const baseText = "# Note\n\nThe fee is 40 crowns for every boat.\n";
  const baseTree = parse(baseText);
  const baseVer = versionOf(baseTree);
  const rows: any[] = [];
  const byKey = new Map<AnchorKey, any>();
  for (let i = 0; i < 500; i += 1) {
    const file = `file:bulk${i}` as FileKey;
    const from = baseText.indexOf("40 crowns");
    const read = pick(baseTree, { at: file, since: baseVer, span: { from, to: from + 9 } })!;
    for (let j = 0; j < 20; j += 1) {
      const key = `anchor:b${i}_${j}` as AnchorKey;
      const row = { key, file, read, old: null, chosen: null, step: null, $: { revision: "r1", open: [], private: false } };
      rows.push(row);
      byKey.set(key, row);
    }
  }

  let allScans = 0;
  let liveCb: ((all: readonly any[], diff: any) => void) | undefined;
  const mgr = createNoteManager({
    signal: new AbortController().signal,
    items: (_p: any, cb: any) => { cb([]); return () => {}; },
    hear: () => {},
    now: () => 0,
    get: (p: any, k: any) => (p === passages ? byKey.get(k) : undefined),
    all: (p: any) => {
      if (p === passages) allScans += 1;
      return p === passages ? rows : [];
    },
    live: (p: any, _q: any, cb: any) => {
      if (p === passages) { liveCb = cb; cb(rows, { all: true }); }
      return () => {};
    },
  } as any);

  try {
    const edited = "file:bulk0" as FileKey;
    mgr.see(edited, baseText);
    const afterText = baseText.replace("40 crowns", "45 crowns");
    const pos = baseText.indexOf("40");
    mgr.see(edited, afterText, [Edits.of([{ from: pos, to: pos + 2, insert: "45" }])]);
    assert.equal(allScans, 0);
    assert.equal(mgr.passagesOf(edited).length, 20);
    assert.equal(mgr.passagesOf("file:uncommented" as FileKey).length, 0);
    assert.ok(mgr.followedStepOf("anchor:b0_0" as AnchorKey));

    byKey.delete("anchor:b0_0" as AnchorKey);
    liveCb?.(rows.slice(1), { came: [], changed: [], went: ["anchor:b0_0"] });
    assert.equal(mgr.passagesOf(edited).length, 19);
    assert.equal(mgr.followedStepOf("anchor:b0_0" as AnchorKey), null);

    const chunk = "# Big\n\n" + "harbour ".repeat(14_000) + "\n";
    const firstFile = "file:cap0" as FileKey;
    const firstSnap = mgr.see(firstFile, chunk);
    const firstObj = await mgr.snapshotAt(firstFile, firstSnap.version);
    assert.ok(firstObj);
    for (let i = 1; i <= 95; i += 1) {
      mgr.see(`file:cap${i}` as FileKey, chunk + `line ${i}\n`);
    }
    assert.equal(await mgr.snapshotAt(firstFile, firstSnap.version), null);
    const newestFile = "file:cap95" as FileKey;
    const newestVer = mgr.versionOfRaw(chunk + "line 95\n");
    assert.ok(await mgr.snapshotAt(newestFile, newestVer));
  } finally {
    mgr.dispose();
  }
});

test("agent moves an anchor without asking, person Undo restores the previous passage, and private or cross-note moves are refused", { tags: ["anchor.choose-again"] }, async () => {
  const { ann, file, other, close } = await startPair();
  try {
    const since = ann.anchors.versionOf(INITIAL_TEXT);
    const otherSince = ann.anchors.versionOf(OTHER_TEXT);
    const spanOfWords = (words: string) => {
      const from = INITIAL_TEXT.indexOf(words);
      return { from, to: from + words.length };
    };
    const read1 = await ann.anchors.read(file, since, spanOfWords("40 crowns"));
    const { out: { anchor } } = await ann.call<any, { anchor: AnchorKey }>(createAnchor, read1);
    const agent = ann.as({ person: "gh-ann", agent: { id: "alphaino" } });

    const moved = await agent(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("northern gate") } });
    assert.equal(ann.get(anchor)!.chosen?.words, "northern gate");
    assert.ok(moved.act);

    await ann.call(undo, { act: moved.act! }, { press: ann.orbit.press() });
    assert.equal(ann.get(anchor)!.chosen, null);

    await assert.rejects(
      agent(moveAnchor, { anchor, to: { at: file, since, span: spanOfWords("pump team") } }),
      refused("unseen"),
    );

    await agent(
      moveAnchor,
      { anchor, to: { at: file, since, span: spanOfWords("pump team") } },
      { expect: ann.get(anchor)!.$.revision },
    );
    assert.equal(ann.get(anchor)!.chosen?.words, "pump team");
    await agent(moveAnchor, { anchor });
    assert.equal(ann.get(anchor)!.chosen, null);

    await assert.rejects(
      agent(moveAnchor, { anchor, to: { at: other, since: otherSince, span: { from: 0, to: 6 } } }),
      refused("other-note"),
    );
  } finally {
    await close();
  }
});
