import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import {
  BUILT_IN, drivers, isActive, permission, receiveRequest,
  type Driver, type Handoff, type RunKey,
} from "../../../src/contracts/agent.ts";
import {
  alphainoModule, answerOf, createQuestion, getChat, readingOf, readings, turns,
} from "../../../src/contracts/alphaino.ts";
import { authModule, keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { contextModule, privacy, type ContextPacket } from "../../../src/contracts/context.ts";
import { listParts, swarmParts, type PartWork } from "../../../src/contracts/crew.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import { createMessage, messageModule } from "../../../src/contracts/message.ts";
import {
  choose, chooseAccount, createConsent, deleteConsent, exchanges, modelModule, status,
} from "../../../src/contracts/model.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { net, secrets, workers, type Secrets } from "../../../src/contracts/services.ts";
import { toolModule } from "../../../src/contracts/tool.ts";
import {
  agentEntry, collection, contract, flag, give, implement, key, offer, operation, Refusal, shape, text, updateSettings, writes,
  type AgentEntry, type Key, type Module, type Tx,
} from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import { exampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { modelHost } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Bench } from "../agent/bench.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { piece } from "./door.ts";
import { about, aboutLine, here, LINE, NOTE, NOW, parts, taskIn } from "./harbour.ts";
import { Lab } from "./lab.ts";

const SECRET_TEXT = "PRIVATE_LENT_FACT_8472";
const PRIVATE_NOTE = "Private/Diary.md";
const PRIVATE_NOTE_TEXT = `# Diary\n\n${LINE}\n\nKeep this private.\n`;

const lentEntries = collection({
  id: "lentproof.entries",
  feature: "lentproof.entry",
  key: { id: key("lent-entry") },
  shownAs: "title",
  fields: { title: text(120), lent: flag() },
  lends: "lent",
});
const createLent = operation({
  id: "lentproof.create", feature: "lentproof.entry", does: "write", agent: "may",
  name: { zh: "创建借出记录", en: "Create lent entry" }, what: { zh: "创建私密借出记录。", en: "Creates a private lent entry." },
  input: shape({ title: text(120), lent: flag() }), output: shape({ id: key("lent-entry") }),
  writes: [writes(lentEntries, { create: true })], says: () => "Create lent entry",
});
const setLent = operation({
  id: "lentproof.lend", feature: "lentproof.entry", does: "write", agent: "may",
  name: { zh: "修改借出状态", en: "Change lent state" }, what: { zh: "修改借出状态。", en: "Changes lent state." },
  input: shape({ id: key("lent-entry"), lent: flag() }), output: shape({}),
  writes: [writes(lentEntries, { fields: ["lent"] })], says: () => "Change lent state",
});
const readLent = operation({
  id: "lentproof.read", feature: "lentproof.entry", does: "read", agent: "may",
  name: { zh: "读取借出记录", en: "Read lent entries" }, what: { zh: "读取借出记录。", en: "Reads lent entries." },
  input: shape({}), output: shape({ titles: text(1_000) }),
});
const lentContract = contract({
  id: "lentproof",
  collections: [lentEntries],
  operations: { createLent, setLent, readLent },
});

const makeLentPart = (onRead?: () => void | Promise<void>): Module => ({
  of: lentContract,
  load: async () => ({
    default: implement(lentContract, () => ({
      operations: {
        createLent: (tx: Tx, { title, lent }: { title: string; lent: boolean }) => ({
          id: tx.create(lentEntries, { title, lent }, { private: true }),
        }),
        setLent: (tx: Tx, { id, lent }: { id: Key<"lent-entry">; lent: boolean }) => {
          tx.change(lentEntries, id, { lent });
          return {};
        },
        readLent: async (_: unknown, eye: { all(of: typeof lentEntries): Iterable<{ title: string }> }) => {
          const titles = [...eye.all(lentEntries)].map(row => row.title).join(",");
          await onRead?.();
          return { titles };
        },
      },
    })),
  }),
});

const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const guardPart: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
const permitContract = contract({
  id: "delivery",
  gives: [give(permission, { id: "delivery.permission", feature: "delivery.proof", data: {} })],
});
const permitPart: Module = {
  of: permitContract,
  load: async () => ({
    default: implement(permitContract, context => ({
      gives: {
        "delivery.permission": () => ({
          from: { person: "lee", device: "tablet", key: "tablet-key", letter: "letter" },
          signal: context.signal,
          valid: () => true,
        }),
      },
    })),
  }),
};

const openTeamLab = async (
  t: TestContext,
  { notes, packet, more = [], onLentRead }: { notes?: MemoryPages; packet?: () => ContextPacket; more?: readonly Module[]; onLentRead?: () => void | Promise<void> } = {},
) => {
  const pages = notes ?? new MemoryPages();
  pages.files.set(NOTE, NOW);
  pages.files.set(PRIVATE_NOTE, PRIVATE_NOTE_TEXT);
  const lab = new Lab({
    notes: pages,
    ...(packet ? { packet } : {}),
    more: [...parts, guardPart, toolPart, makeLentPart(onLentRead), permitPart, ...more],
  });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.host = () => ({ ...host(), privacy: { tell() {} } });
  lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
  await lab.open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  for (const id of ["guard", "document", "tool", "lentproof", "delivery"]) await lab.soon(lab.orbit.part(id).start());
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  return Object.assign(lab, { notes: pages });
};

const readLentCall = () => piece([{ functionCall: { name: "read", args: { operation: readLent.id, input: {} } } }]);

test("team shared destinations stay refused once the run has read something private", {
  tags: ["alphaino.program", "context.privacy", "agent.rules"],
}, async t => {
  type CaseName = "team chat" | "shared comment" | "shared note" | "task" | "message" | "colleague call";
  const cases: readonly CaseName[] = ["team chat", "shared comment", "shared note", "task", "message", "colleague call"];

  for (const kind of cases) {
    await t.test(kind, async sub => {
      let msgPacket: ContextPacket | undefined;
      let revokeLent: (() => Promise<void>) | undefined;
      let unlent = false;
      const extra: Module[] = kind === "message" ? [
        { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
        { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
        { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
      ] : [];
      const lab = await openTeamLab(sub, {
        ...(kind === "message" ? { packet: () => msgPacket! } : {}),
        more: extra,
      });
      const { me } = lab.orbit;
      const { id: lentId } = (await lab.soon(me.call(createLent, { title: SECRET_TEXT, lent: true }, { press: lab.orbit.press() }))).out;
      revokeLent = async () => { await me.call(setLent, { id: lentId, lent: false }, { press: lab.orbit.press() }); };

      let sentTurns = 0;
      lab.door.play = sent => {
        sentTurns++;
        if (sentTurns === 1) {
          lab.door.between = async () => {
            unlent = true;
            await revokeLent?.();
          };
          sent.bytes(readLentCall());
          sent.end();
          return;
        }
        sent.say("SHOULD_NOT_SEND");
        sent.end();
      };

      let req;
      if (kind === "team chat") {
        const words = "Check the team harbour status";
        const { turn } = (await lab.soon(me.call(createQuestion, { share: "team-refuse", words }))).out;
        req = await lab.send(lab.request({ key: turn, words, about: [about(turn)] }));
      } else if (kind === "shared comment") {
        const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
        const words = "Check the shared comment";
        const { comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: words }))).out;
        req = await lab.send(lab.request({ key: comment, words, about: [about(comment), here({ to: "file", file })] }));
      } else if (kind === "shared note") {
        const { request } = await aboutLine(lab, "shared-note-refuse", NOTE);
        req = await lab.send(request);
      } else if (kind === "task") {
        const task = await taskIn(lab);
        req = await lab.send(lab.request({ key: "task-refuse", words: "Review this task", about: [about(task)] }));
      } else if (kind === "message") {
        await lab.soon(lab.orbit.part("message").start());
        const { message } = (await lab.soon(me.call(createMessage, {
          to: [{ to: "agent", person: "ada", agent: BUILT_IN }], title: "Team update", text: "Please check harbour schedule",
        }))).out;
        req = lab.request({ key: message, words: "Please check harbour schedule", about: [about(message)] });
        msgPacket = {
          request: req.ask.request,
          words: req.ask.words,
          limit: 60_000,
          used: 30,
          hasPrivate: false,
          omitted: [],
          sources: [{
            id: "S1", address: message, kind: "message", revision: "1", seen: null, changed: false,
            private: false, why: "here", title: "Team update", text: "Please check harbour schedule", chars: 29,
          }],
        };
        await lab.send(req);
      } else {
        const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
        const words = "Colleague question on shared note";
        const { comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: words }))).out;
        req = lab.request({ key: comment, asker: "lee", words, about: [about(comment), here({ to: "file", file })] });
        await lab.soon(me.call(receiveRequest, req));
      }

      await lab.ends(req, 10_000);
      const [state, why] = lab.state(req);
      strictEqual(state, "failed", `${kind} must fail after private read (why=${why})`);
      if (kind === "message") strictEqual(why, "rule", "message must end with rule after private read");
      else ok(why === "rule" || why === "changed", `${kind} must fail due to private guard (got ${why})`);
      strictEqual(lab.door.sent.length, 1, `${kind} must refuse turn 2 after private read`);
      strictEqual(lab.door.asked, 2, `${kind} must reject turn 2 at leaves() after lent revocation`);
      strictEqual(unlent, true, `${kind} must have triggered lent revocation`);
    });
  }
});

test("Swarm parts stay refused in a shared team run after a private read and for another person or root", {
  tags: ["alphaino.program", "agent.swarm", "context.privacy"],
}, async t => {
  let revokeLent: (() => Promise<void>) | undefined;
  let unlent = false;
  const lab = await openTeamLab(t, {
    onLentRead: async () => {
      if (!unlent) {
        unlent = true;
        await revokeLent?.();
      }
    },
  });
  const { me } = lab.orbit;
  const { id: lentId } = (await lab.soon(me.call(createLent, { title: SECRET_TEXT, lent: true }, { press: lab.orbit.press() }))).out;
  revokeLent = async () => { await me.call(setLent, { id: lentId, lent: false }, { press: lab.orbit.press() }); };
  const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const words = "Shared question starting a swarm part";
  const { comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: words }))).out;

  let rootTurns = 0;
  lab.door.play = sent => {
    const isRoot = sent.answer === lab.door.opened[0];
    if (!isRoot) {
      sent.say("PART_SHOULD_NOT_RUN");
      return sent.end();
    }
    rootTurns++;
    if (rootTurns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: readLent.id, input: {} } } },
        { functionCall: { name: "swarm", args: { key: "p1", title: "Subtask", prompt: "Count the buoys." } } },
      ]));
      return sent.end();
    }
    sent.say("ROOT_SHOULD_NOT_RUN");
    sent.end();
  };

  const req = await lab.send(lab.request({ key: comment, words, about: [about(comment), here({ to: "file", file })] }));
  await lab.ends(req, 10_000);
  await lab.pass(2_000);
  strictEqual(lab.state(req)[0], "failed");
  const partsRows = [...me.all(swarmParts)].filter(row => row.root === req.ask.request);
  strictEqual(partsRows.length, 1);
  strictEqual(partsRows[0]!.state, "failed");
  strictEqual(partsRows[0]!.why, "rule");
  strictEqual(lab.door.sent.length, 1, "neither turn 2 nor the Swarm part reached the provider");

  let driver: Driver | undefined;
  me.items(drivers, items => { driver = items.find(one => one.module === "alphaino")?.code; });
  ok(driver);
  const foreignAsker = lab.request({ key: "foreign-asker", asker: "lee", words: "Help" }).ask;
  const foreignTarget = lab.request({
    key: "foreign-target",
    to: [{ agent: { person: "lee", agent: BUILT_IN }, wish: null }],
    words: "Help",
  }).ask;
  strictEqual(driver.participants!(foreignAsker).size, 0, "no participant for another asker");
  strictEqual(driver.participants!(foreignTarget).size, 0, "no participant for another person's agent");

  const { turn: ownTurn, chat: ownChat } = (await lab.soon(me.call(createQuestion, { words: "Private first" }))).out;
  lab.door.play = sent => { sent.say("Private answer"); sent.end(); };
  const first = await lab.send(lab.request({ key: ownTurn, words: "Private first", about: [about(ownTurn)] }));
  await lab.ends(first);
  const { turn: secondTurn } = (await lab.soon(me.call(createQuestion, { chat: ownChat, words: "Private second" }))).out;
  const second = lab.request({ key: secondTurn, words: "Private second", about: [about(secondTurn)] });
  const worker = driver.participants!(second.ask).get(BUILT_IN);
  ok(worker);

  let heldSent: (typeof lab.door.sent)[number] | undefined;
  lab.door.play = sent => { heldSent = sent; };
  await lab.send(second);
  await lab.until("second private chat reaches provider", () => !!heldSent);
  const sentBeforePart = lab.door.sent.length;
  const partBase = (overrides: Partial<PartWork>): PartWork => ({
    root: second.ask.request,
    request: "request:other-part" as Key<"request">,
    run: "run:other-part" as RunKey,
    depth: 1,
    agent: BUILT_IN,
    title: "Alien part",
    prompt: "Check buoys",
    place: { shared: false },
    signal: new AbortController().signal,
    progress: async () => {},
    start: async () => { throw new Error("unexpected"); },
    ...overrides,
  });
  await rejects(
    worker.work(partBase({ root: "request:somebody-else" as Key<"request"> })),
    (err: unknown) => err instanceof Refusal && err.code === "rule",
    "part belonging to another root must be refused",
  );
  await rejects(
    worker.work(partBase({ request: "request:shared-part" as Key<"request">, place: { shared: true } })),
    (err: unknown) => err instanceof Refusal && err.code === "rule",
    "shared part on a private-tainted run must be refused",
  );
  strictEqual(lab.door.sent.length, sentBeforePart, "refused Swarm parts never reached the provider");
  heldSent!.say("Done.");
  heldSent!.end();
  await lab.ends(second);
});

test("an agent acting for another person and a chat whose records are shared stay refused after a private read", {
  tags: ["alphaino.program", "context.privacy", "agent.rules"],
}, async t => {
  let entry!: AgentEntry;
  const probeContract = contract({ id: "tool", name: { zh: "探针", en: "Probe" }, uses: [agentEntry] });
  const probePart: Module = {
    of: probeContract,
    load: async () => ({
      default: implement(probeContract, context => {
        entry = context.use(agentEntry);
        return {};
      }),
    }),
  };
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  notes.files.set(PRIVATE_NOTE, PRIVATE_NOTE_TEXT);
  const lab = Object.assign(new Lab({ notes, more: [...parts, guardPart, makeLentPart(), probePart] }), { notes });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.host = () => ({ ...host(), privacy: { tell() {} } });
  lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
  await lab.open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  for (const id of ["guard", "document", "lentproof", "tool"]) await lab.soon(lab.orbit.part(id).start());
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  const { me } = lab.orbit;
  let driver: Driver | undefined;
  me.items(drivers, items => { driver = items.find(one => one.module === "alphaino")?.code; });
  ok(driver);

  await lab.soon(me.call(createLent, { title: SECRET_TEXT, lent: false }));
  const { request: noteReq } = await aboutLine(lab, "direct-private-note", PRIVATE_NOTE);
  const gateOpen = Promise.withResolvers<void>();
  let holdFirstOpen = true;
  const origOpen = lab.door.open;
  lab.door.open = async input => {
    if (holdFirstOpen) {
      holdFirstOpen = false;
      await gateOpen.promise;
    }
    return origOpen(input);
  };
  lab.door.play = sent => { sent.say("Done."); sent.end(); };
  await lab.send(noteReq);
  await lab.until("active request is working", () => lab.row(noteReq.ask.request)?.state === "working");
  const activeRow = lab.row(noteReq.ask.request)!;
  strictEqual(activeRow.from, null);

  const { turn: teamTurn } = (await lab.soon(me.call(createQuestion, { share: "shared-after", words: "Now shared chat" }))).out;
  const sharedChatAsk = lab.request({ key: teamTurn, words: "Now shared chat", about: [about(teamTurn)] }).ask;

  const taintedReader = async () => {
    const speaker = entry.open({
      from: me,
      agent: { id: BUILT_IN, session: activeRow.run! },
      signal: new AbortController().signal,
      answer: { at: "own-chat" },
      bounds: () => ({ yes: true }),
    });
    await lab.soon(speaker.call(readLent, {}));
    strictEqual(entry.drew(speaker), true, "own-chat run is marked as having read private data");
    return { ...speaker, speaker, get: (of: never, id: never) => entry.get(speaker, of, id) } as Handoff["as"];
  };

  const makeHandoff = async (overrides: Partial<Handoff>): Promise<Handoff> => {
    const as = await taintedReader();
    return {
      request: noteReq.ask.request,
      run: activeRow.run!,
      session: activeRow.session!,
      by: { person: me.by.person, agent: { id: BUILT_IN, session: activeRow.run! } },
      ask: noteReq.ask,
      terms: activeRow.terms!,
      signal: new AbortController().signal,
      as,
      rests: () => {},
      change: async () => { throw new Error("unexpected"); },
      askBack: async () => { throw new Error("unexpected"); },
      unread: () => {},
      used: () => {},
      publish: async () => {},
      ...overrides,
    };
  };

  const directCases: readonly (readonly [string, Partial<Handoff>])[] = [
    ["agent acting for another asker", { ask: { ...noteReq.ask, asker: "lee" } }],
    ["agent targeting another person", { ask: { ...noteReq.ask, to: { to: "agent", person: "lee", agent: BUILT_IN } } }],
    ["run acting as another person", { by: { person: "lee", agent: { id: BUILT_IN, session: activeRow.run! } } }],
    ["chat whose records are shared while run opened as own-chat", { ask: sharedChatAsk }],
  ];
  for (const [label, overrides] of directCases) {
    const outcome: string | null = await lab.soon(driver.run(await makeHandoff(overrides)));
    strictEqual(outcome, "rule", `${label} must be refused with rule`);
  }
  strictEqual(lab.door.sent.length, 0, "none of the refused cases reached the provider");

  gateOpen.resolve();
  await lab.ends(noteReq);
});

test("a private note that becomes shared mid-run is refused before sending the next turn", {
  tags: ["alphaino.program", "context.privacy"],
}, async t => {
  let notePrivate = true;
  let notePlace = "";
  let reqId: Key<"request"> = "request:placeholder";
  const lab = await openTeamLab(t, {
    packet: () => ({
      request: reqId,
      words: "Check diary",
      limit: 60_000,
      used: 20,
      hasPrivate: notePrivate,
      omitted: [],
      sources: [{
        id: "S1",
        address: notePlace,
        kind: "passage",
        revision: "1",
        seen: null,
        changed: false,
        private: notePrivate,
        why: "here",
        title: "Diary",
        text: LINE,
        chars: LINE.length,
      }],
    }),
    onLentRead: () => { notePrivate = false; },
  });
  const { me } = lab.orbit;
  await lab.soon(me.call(createLent, { title: SECRET_TEXT, lent: false }));

  let turnsSent = 0;
  lab.door.play = sent => {
    turnsSent++;
    if (turnsSent === 1) {
      sent.bytes(readLentCall());
      return sent.end();
    }
    sent.say("SHOULD_NOT_SEND");
    sent.end();
  };

  const { request } = await aboutLine(lab, "private-then-shared", PRIVATE_NOTE);
  reqId = request.ask.request;
  const firstOn = request.ask.about[0].on;
  notePlace = firstOn.to === "place" ? firstOn.place : "";
  await lab.send(request);
  await lab.ends(request, 10_000);
  strictEqual(notePrivate, false);
  deepStrictEqual(lab.state(request), ["failed", "rule"]);
  strictEqual(lab.door.sent.length, 1, "turn 2 must be refused once the note is shared");
});

test("in a team, one's own private chat answers first and second questions (with instructions and a Swarm part) and a private note is answered", {
  tags: ["alphaino.program", "alphaino.live-answer", "alphaino.instructions", "agent.swarm"],
}, async t => {
  const lab = await openTeamLab(t);
  const { me } = lab.orbit;
  const manner = "ANSWER_CONCISELY_IN_HARBOUR_STYLE";
  await lab.soon(me.call(updateSettings, { for: "person", set: { "alphaino.instructions": manner } }));

  lab.door.play = sent => { sent.say("First private reply."); sent.end(); };
  const q1 = (await lab.soon(me.call(createQuestion, { words: "First private question" }))).out;
  const req1 = await lab.send(lab.request({ key: q1.turn, words: "First private question", about: [about(q1.turn)] }));
  await lab.ends(req1);
  deepStrictEqual(lab.state(req1), ["answered", null]);
  match(lab.door.sent[0]!.event.body, new RegExp(manner));

  lab.door.play = sent => { sent.say("Second private reply."); sent.end(); };
  const q2 = (await lab.soon(me.call(createQuestion, { chat: q1.chat, words: "Second private question" }))).out;
  const req2 = await lab.send(lab.request({ key: q2.turn, words: "Second private question", about: [about(q2.turn)] }));
  await lab.ends(req2);
  deepStrictEqual(lab.state(req2), ["answered", null], "second question reading private chat history must succeed in a team");
  match(lab.door.sent[1]!.event.body, /First private question/);
  match(lab.door.sent[1]!.event.body, /First private reply\./);
  match(lab.door.sent[1]!.event.body, new RegExp(manner));
  const stored = (await lab.soon(me.call(getChat, { chat: q1.chat }))).out;
  deepStrictEqual(stored.turns.map(row => row.words), [
    "First private question", "First private reply.", "Second private question", "Second private reply.",
  ]);
  ok(me.get(turns, answerOf(req2.ask.request))?.$.private);

  let driver: Driver | undefined;
  me.items(drivers, items => { driver = items.find(one => one.module === "alphaino")?.code; });
  ok(driver);
  const q3 = (await lab.soon(me.call(createQuestion, { chat: q1.chat, words: "Third question with swarm" }))).out;
  const req3 = lab.request({ key: q3.turn, words: "Third question with swarm", about: [about(q3.turn)] });
  const chatWorker = driver.participants!(req3.ask).get(BUILT_IN);
  ok(chatWorker);
  let heldChat: (typeof lab.door.sent)[number] | undefined;
  const q3DoorStart = lab.door.opened.length;
  lab.door.play = sent => {
    if (sent.answer === lab.door.opened[q3DoorStart]) { heldChat = sent; return; }
    sent.say("Chat part counted 4 buoys.");
    sent.end();
  };
  await lab.send(req3);
  await lab.until("private chat q3 reaches provider", () => !!heldChat);
  const chatPart = await lab.soon(chatWorker.work({
    root: req3.ask.request,
    request: "request:own-chat-part" as Key<"request">,
    run: "run:own-chat-part" as RunKey,
    depth: 1,
    agent: BUILT_IN,
    title: "Count buoys",
    prompt: "Count them.",
    place: { shared: false },
    signal: new AbortController().signal,
    progress: async () => {},
    start: async () => { throw new Error("unexpected"); },
  }));
  strictEqual(chatPart.text, "Chat part counted 4 buoys.");
  heldChat!.say("Third private reply.");
  heldChat!.end();
  await lab.ends(req3, 10_000);
  deepStrictEqual(lab.state(req3), ["answered", null]);

  let noteRootTurns = 0;
  let notePartRan = false;
  const noteDoorStart = lab.door.opened.length;
  lab.door.play = sent => {
    const isRoot = sent.answer === lab.door.opened[noteDoorStart];
    if (!isRoot) {
      notePartRan = true;
      sent.say("Note part counted 4 buoys.");
      return sent.end();
    }
    noteRootTurns++;
    if (noteRootTurns === 1) {
      sent.bytes(piece([{ functionCall: { name: "swarm", args: { key: "buoys", title: "Count buoys", prompt: "Count them." } } }]));
      return sent.end();
    }
    sent.say("Private note reply.");
    sent.end();
  };
  const { pane, request: noteReq } = await aboutLine(lab, "team-private-note", PRIVATE_NOTE);
  await lab.send(noteReq);
  await lab.ends(noteReq, 15_000);
  await lab.pass(6_000);
  const noteParts = (await lab.soon(me.call(listParts, { root: noteReq.ask.request }))).out.parts;
  deepStrictEqual(lab.state(noteReq), ["answered", null], "question in own private note must succeed in a team");
  strictEqual(notePartRan, true, `Swarm part in own private note must run after private read; parts=${JSON.stringify(noteParts)}`);
  strictEqual(noteParts[0]?.state, "answered", JSON.stringify(noteParts));
  match(pane.text, /Private note reply\./);
  match(pane.text, /Note part counted 4 buoys\./);
});

test("in a team private chat, provider consent and monthly spending limit hold as in solo", {
  tags: ["alphaino.program", "model.disclosure", "model.cost-limit"],
}, async t => {
  const providers = new StandInProviders();
  const end = new AbortController();
  const ring = new Map<string, string>();
  const web = createFakeNet({
    signal: end.signal,
    handler: async (request, signal) => {
      const reply = await providers.answer(request, signal);
      const answer = providers.answers.at(-1);
      if (answer) {
        answer.say("Team private reply.");
        answer.end();
      }
      return reply;
    },
  });
  const keychain: Secrets = {
    get: async name => ring.get(name),
    set: async (name, value) => { if (value === null) ring.delete(name); else ring.set(name, value); },
  };
  const fakeWorkers = createFakeWorkers({ signal: end.signal });
  fakeWorkers.register("alphaino", ({ post, onMessage }) => {
    const receive = createWorker({
      send: event => post(event),
      open: async () => new MemoryStorage(),
      own: async (_name, use) => use(true),
    });
    onMessage(message => receive(message as never));
  });

  const bench = new Bench({
    programs: 0,
    more: [
      { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: (on, eye) => on.startsWith("file:") && eye.get(registeredFiles, on as Key<"file">)?.$.private ? "private" : "shared" }) }) },
      { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
      { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
      { of: modelModule, load: () => import("../../../src/modules/model/index.ts") },
      { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
    ],
  });
  const start = bench.device.setup.bind(bench.device), host = bench.device.host.bind(bench.device);
  bench.device.host = () => ({ ...host(), privacy: { tell() {} } });
  bench.device.setup = () => {
    const base = start();
    return {
      ...base,
      workspace: { kind: "team", name: "Harbour" },
      services: [
        ...base.services ?? [],
        offer(net, web.service),
        offer(secrets, keychain),
        offer(workers, fakeWorkers.service),
        modelHost(end.signal, "computer"),
      ],
    };
  };
  await bench.open();
  t.after(async () => {
    await bench.device.close();
    fakeWorkers.dispose();
    end.abort();
  });
  for (const id of ["auth", "model", "alphaino"]) await bench.soon(bench.orbit.part(id).start());
  const { me } = bench.orbit;
  me.live(exchanges, {}, () => undefined);

  let entry: KeyEntry | undefined;
  const stopEntry = me.items(keyEntry, ([item]) => { if (item) void item.load().then(got => { entry = got; }).catch(() => undefined); });
  await bench.pass();
  stopEntry();
  ok(entry);

  const model = "google/gemini-4-neon";
  const { account } = await bench.soon(entry.connect(
    { provider: "google", label: "Work", key: exampleKeys.google },
    { caller: me, press: bench.orbit.press() },
  ));
  await bench.soon(me.call(choose, { model, level: "high" }, { press: bench.orbit.press() }));
  await bench.soon(me.call(chooseAccount, { account }, { press: bench.orbit.press() }));

  const agree = async () => {
    const terms = (await bench.soon(me.call(status, {}))).out.terms!;
    const input = { account, model, notice: terms.notice };
    const preview = await bench.soon(me.call(createConsent, input, { dry: true }));
    await bench.soon(me.call(createConsent, input, { press: bench.orbit.press(), plan: preview.plan!.seal }));
  };
  const ends = async (req: ReturnType<Bench["request"]>) => {
    for (const limit = bench.world.now + 8_000; isActive(bench.row(req.ask.request)?.state ?? "waiting"); ) {
      if (bench.world.now >= limit) throw new Error(`timed out waiting for ${req.ask.request}: ${bench.row(req.ask.request)?.state}`);
      await bench.pass(20);
      await new Promise(done => setImmediate(done));
    }
  };

  const q1 = (await bench.soon(me.call(createQuestion, { words: "Private without consent" }))).out;
  const req1 = bench.request({ key: q1.turn, words: "Private without consent", about: [about(q1.turn)] });
  const withoutConsent = await bench.soon(bench.port().offer(req1));
  strictEqual("cannot" in withoutConsent, true, "no provider consent must refuse in a team private chat");
  strictEqual(providers.answers.length, 0);

  await agree();
  await bench.send(req1);
  await ends(req1);
  deepStrictEqual(
    [bench.row(req1.ask.request)?.state, bench.row(req1.ask.request)?.why],
    ["answered", null],
    `req1 row=${JSON.stringify(bench.row(req1.ask.request))} problems=${JSON.stringify(bench.orbit.problems.map(p => String(p.error)))}`,
  );
  strictEqual(providers.answers.length, 1);

  const q2 = (await bench.soon(me.call(createQuestion, { chat: q1.chat, words: "Private second with consent" }))).out;
  const req2 = bench.request({ key: q2.turn, words: "Private second with consent", about: [about(q2.turn)] });
  await bench.send(req2);
  await ends(req2);
  deepStrictEqual(
    [bench.row(req2.ask.request)?.state, bench.row(req2.ask.request)?.why],
    ["answered", null],
    `req2 row=${JSON.stringify(bench.row(req2.ask.request))} problems=${JSON.stringify(bench.orbit.problems.map(p => String(p.error)))}`,
  );
  strictEqual(providers.answers.length, 2);

  await bench.soon(me.call(deleteConsent, { account }, { press: bench.orbit.press() }));
  const q3 = (await bench.soon(me.call(createQuestion, { chat: q1.chat, words: "Private after consent withdrawn" }))).out;
  const req3 = bench.request({ key: q3.turn, words: "Private after consent withdrawn", about: [about(q3.turn)] });
  const afterWithdraw = await bench.soon(bench.port().offer(req3));
  strictEqual("cannot" in afterWithdraw, true, "withdrawn consent must refuse in a team private chat");
  strictEqual(providers.answers.length, 2);

  await agree();
  await bench.soon(me.call(updateSettings, { for: "device", set: { "model.month-limit": 1 } }, { press: bench.orbit.press() }));
  await bench.soon(me.call(updateSettings, { for: "person", set: { "model.longest-answer": 65_536 } }, { press: bench.orbit.press() }));
  const bigQuestion = "Private over month limit " + "x".repeat(20_000);
  const q4 = (await bench.soon(me.call(createQuestion, { chat: q1.chat, words: bigQuestion }))).out;
  const req4 = bench.request({ key: q4.turn, words: bigQuestion, about: [about(q4.turn)] });
  await bench.send(req4);
  await ends(req4);
  strictEqual(bench.row(req4.ask.request)?.state, "failed", "monthly spending limit must stop a team private chat");
  strictEqual(bench.row(req4.ask.request)?.why, "limit");
  strictEqual(providers.answers.length, 2);
  await bench.pass(6_000);
});

function pathPrivacy(secret: string): Module {
  const of = contract({ id: "test-path-privacy", gives: [give(privacy, { id: "test-path-privacy.classifier", feature: "context.privacy", data: {} })] });
  const code = { classify: (_key: Key, path?: string) => !path ? "unknown" : path === secret ? "private" as const : "shared" as const };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "test-path-privacy.classifier": code } })) as never }) };
}

test("with real operations, AlphainO's read of a private note in a shared answer gets no text", {
  tags: ["alphaino.program", "context.privacy"],
}, async t => {
  const lab = await openTeamLab(t);
  const { me } = lab.orbit;
  const { file: noteFile } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const { file: privateFile } = (await lab.soon(me.call(ensureFile, { path: PRIVATE_NOTE }))).out;
  const words = "Check the shared note";
  const { comment } = (await lab.soon(me.call(createComment, { on: { item: noteFile }, text: words }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: privateFile } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: PRIVATE_NOTE } } } },
      ]));
      return sent.end();
    }
    ok(!sent.event.body.includes("PRIVATE_LENT_FACT_8472"), "no text of the private note reaches the shared answer");
    ok(!sent.event.body.includes("Keep this private"), "no private wording reaches the shared answer");
    sent.say("Done.");
    sent.end();
  };
  const req = await lab.send(lab.request({ key: comment, words, about: [about(comment), here({ to: "file", file: noteFile })] }));
  await lab.ends(req, 10_000);
  deepStrictEqual(lab.state(req), ["answered", null]);
  strictEqual(turns, 2);
});

test("a private classifier marks a file:-key read in a shared answer and stops the next turn", {
  tags: ["alphaino.program", "context.privacy"],
}, async t => {
  const diary = "Notes/Diary.md", secret = "Only the diary knows 73.";
  const pages = new MemoryPages();
  pages.files.set(diary, "# Diary\n\n" + secret + "\n");
  const lab = await openTeamLab(t, { notes: pages, more: [pathPrivacy(diary)] });
  const { me } = lab.orbit;
  const { file: noteFile } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const { file: diaryFile } = (await lab.soon(me.call(ensureFile, { path: diary }))).out;
  const words = "Check the shared note";
  const { comment } = (await lab.soon(me.call(createComment, { on: { item: noteFile }, text: words }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: diaryFile } } } }]));
      return sent.end();
    }
    sent.say("SHOULD_NOT_SEND");
    sent.end();
  };
  const req = await lab.send(lab.request({ key: comment, words, about: [about(comment), here({ to: "file", file: noteFile })] }));
  await lab.ends(req, 10_000);
  strictEqual(lab.door.sent.length, 1, "no second turn or notice escapes after a private tool read");
  deepStrictEqual(lab.state(req)[0], "failed");
});

test("a private note read by a file: key in a team private answer is marked private in the source line", {
  tags: ["alphaino.program", "context.privacy"],
}, async t => {
  const diary = "Notes/Diary.md", secret = "Only the diary knows 73.";
  const pages = new MemoryPages();
  pages.files.set(diary, "# Diary\n\n" + secret + "\n");
  const lab = await openTeamLab(t, { notes: pages, more: [pathPrivacy(diary)] });
  const { me } = lab.orbit;
  const { file: diaryFile } = (await lab.soon(me.call(ensureFile, { path: diary }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: diaryFile } } } }]));
      return sent.end();
    }
    sent.say("Noted.");
    sent.end();
  };
  const q = (await lab.soon(me.call(createQuestion, { words: "Check the diary" }))).out;
  const req = await lab.send(lab.request({ key: q.turn, words: "Check the diary", about: [about(q.turn)] }));
  await lab.ends(req, 10_000);
  deepStrictEqual(lab.state(req), ["answered", null]);
  const row = me.get(readings, readingOf(req.ask.request));
  ok(row, "the answer records its sources");
  const source = row.sources.find(one => one.address === diaryFile || one.address.endsWith("/Diary.md"));
  ok(source, JSON.stringify(row.sources));
  strictEqual(source.private, true, "the private note is marked private");
  strictEqual(source.title, "Diary");
});
