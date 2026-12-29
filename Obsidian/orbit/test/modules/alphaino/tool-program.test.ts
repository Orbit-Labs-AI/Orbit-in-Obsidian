import { deepStrictEqual, doesNotMatch, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { answerAskBack, applyProposal, askBacks, dismissProposal, proposals, type Handoff } from "../../../src/contracts/agent.ts";
import { undoRun } from "../../../src/contracts/alphaino.ts";
import { docmodelModule, getBlocks, keepIntent, patchNote } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { plans, toolModule } from "../../../src/contracts/tool.ts";
import { collection, contract, implement, key, operation, Refusal, shape, text, undo, updateSettings, writes, type Key, type Module, type Tx } from "../../../src/kernel/index.ts";
import { drawProposals } from "../../../src/modules/agent/proposals.ts";
import { truncateToolOutput } from "../../../src/modules/alphaino/talk.ts";
import { domHost } from "../../ui/dom-host.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { MODEL, piece } from "./door.ts";
import { Lab } from "./lab.ts";

const NOTE = "Notes/Harbour.md";
const NOTE_TEXT = "# Harbour\n\nOpen question: count the buoys.\n";

const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const docPart: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
const dmPart: Module = { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") };

const items = collection({ id: "sampletool.items", feature: "sampletool.item", key: { item: key("sample-item") }, fields: { title: text(200) } });
const createItem = operation({
  id: "sampletool.create-item", feature: "sampletool.item", does: "write", agent: "may",
  name: { zh: "新建条目", en: "Create item" }, what: { zh: "新建一条记录。", en: "Creates an item." },
  input: shape({ title: text(200) }), output: shape({ item: key("sample-item") }),
  writes: [writes(items, { create: true })],
  says: ({ title }, lang) => lang === "zh" ? `新建“${title}”` : `Create "${title}"`,
  example: { input: { title: "Check buoys" } },
});
const deleteItem = operation({
  id: "sampletool.delete-item", feature: "sampletool.item", does: "write", agent: "asks",
  name: { zh: "删除条目", en: "Delete item" }, what: { zh: "删除一条记录。", en: "Deletes an item." },
  input: shape({ item: key("sample-item") }), output: shape({}),
  writes: [writes(items, { delete: true })],
  says: () => "Delete item",
  example: { input: { item: "sample-item:1" } },
});
const guardedWrite = operation({
  id: "sampletool.guarded-write", feature: "sampletool.item", does: "write", agent: "may",
  name: { zh: "受限写入", en: "Guarded write" }, what: { zh: "仅本人可直接写入，Agent 只能提议。", en: "Guarded against direct agent writes; agents propose it." },
  input: shape({ title: text(200) }), output: shape({ item: key("sample-item") }),
  writes: [writes(items, { create: true })],
  says: ({ title }, lang) => lang === "zh" ? `写入“${title}”` : `Write "${title}"`,
  example: { input: { title: "Proposed" } },
});
const personOnlySign = operation({
  id: "sampletool.sign", feature: "sampletool.item", does: "write", agent: "never",
  name: { zh: "本人签署", en: "Sign personally" }, what: { zh: "仅本人可执行。", en: "Person only." },
  input: shape({ title: text(200) }), output: shape({ item: key("sample-item") }),
  writes: [writes(items, { create: true })],
  says: ({ title }, lang) => lang === "zh" ? `签署“${title}”` : `Sign "${title}"`,
  example: { input: { title: "Approve" } },
});
const readHuge = operation({
  id: "sampletool.read-huge", feature: "sampletool.item", does: "read", agent: "may",
  name: { zh: "读取长文本", en: "Read long text" }, what: { zh: "返回超长文本。", en: "Returns long text." },
  input: shape({}), output: shape({ body: text(40_000) }),
  example: { input: {} },
});
const sampleToolContract = contract({
  id: "sampletool", guards: true, collections: [items], operations: { createItem, deleteItem, guardedWrite, personOnlySign, readHuge },
});
let failApplyCount = 0;
const sampleToolPart: Module = {
  of: sampleToolContract,
  load: async () => ({
    default: implement(sampleToolContract, () => ({
      guard: {
        may: asked => asked.operation === guardedWrite && asked.by.agent
          ? { yes: false, code: "not-allowed", says: { zh: "Agent 不能直接执行此写入", en: "Agents may not apply this write directly" } }
          : { yes: true },
        sees: () => true,
      },
      operations: {
        createItem: (tx: Tx, { title }: { title: string }) => ({ item: tx.create(items, { title }) }),
        deleteItem: (tx: Tx, { item }: { item: Key<"sample-item"> }) => { tx.delete(items, item); return {}; },
        guardedWrite: (tx: Tx, { title }: { title: string }) => {
          if (title === "FAIL_ON_APPLY" && ++failApplyCount >= 2) throw new Refusal("changed", { zh: "内容已变化", en: "Target changed" });
          return { item: tx.create(items, { title }) };
        },
        personOnlySign: (tx: Tx, { title }: { title: string }) => ({ item: tx.create(items, { title }) }),
        readHuge: () => ({ body: "x".repeat(28_000) }),
      },
    })),
  }),
};

test("truncateToolOutput caps tool results at 20,000 chars with an explicit truncation notice", { tags: ["alphaino.program"] }, () => {
  const short = "hello";
  strictEqual(truncateToolOutput(short), short);
  const clipped = truncateToolOutput("a".repeat(25_000));
  ok(clipped.length <= 20_000);
  match(clipped, /Output truncated at 20000 characters/);
});

test("AlphainO uses help, read, and change (including docmodel.patch with internal set-intent), ignores own edit on turn 2, truncates >20k tool output, and supports alphaino.undo-run", { tags: ["alphaino.program", "alphaino.undo-run", "agent.approval"] }, async t => {
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOTE_TEXT);
  const lab = new Lab({ notes, more: [toolPart, docPart, dmPart, sampleToolPart] });
  await lab.open();
  t.after(() => lab.device.close());
  lab.orbit.me.live(plans, {}, () => undefined);
  lab.orbit.me.live(items, {}, () => undefined);
  const { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out;
  const blocks = (await lab.soon(lab.orbit.me.call(getBlocks, { file }))).out;
  const para = blocks.blocks.find(b => b.text.includes("count the buoys"))!;

  let turn = 0;
  lab.door.play = sent => {
    turn++;
    if (turn === 1) {
      match(sent.event.body, /"help"/);
      match(sent.event.body, /"read"/);
      match(sent.event.body, /"change"/);
      match(sent.event.body, /"ask"/);
      doesNotMatch(sent.event.body, /docmodel\.set-intent|sk-orbit-host-injected/);
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: readHuge.id, input: {} } } }]));
      return sent.end();
    }
    if (turn === 2) {
      match(sent.event.body, /Output truncated at 20000 characters/);
      sent.bytes(piece([{
        functionCall: {
          name: "change",
          args: {
            why: "Collect open question and update the note",
            steps: [
              { operation: createItem.id, input: { title: "Count the buoys" } },
              { operation: patchNote.id, input: { file, since: blocks.version, edits: [{ do: "replace", at: para.at, text: "Open question: count the buoys (tracked)." }] } },
            ],
          },
        },
      }]));
      return sent.end();
    }
    sent.say("Created the item and updated Harbour.md.");
    sent.end();
  };

  const req = lab.request({
    key: "note-tools-1",
    words: "@{AlphainO} Collect open question and update the note",
    about: [{ on: { to: "file", file }, seen: blocks.version, words: null, why: "here" }],
    answer: "reply",
  });
  await lab.send(req);
  await lab.ends(req, 15_000);
  deepStrictEqual(lab.state(req), ["answered", null]);
  strictEqual(turn, 3);
  strictEqual([...lab.orbit.me.all(items)].map(one => one.title).join(","), "Count the buoys");
  match(notes.files.get(NOTE)!, /count the buoys \(tracked\)/);

  const undone = await lab.soon(lab.orbit.me.call(undoRun, { request: req.ask.request }, { press: lab.orbit.press() }));
  strictEqual(undone.out.back, 2);
  strictEqual([...lab.orbit.me.all(items)].length, 0);
  strictEqual(notes.files.get(NOTE), NOTE_TEXT);

  const redone = await lab.soon(lab.orbit.me.call(undoRun, { request: req.ask.request, again: true }, { press: lab.orbit.press() }));
  strictEqual(redone.out.back, 2, JSON.stringify(redone.out));
  strictEqual([...lab.orbit.me.all(items)].length, 1);
  match(notes.files.get(NOTE)!, /count the buoys \(tracked\)/);
});

test("agent.ask-back suspends the run with resting clock until owner answers, then continues", { tags: ["agent.ask-back", "alphaino.program"] }, async t => {
  const lab = new Lab({ more: [toolPart] });
  await lab.open();
  t.after(() => lab.device.close());
  lab.orbit.me.live(askBacks, {}, () => undefined);

  let turn = 0;
  lab.door.play = sent => {
    turn++;
    if (turn === 1) {
      sent.bytes(piece([{
        functionCall: {
          name: "ask",
          args: { question: "Which quarter?", defaultAnswer: "Q4", options: ["Q3", "Q4"] },
        },
      }]));
      return sent.end();
    }
    match(sent.event.body, /Q4-custom/);
    sent.say("Using Q4-custom.");
    sent.end();
  };

  const req = await lab.ask();
  await lab.until("ask-back row appears", () => [...lab.orbit.me.all(askBacks)].some(row => row.state === "waiting"));
  const [waiting] = [...lab.orbit.me.all(askBacks)];
  strictEqual(waiting!.question, "Which quarter?");
  strictEqual(waiting!.defaultAnswer, "Q4");

  await lab.pass(90 * 60_000);
  strictEqual(lab.state(req)[0], "working", "clock rests while waiting for ask-back past 60m maxMinutes");

  await lab.soon(lab.orbit.me.call(answerAskBack, { askBack: waiting!.askBack, answer: "Q4-custom" }, { press: lab.orbit.press() }));
  await lab.ends(req, 15_000);
  deepStrictEqual(lab.state(req), ["answered", null]);
  strictEqual(lab.said()[0]?.text, "Using Q4-custom.");
});

test("agent.proposals returns agent-blocked changes as proposals applied once with current rights and Undo, while keeping human-only operations person-only", { tags: ["agent.proposals", "alphaino.program"] }, async t => {
  const lab = new Lab({ more: [toolPart, sampleToolPart] });
  await lab.open();
  t.after(() => lab.device.close());
  lab.orbit.me.live(proposals, {}, () => undefined);
  lab.orbit.me.live(items, {}, () => undefined);

  let turn = 0;
  lab.door.play = sent => {
    turn++;
    if (turn === 1) {
      sent.bytes(piece([{
        functionCall: {
          name: "change",
          args: {
            why: "Try human-only sign",
            steps: [{ operation: personOnlySign.id, input: { title: "Forbidden sign" } }],
          },
        },
      }]));
      return sent.end();
    }
    if (turn === 2) {
      match(sent.event.body, /not-a-change|person-only/);
      sent.bytes(piece([{
        functionCall: {
          name: "change",
          args: {
            why: "Propose guarded item write",
            steps: [{ operation: guardedWrite.id, input: { title: "Proposed Q4" } }],
          },
        },
      }]));
      return sent.end();
    }
    match(sent.event.body, /\\"state\\":\\"proposed\\"/);
    sent.say("Prepared proposal for you to apply.");
    sent.end();
  };

  const req = await lab.ask();
  await lab.ends(req, 15_000);
  deepStrictEqual(lab.state(req), ["answered", null]);
  strictEqual([...lab.orbit.me.all(items)].length, 0, "agent-blocked change was not applied by agent");
  const allProposals = [...lab.orbit.me.all(proposals)];
  strictEqual(allProposals.length, 1, "human-only sign was not turned into a proposal");
  const [proposal] = allProposals;
  ok(proposal && proposal.state === "open");

  const applied = await lab.soon(lab.orbit.me.call(applyProposal, { proposal: proposal.proposal }, { press: lab.orbit.press() }));
  strictEqual(applied.out.applied, 1);
  strictEqual(applied.out.acts.length, 1);
  strictEqual([...lab.orbit.me.all(items)][0]?.title, "Proposed Q4");
  strictEqual(lab.orbit.me.get(proposals, proposal.proposal)?.state, "applied");

  await rejects(
    lab.soon(lab.orbit.me.call(applyProposal, { proposal: proposal.proposal }, { press: lab.orbit.press() })),
    (error: unknown) => error instanceof Refusal && error.code === "already-applied",
  );

  await lab.soon(lab.orbit.me.call(undo, { act: applied.out.acts[0]! }, { key: `back/${applied.out.acts[0]!}`, press: lab.orbit.press() }));
  strictEqual([...lab.orbit.me.all(items)].length, 0, "ordinary Undo reverses applied proposal");
  await rejects(
    lab.soon(lab.orbit.me.call(dismissProposal, { proposal: proposal.proposal }, { press: lab.orbit.press() })),
    (error: unknown) => error instanceof Refusal && error.code === "already-applied",
  );
});

for (const model of [MODEL, "anthropic/claude-opus-5-6", "openai/gpt-5.4"]) {
  test(`${model}: shared request carries tools but no private instructions or keys`, { tags: ["alphaino.program", "alphaino.instructions"] }, async t => {
    const lab = new Lab({ more: [toolPart] });
    await lab.open();
    t.after(() => lab.device.close());
    const terms = lab.door.terms;
    lab.door.terms = async (...args) => ({ ...await terms(...args), model });
    lab.door.play = sent => sent.no("changed");
    await lab.soon(lab.orbit.me.call(updateSettings, { for: "person", set: { "alphaino.instructions": "PRIVATE_TOOL_INSTRUCTIONS" } }));
    const req = await lab.ask();
    await lab.ends(req);
    strictEqual(lab.door.sent.length, 1);
    const { body } = lab.door.sent[0]!.event;
    match(body, /"help"/);
    match(body, /"read"/);
    match(body, /"change"/);
    doesNotMatch(body, /PRIVATE_TOOL_INSTRUCTIONS|sk-orbit-host-injected|orbit-host-injected|sk-ant-api03/);
  });
}

test("agent.proposals preserves partial progress with Undo when a later step fails, and single-click Undo reverses multi-step proposals cleanly", { tags: ["agent.proposals"] }, async t => {
  failApplyCount = 0;
  const lab = new Lab({ more: [toolPart, sampleToolPart] });
  await lab.open();
  t.after(() => lab.device.close());
  lab.orbit.me.live(proposals, {}, () => undefined);
  lab.orbit.me.live(items, {}, () => undefined);

  let round = 0;
  lab.door.play = sent => {
    round++;
    if (round === 1) {
      sent.bytes(piece([{
        functionCall: {
          name: "change",
          args: {
            why: "Two writes where second fails",
            steps: [
              { operation: guardedWrite.id, input: { title: "Partial A" } },
              { operation: guardedWrite.id, input: { title: "FAIL_ON_APPLY" } },
            ],
          },
        },
      }]));
      return sent.end();
    }
    if (round === 2) {
      sent.say("Proposed partial batch.");
      return sent.end();
    }
    if (round === 3) {
      sent.bytes(piece([{
        functionCall: {
          name: "change",
          args: {
            why: "Create A and B",
            steps: [
              { operation: guardedWrite.id, input: { title: "Batch A" } },
              { operation: guardedWrite.id, input: { title: "Batch B" } },
            ],
          },
        },
      }]));
      return sent.end();
    }
    sent.say("Proposed two creates.");
    sent.end();
  };

  const req1 = await lab.ask();
  await lab.ends(req1, 15_000);
  const partialProp = [...lab.orbit.me.all(proposals)].find(p => p.request === req1.ask.request)!;
  ok(partialProp && partialProp.state === "open");

  await rejects(
    lab.soon(lab.orbit.me.call(applyProposal, { proposal: partialProp.proposal }, { press: lab.orbit.press() })),
    (error: unknown) => error instanceof Refusal && error.code === "changed",
  );
  const afterFail = lab.orbit.me.get(proposals, partialProp.proposal)!;
  strictEqual(afterFail.state, "partial", "failed second step records partial state instead of leaving open without Undo");
  strictEqual(afterFail.appliedActs?.length, 1, "first write act is preserved for Undo");
  strictEqual([...lab.orbit.me.all(items)].map(x => x.title).join(","), "Partial A");

  const ui1 = domHost();
  const el1 = ui1.win.document.createElement("div");
  try {
    await drawProposals(() => ({ host: ui1.host }))({
      el: el1, signal: ui1.life.signal, input: { request: req1.ask.request }, title() {}, close() {}, pressed: () => lab.orbit.press(),
    }, lab.orbit.stay(lab.orbit.me, ui1.life.signal));
    await lab.pass();
    ui1.flushFrames();
    const undoPartial = [...el1.querySelectorAll("button")].find(b => b.textContent?.trim() === "Undo");
    ok(undoPartial, `expected Undo button on partial proposal: ${el1.textContent}`);
    undoPartial.click();
    await lab.pass();
    ui1.flushFrames();
    strictEqual([...lab.orbit.me.all(items)].length, 0, "Undo on partial proposal removes Partial A");
  } finally {
    ui1.dispose();
  }

  const req2 = await lab.ask(await lab.question("Create A and B @AlphainO", "q-multi-2"));
  await lab.ends(req2, 15_000);
  const multiProp = [...lab.orbit.me.all(proposals)].find(p => p.request === req2.ask.request)!;
  ok(multiProp && multiProp.state === "open");

  await lab.soon(lab.orbit.me.call(applyProposal, { proposal: multiProp.proposal }, { press: lab.orbit.press() }));
  deepStrictEqual([...lab.orbit.me.all(items)].map(x => x.title).sort(), ["Batch A", "Batch B"]);

  const ui2 = domHost();
  const el2 = ui2.win.document.createElement("div");
  try {
    await drawProposals(() => ({ host: ui2.host }))({
      el: el2, signal: ui2.life.signal, input: { request: req2.ask.request }, title() {}, close() {}, pressed: () => lab.orbit.press(),
    }, lab.orbit.stay(lab.orbit.me, ui2.life.signal));
    await lab.pass();
    ui2.flushFrames();
    const undoMulti = [...el2.querySelectorAll("button")].find(b => b.textContent?.trim() === "Undo");
    ok(undoMulti, `expected Undo button on applied multi-step proposal: ${el2.textContent}`);
    undoMulti.click();
    await lab.pass();
    ui2.flushFrames();
    strictEqual([...lab.orbit.me.all(items)].length, 0, "single Undo click reverses BOTH Batch A and Batch B");
    doesNotMatch(el2.textContent ?? "", /this click is not valid|invalid/i);
  } finally {
    ui2.dispose();
  }
});
