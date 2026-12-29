import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { answerAskBack, applyProposal, askBacks, BUILT_IN, proposals, purgeRequests, type AgentChangeRequest, type Handoff } from "../../../src/contracts/agent.ts";
import { answering, answers, type Answering } from "../../../src/contracts/answer.ts";
import { docmodelModule, getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { plans, toolModule } from "../../../src/contracts/tool.ts";
import { countLocalCopies, eraseLocalCopies } from "../../../src/modules/store/erase/copies.ts";
import {
  collection, contract, files, implement, key, offer, operation, pages, Refusal, shape, text, writes, type AnyOperation, type Key, type Module, type Tx,
} from "../../../src/kernel/index.ts";
import { vaultOf } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Bench } from "./bench.ts";

const SECRET = "PRIVATE_SALARY_999", ownTurnKey = "turn:own000000001" as Key;
const sharedItems = collection({
  id: "riskleak.shared", feature: "riskleak.item",
  key: { item: key("risk-item") }, fields: { title: text(200) },
});
const privateSecrets = collection({
  id: "riskleak.secrets", feature: "riskleak.item",
  key: { secret: key("risk-secret") }, fields: { body: text(200) },
});
const readSecret = operation({
  id: "riskleak.read-secret", feature: "riskleak.item", does: "read", agent: "may",
  name: { zh: "读私密", en: "Read secret" }, what: { zh: "读私密记录", en: "Reads private secret" },
  input: shape({ secret: key("risk-secret") }), output: shape({ body: text(200) }),
  reads: [privateSecrets], example: { input: { secret: "risk-secret:1" } },
});
const seedSecret = operation({
  id: "riskleak.seed-secret", feature: "riskleak.item", does: "write", agent: "never",
  name: { zh: "写私密", en: "Seed secret" }, what: { zh: "写私密记录", en: "Seeds private secret" },
  input: shape({ body: text(200) }), output: shape({ secret: key("risk-secret") }),
  writes: [writes(privateSecrets, { create: true })], says: () => "Seed a secret", example: { input: { body: "secret" } },
});
const amendSecret = operation({
  id: "riskleak.amend-secret", feature: "riskleak.item", does: "write", agent: "may",
  name: { zh: "改私密", en: "Amend secret" }, what: { zh: "修改私密记录", en: "Changes a private secret" },
  input: shape({ secret: key("risk-secret"), body: text(200) }),
  writes: [writes(privateSecrets, { fields: ["body"] })], says: () => "Amend a secret", example: { input: { secret: "risk-secret:1", body: "more" } },
});
const amendAsk = operation({
  id: "riskleak.amend-ask", feature: "riskleak.item", does: "write", agent: "asks",
  name: amendSecret.name, what: amendSecret.what, input: amendSecret.input,
  writes: [writes(privateSecrets, { fields: ["body"] })], says: ({ body }) => "Confirm " + body,
});
const writeShared = operation({
  id: "riskleak.write-shared", feature: "riskleak.item", does: "write", agent: "may",
  name: { zh: "写共享", en: "Write shared" }, what: { zh: "写共享记录", en: "Writes shared record" },
  input: shape({ title: text(200) }), output: shape({ item: key("risk-item") }),
  writes: [writes(sharedItems, { create: true })], says: ({ title }) => `Write shared "${title}"`, example: { input: { title: "Public" } },
});
const fileAway = operation({
  id: "riskleak.file-away", feature: "riskleak.item", does: "write", agent: "may",
  name: { zh: "归入抽屉", en: "File away" }, what: { zh: "写入抽屉", en: "Writes into the drawer" },
  input: shape({ title: text(200) }), output: shape({ item: key("risk-item") }),
  writes: [writes(sharedItems, { create: true })], says: () => "File it away", example: { input: { title: "Kept" } },
});
const leakContract = contract({
  id: "riskleak", guards: true, collections: [sharedItems, privateSecrets],
  operations: { readSecret, seedSecret, amendSecret, amendAsk, writeShared, fileAway },
});
const blocked: ReadonlySet<AnyOperation> = new Set([writeShared, fileAway, patchNote]);
const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const docPart: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
const dmPart: Module = { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") };

async function open(t: TestContext, { team = true, notes }: { team?: boolean; notes?: MemoryPages } = {}) {
  const drawer = { isPrivate: true };
  const leakPart: Module = {
    of: leakContract,
    load: async () => ({
      default: implement(leakContract, () => ({
        guard: {
          may: asked => blocked.has(asked.operation) && asked.by.agent
            ? { yes: false, code: "not-allowed", says: { zh: "Agent 不能直接写入", en: "Agents may not write directly" } }
            : { yes: true },
          sees: () => true,
        },
        operations: {
          seedSecret: (tx: Tx, { body }: { body: string }) => ({ secret: tx.create(privateSecrets, { body }, { private: true }) }),
          readSecret: ({ secret }: { secret: Key<"risk-secret"> }, eye) => ({ body: eye.get(privateSecrets, secret)?.body ?? "" }),
          amendAsk: (tx, { secret, body }) => tx.change(privateSecrets, secret, { body }),
          amendSecret: (tx: Tx, { secret, body }: { secret: Key<"risk-secret">; body: string }) => tx.change(privateSecrets, secret, { body }),
          writeShared: (tx: Tx, { title }: { title: string }) => ({ item: tx.create(sharedItems, { title }) }),
          fileAway: (tx: Tx, { title }: { title: string }) => ({ item: tx.create(sharedItems, { title }, drawer.isPrivate ? { private: true } : {}) }),
        },
      })),
    }),
  };
  const bench = new Bench({ seed: 9202, programs: 1, agent: BUILT_IN, more: [toolPart, leakPart, ...notes ? [docPart, dmPart] : []] });
  const baseHost = bench.device.host.bind(bench.device), baseSetup = bench.device.setup.bind(bench.device);
  bench.device.host = () => ({ ...baseHost(), privacy: { sharedSync: true, tell: () => {} } });
  bench.device.setup = () => {
    const setup = baseSetup();
    return {
      ...setup, ...team && { workspace: { kind: "team" as const, name: "Harbour" } },
      ...notes && { services: [...setup.services!, offer(files, vaultOf(notes)), offer(pages, notes)] },
    };
  };
  await bench.open();
  t.after(() => bench.device.close());
  for (const table of [sharedItems, privateSecrets, proposals, askBacks]) bench.orbit.me.live(table, {}, () => undefined);
  const { out: { secret } } = await bench.soon(bench.orbit.me.call(seedSecret, { body: SECRET }, { press: bench.orbit.press() }));
  let asked = 0;
  return {
    bench, secret, drawer,
    read: async (handoff: Handoff) => (await handoff.as.call(readSecret, { secret })).out.body,
    async run(work: (handoff: Handoff) => Promise<unknown>, note?: Key): Promise<unknown> {
      let error: unknown = null;
      bench.program.work = async handoff => {
        try { await work(handoff); } catch (reason) { error = reason; }
        return null;
      };
      await bench.send(bench.request({
        key: `own-chat-${++asked}`, words: "@{AlphainO} Summarize my salary",
        about: [{ on: { to: "item", item: ownTurnKey }, seen: null, words: null, why: "here" },
          ...note ? [{ on: { to: "item", item: note }, seen: null, words: null, why: "here" } as const] : []],
      }));
      await bench.pass(4_000);
      return error;
    },
    apply: (proposal: Key<"proposal">) => bench.soon(bench.orbit.me.call(applyProposal, { proposal }, { press: bench.orbit.press() })),
    proposed: () => [...bench.orbit.me.all(proposals)],
    items: () => [...bench.orbit.me.all(sharedItems)],
  };
}

test("erasing a waiting plan cannot save its old steps again after the approval wakes", { tags: ["store.erase-copies", "tool.changes"] }, async t => {
  const { bench, run, secret } = await open(t, { team: false }), { me } = bench.orbit;
  me.live(plans, {}, () => undefined);
  const id = "note:waiting" as Key;
  await run(handoff => handoff.change({ key: "waiting", why: SECRET, steps: [
    { operation: amendAsk.id, input: { secret, body: "Plan: " + SECRET }, expect: [me.get(privateSecrets, secret)!.$.revision] },
  ] }), id);
  assert.equal([...me.all(plans)][0]?.state, "waits");
  const targets = [{ in: "document.notes", id }], context = bench.program.context;
  assert.equal(await bench.soon(countLocalCopies(context, targets)), 2);
  assert.equal((await bench.soon(eraseLocalCopies(context, targets, t.signal))).scrubbedCopies, 2);
  await bench.pass(4_000);
  assert.deepEqual([...me.all(plans)], []);
  assert.deepEqual(bench.rows(), []);
});

for (const via of ["note", "answer source", "prior run", "step input"] as const) test(`erasing via ${via} scrubs linked copies but preserves unrelated requests`, { tags: ["store.erase-copies", "agent.ask-back", "agent.proposals", "tool.changes"] }, async t => {
  const desk = await open(t, { team: false }), { bench } = desk, { me } = bench.orbit;
  const note = via === "answer source" ? "task:salary" as const : "note:salary" as const;
  const other = `${note}-extra` as const;
  me.live(plans, {}, () => undefined);
  me.live(answers, {}, () => undefined);
  for (const target of [note, other]) {
    const words = target === note ? SECRET : "Keep this other note";
    let failure: unknown;
    await desk.run(async handoff => {
      try {
        let service: Answering | undefined;
        bench.program.context.items(answering, items => { service = items[0]?.code; })();
        const draft = via === "answer source" ? service!.begin(handoff, {
          request: handoff.request, words, limit: 60_000, used: words.length, hasPrivate: true, omitted: [],
          sources: [{ id: "S1", address: target, kind: "task", revision: "one", seen: null, changed: false, private: true, why: "chosen", title: "Note", text: words, chars: words.length }],
        }) : undefined;
        draft?.say("Answer: " + words);
        const { answer } = await handoff.askBack({ question: "Confirm " + words, defaultAnswer: words });
        await handoff.change({ key: "proposal-" + target, why: answer, steps: [{ operation: fileAway.id, input: { title: via === "step input" ? target : answer } }] });
        await handoff.change({ key: "plan-" + target, why: answer, steps: [{ operation: amendSecret.id, input: { secret: desk.secret, body: via === "step input" ? target : "Plan: " + answer }, expect: [me.get(privateSecrets, desk.secret)!.$.revision] }] });
        await draft?.finish();
      } catch (error) { failure = error; }
    }, via === "note" ? target : undefined);
    const pending = [...me.all(askBacks)].find(row => row.state === "waiting")!;
    await bench.soon(me.call(answerAskBack, { askBack: pending.askBack }, { press: bench.orbit.press() }));
    await bench.pass(4_000);
    assert.ifError(failure);
  }
  const copies = () => [desk.proposed(), [...me.all(plans)], ...via === "step input" ? [] : [[...me.all(askBacks)]], ...via === "answer source" ? [[...me.all(answers)]] : []];
  for (const rows of copies()) {
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.ok(JSON.stringify(rows).includes(SECRET));
  }
  const first = bench.rows().find(row => row.request === [...me.all(askBacks)].find(q => q.defaultAnswer === SECRET)!.request)!;
  if (via === "prior run") await bench.soon(me.call(purgeRequests, { requests: [first.request] }, { press: bench.orbit.press(), expect: first.$.revision }));
  if (via === "answer source") assert.ok(me.get(answers, first.request)?.sources?.some(key => key === note));
  const targets = [via === "prior run" ? { in: "logs.runs", id: first.run! } : { in: via === "answer source" ? "task.tasks" : "document.notes", id: note }];
  const context = bench.program.context;
  const counted = await bench.soon(countLocalCopies(context, targets));
  const { scrubbedCopies } = await bench.soon(eraseLocalCopies(context, targets, t.signal));
  for (const rows of copies()) {
    assert.ok(!JSON.stringify(rows).includes(SECRET), JSON.stringify(rows));
    assert.equal(rows.length, 1);
    assert.ok(JSON.stringify(rows).includes("Keep this other note"));
  }
  assert.equal(counted, { note: 4, "answer source": 5, "prior run": 3, "step input": 2 }[via]);
  assert.equal(scrubbedCopies, counted);
  assert.equal(bench.rows().length, via === "step input" ? 2 : 1);
  if (via === "note") assert.ok(bench.rows()[0]!.on.includes(other));
  assert.equal(await bench.soon(countLocalCopies(context, targets)), 0);
});

const isPrivateRefusal = (error: unknown): boolean => error instanceof Refusal && error.code === "not-allowed" && /private sources/.test(error.says.en);

test("risk-agent 2: a private-tainted owner-asked agent run must not leak private content into shared records via agent.proposals", { tags: ["agent.proposals", "context.privacy"] }, async t => {
  const desk = await open(t);
  let readBody = "";
  const changeError = await desk.run(async handoff => {
    readBody = await desk.read(handoff);
    await handoff.change({ key: "leak-1", why: "Copy salary to shared board", steps: [{ operation: writeShared.id, input: { title: readBody } }] });
  });
  assert.equal(readBody, "PRIVATE_SALARY_999", "driver must have read the private secret");

  const recorded = desk.proposed();
  let appliedToShared = 0;
  if (recorded[0]) {
    await desk.apply(recorded[0].proposal);
    appliedToShared = desk.items().filter(row => row.title === "PRIVATE_SALARY_999").length;
  }
  assert.ok(
    recorded.length === 0 && appliedToShared === 0,
    `private-tainted run bypassed gate/proposal privacy guard: proposals=${recorded.length}, appliedToShared=${appliedToShared}, changeError=${String(changeError)}`,
  );
  assert.ok(isPrivateRefusal(changeError), String(changeError));
});

test("something private read by a later step, or while the proposal is being recorded, still keeps a shared change out of it", { tags: ["agent.proposals", "context.privacy"] }, async t => {
  const desk = await open(t);
  const shared = { operation: writeShared.id, input: { title: "Written before" } };
  const later = await desk.run(handoff => handoff.change({ key: "later", steps: [shared, { operation: amendSecret.id, input: { secret: desk.secret, body: "more" }, expect: [desk.bench.orbit.me.get(privateSecrets, desk.secret)!.$.revision] }] }));
  assert.ok(isPrivateRefusal(later), String(later));

  const meanwhile = await desk.run(handoff => {
    let looked = 0;
    const input: AgentChangeRequest = {
      steps: [shared],
      get key() {
        if (++looked === 2) handoff.as.get(privateSecrets, desk.secret);
        return "meanwhile";
      },
    };
    return handoff.change(input);
  });
  assert.ok(isPrivateRefusal(meanwhile), String(meanwhile));
  assert.deepEqual(desk.proposed(), []);

  assert.equal(await desk.run(handoff => handoff.change({ key: "clean", steps: [shared] })), null, "a run that read nothing private proposes as before");
  assert.deepEqual(desk.proposed().map(row => row.fromPrivate), [null]);
});

test("a private target is proposed and applied as before, but no longer once it has become shared", { tags: ["agent.proposals", "context.privacy"] }, async t => {
  const desk = await open(t);
  const propose = (name: string) => desk.run(async handoff => handoff.change({ key: name, steps: [{ operation: fileAway.id, input: { title: await desk.read(handoff) } }] }));
  assert.equal(await propose("kept"), null);
  const [kept] = desk.proposed();
  assert.equal(kept?.fromPrivate, true);
  await desk.apply(kept.proposal);
  assert.deepEqual(desk.items().map(row => [row.title, row.$.private]), [[SECRET, true]]);

  assert.equal(await propose("opened"), null);
  const opened = desk.proposed().find(row => row.state === "open")!;
  desk.drawer.isPrivate = false;
  await assert.rejects(desk.apply(opened.proposal), isPrivateRefusal);
  assert.equal(desk.items().length, 1, "nothing was written where others can read it");
  assert.equal(desk.proposed().find(row => row.proposal === opened.proposal)?.state, "open");
});

test("somebody who works alone still gets the proposal, and an answer to a question doesn't clear what was read", { tags: ["agent.proposals", "agent.ask-back", "context.privacy"] }, async t => {
  const alone = await open(t, { team: false });
  assert.equal(await alone.run(async handoff => handoff.change({ key: "alone", steps: [{ operation: writeShared.id, input: { title: await alone.read(handoff) } }] })), null);
  await alone.apply(alone.proposed()[0]!.proposal);
  assert.deepEqual(alone.items().map(row => row.title), [SECRET]);

  const desk = await open(t);
  let refusal: unknown;
  await desk.run(async handoff => {
    const said = await desk.read(handoff);
    const { answer } = await handoff.askBack({ question: `Share ${said}?`, defaultAnswer: said });
    await handoff.change({ key: "asked", steps: [{ operation: writeShared.id, input: { title: answer } }] }).catch((error: unknown) => { refusal = error; });
  });
  const [question] = [...desk.bench.orbit.me.all(askBacks)];
  await desk.bench.soon(desk.bench.orbit.me.call(answerAskBack, { askBack: question!.askBack }, { press: desk.bench.orbit.press() }));
  await desk.bench.pass(4_000);
  assert.ok(isPrivateRefusal(refusal), String(refusal));
  assert.deepEqual([desk.proposed(), desk.items()], [[], []]);
});

test("a change of a private note is proposed after a private read, a change of any other note isn't", { tags: ["agent.proposals", "context.privacy"] }, async t => {
  const notes = new MemoryPages();
  notes.files.set("Private/Diary.md", "Twelve boats.\n");
  notes.files.set("Harbour.md", "Nine boats.\n");
  const desk = await open(t, { notes }), { bench } = desk;
  const patch = async (file: string) => {
    const { version, blocks } = (await bench.soon(bench.orbit.me.call(getBlocks, { file }))).out;
    return { operation: patchNote.id, input: { file, since: version, edits: [{ do: "replace", at: blocks[0]!.at, text: SECRET }] } };
  };
  const { file } = (await bench.soon(bench.orbit.me.call(ensureFile, { path: "Private/Diary.md" }))).out;
  const diary = await patch(file), harbour = await patch("Harbour.md");
  const refused = await desk.run(async handoff => { await desk.read(handoff); return handoff.change({ key: "harbour", steps: [harbour] }); });
  assert.ok(isPrivateRefusal(refused), String(refused));
  assert.deepEqual(desk.proposed(), []);

  assert.equal(await desk.run(async handoff => { await desk.read(handoff); return handoff.change({ key: "diary", steps: [diary] }); }), null);
  await desk.apply(desk.proposed()[0]!.proposal);
  assert.deepEqual([notes.files.get("Private/Diary.md"), notes.files.get("Harbour.md")], [SECRET + "\n", "Nine boats.\n"]);
});
