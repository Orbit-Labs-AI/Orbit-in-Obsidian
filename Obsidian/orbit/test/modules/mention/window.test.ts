import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN, cannot } from "../../../src/contracts/agent.ts";
import { commentModule, commentOf, comments, deleteComment, deleteThread, restoreComment, restoreThread, threads, type ThreadKey } from "../../../src/contracts/comment.ts";
import { editorModule, triggers, type PickedItem, type Sending, type Sent, type TriggerCode, type TriggerFound } from "../../../src/contracts/editor.ts";
import { identityModule, join, listDevices, updateAgent } from "../../../src/contracts/identity.ts";
import { asking, asks, storeSending, linkTo, mentionLink, mentionModule, noWish, sendings, stops, TRIGGER, type Asker, type TermsShown } from "../../../src/contracts/mention.ts";
import { offer, questions, type Key, type Point } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { replyIn, startOn, type Asks } from "../../../src/modules/comment/window/sending.ts";
import { sendFrom } from "../../../src/modules/mention/box.ts";
import type { Row } from "../../../src/modules/mention/list.ts";
import { runsOf, termsKey } from "../../../src/modules/mention/offers.ts";
import { device as signedDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { state } from "../../../src/ui/component.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { mount } from "../../../src/ui/mount.ts";
import { readLink, registerLinks } from "../../../src/ui/shell/links.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Writing } from "../../../src/ui/rich-field/drafts.ts";
import { fakeFrame } from "../../ui/fakes.ts";
import type { MemoryDisk } from "../../kit/world/world.ts";
import { createFakeEditorServices } from "../editor/fake-host.ts";
import { Bench, TASK } from "../agent/bench.ts";
import { labels } from "../agent/desk.ts";

const NOTE = "file:k7m2q9xd4p" as Key;
async function foundRows<T>(found: TriggerFound<T>): Promise<readonly T[]> {
  const value = await found;
  if (!("items" in value)) return value;
  if (!(Symbol.asyncIterator in value.more)) return [...value.items, ...await value.more];
  const out = [...value.items];
  for await (const batch of value.more) out.push(...batch);
  return out;
}

class Window extends Bench {
  readonly opened: string[] = [];
  asker!: Asker;
  list!: TriggerCode<Row>;
  presses = true;
  get terms(): TermsShown { return new Map([[termsKey({ person: this.orbit.me.me, agent: BUILT_IN }, noWish), runsOf(this.program.current)]]); }
  constructor(programs: 0 | 1 | 2 = 1, host?: Screens["host"], kind: "solo" | "team" = "solo", editor?: ReturnType<typeof createFakeEditorServices>) {
    super({ programs, more: [
      labels(() => false),
      ...editor ? [{ of: editorModule, load: () => import("../../../src/modules/editor/index.ts") }] : [],
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
      { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    ] });
    const { device } = this, setup = device.setup.bind(device);
    const seat = { open: async ({ id }: { id: string }) => { this.opened.push(id); }, host: host ?? { ...fakeFrame(), language: state("en" as const) }, pressed: () => device.orbit.press(), stay: (signal: AbortSignal) => device.orbit.stay(device.orbit.me, signal) } as unknown as Screens;
    device.setup = () => { const has = setup(); return { ...has, workspace: { kind, name: "Harbour (team)" }, services: [...has.services ?? [], ...editor?.services ?? [], offer(screens, seat)] }; };
  }
  override async open(): Promise<this> {
    await super.open();
    await this.pass();
    this.orbit.me.live(comments, {}, () => undefined);
    this.orbit.me.live(threads, {}, () => undefined);
    this.asker = await this.given(asking);
    this.list = await this.given(triggers as Point<any, TriggerCode<Row>>);
    await this.pass();
    assert.deepEqual(this.orbit.problems, []);
    return this;
  }
  async given<T>(point: Point<any, T>): Promise<T> {
    let found: Promise<T> | undefined;
    this.orbit.me.items(point, ([one]) => { if (one) found ??= one.load(); });
    await this.pass();
    return await found!;
  }
  async rowsFor(query = ""): Promise<readonly Row[]> { return foundRows(this.list.find({ query, note: "", where: "short", sends: true, inside: [], signal: new AbortController().signal })); }
  withTerms(terms = () => this.terms): Asks {
    const fileOf = async () => NOTE as Key<"file">;
    return { fileOf, bind: field => sendFrom(this.orbit.me, field, {
      asker: this.asker, fileOf, now: () => this.world.now, signal: this.orbit.me.signal,
      press: () => ({ press: this.presses ? this.orbit.press() : undefined, terms: terms() }),
    }) };
  }

  get asks(): Asks { return this.withTerms(); }

  async pick(text: string, from = 0): Promise<PickedItem> {
    const [row] = await this.rowsFor();
    return { id: "p", trigger: TRIGGER, value: this.list.value!(row!)!, text, from, to: from + text.length };
  }
  write(text: string, picks: readonly PickedItem[], key = "k1", lapsed: readonly PickedItem[] = []): Promise<Sent> {
    return this.soon(startOn(this.orbit.me, NOTE, thread => { this.thread = thread; }, this.asks).send(text, { key, picks, lapsed, base: undefined, action: "send", question: "none" } satisfies Sending));
  }
  thread: ThreadKey | undefined;
  stored(): number { return [...this.orbit.me.all(sendings)].length; }
  said(): readonly string[] { return [...this.orbit.me.all(comments)].map(row => row.said.text); }
}
async function teamWindow(host?: Screens["host"]) {
  const bench = new Window(1, host, "team"), signed = await signedDevice(projection());
  const { device } = bench, setup = device.setup.bind(device), base = device.host.bind(device);
  device.host = () => ({ ...base(), device: { id: signed.id } });
  device.setup = () => {
    const given = setup();
    return { ...given, services: [...given.services ?? [], ...deviceServices(signed, { name: "Studio", form: "computer", called: "" })] };
  };
  return bench.open();
}

const failed = (sent: Sent): string => { assert.ok("failed" in sent, JSON.stringify(sent)); return sent.failed; };

test("AlphainO is in the list from the first day, and can be asked once something on this device runs it", { tags: ["mention.choose"] }, async () => {
  for (const [programs, can] of [[0, false], [1, true], [2, false]] as const) {
    const bench = await new Window(programs).open();
    assert.deepEqual((await bench.rowsFor()).map(row => row.is === "agent" && [row.name, row.agent.person, row.agent.agent, row.can]), [["AlphainO", bench.orbit.me.me, BUILT_IN, can]]);
  }
});

test("the picked agent uses the team owner in the note and distinguishes two local agents on the Send line", { tags: ["mention.choose", "mention.recipients"] }, async () => {
  const { host, win, dispose } = domHost(), bench = await teamWindow(host);
  try {
    const asking = { query: "", note: "", where: "short" as const, sends: true, inside: [], signal: new AbortController().signal };
    const { orbit, list } = bench;
    assert.equal(list.text((await bench.rowsFor())[0]!, asking), "@AlphainO ");
    await bench.soon(orbit.me.call(join, { name: "Ada" }, { press: orbit.press() }));
    await bench.pass();
    assert.equal(list.text((await bench.rowsFor())[0]!, asking), "@{Ada@AlphainO} ");
    await orbit.me.call(listDevices, {});
    await bench.soon(orbit.me.call(updateAgent, { agent: "agent:second", name: "AlphainO" }, { press: orbit.press() }));
    await bench.pass();
    const labels = (await bench.rowsFor()).filter(row => row.is === "agent").map(row => {
      const el = win.document.createElement("div");
      list.show(row, el);
      return el.querySelector(".suggestion-note")!.textContent!;
    });
    assert.match(labels.join(" "), /Ada/);
    assert.notEqual(labels[0]!.split(" · ")[0], labels[1]!.split(" · ")[0]);
    const pick = await bench.pick("@AlphainO"), line = win.document.createElement("div");
    list.strip!([pick], line, () => {}, { text: pick.text, picks: [pick], lapsed: [] });
    await bench.pass();
    assert.match(line.textContent!, /AlphainO \(Ada/);
    assert.doesNotMatch(labels.join(" ") + line.textContent, /agent:second/);
    assert.equal(bench.program.runs.length, 0);
  } finally { await bench.device.close(); dispose(); }
});

test("Send with an agent that was picked writes the comment and asks once; about it stand the comment and its note", { tags: ["mention.ask"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO");
  assert.deepEqual(await bench.write("@AlphainO How many boats?", [pick]), { done: true, made: commentOf("k1") });
  assert.deepEqual(bench.said(), ["@AlphainO How many boats?"]);
  assert.equal(bench.program.runs.length, 1);
  const { ask } = bench.program.runs[0]!;
  assert.deepEqual(ask.about.map(({ on, why }) => [on, why]), [[{ to: "item", item: commentOf("k1") }, "here"], [{ to: "file", file: NOTE }, "here"]]);
  assert.deepEqual([ask.words, ask.answer, bench.stored()], ["@AlphainO How many boats?", "reply", 0]);
  assert.deepEqual(await bench.write("@AlphainO How many boats?", [pick]), { done: true, made: commentOf("k1") }, "sent again after a lost answer, it is the same comment");
  assert.deepEqual([bench.said().length, bench.program.runs.length], [1, 1]);
});

test("a reply on a task asks about its thread and the task too, so that what is read is known before the reply stands there", { tags: ["mention.ask"] }, async () => {
  const bench = await new Window().open(), task = TASK;
  await bench.soon(startOn(bench.orbit.me, task, thread => { bench.thread = thread; }, bench.asks).send("Which first?", { key: "t", picks: [], lapsed: [], base: undefined, action: "send", question: "none" }));
  assert.equal(bench.program.runs.length, 0);
  assert.equal(bench.orbit.me.get(threads, bench.thread!)?.on, task);
  const sent = await bench.soon(replyIn(bench.orbit.me, bench.thread!, bench.asks).send("请@AlphainO 看一下", { key: "r", picks: [await bench.pick("@AlphainO", 1)], lapsed: [], base: undefined, action: "send", question: "none" }));
  assert.ok("done" in sent);
  assert.deepEqual(bench.program.runs[0]!.ask.about.map(({ on }) => on), [{ to: "item", item: commentOf("r") }, { to: "item", item: bench.thread }, { to: "item", item: task }]);
});

test("a stale reply box does not offer a hidden discussion or its task to an agent", { tags: ["mention.ask"] }, async () => {
  const bench = await new Window().open(), me = bench.orbit.me;
  await bench.write("Question", []);
  const thread = bench.thread!, reply = replyIn(me, thread, bench.asks), offers: string[] = [];
  const terms = bench.program.terms;
  bench.program.terms = async (...args) => { offers.push(args[0].ask.words); return terms(...args); };
  await bench.soon(me.call(deleteThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  const sent = await bench.soon(reply.send("@AlphainO check", { key: "gone", picks: [await bench.pick("@AlphainO")], lapsed: [], base: undefined, action: "send", question: "none" }));
  assert.ok("failed" in sent);
  assert.deepEqual(offers, []);
  await bench.device.close();
});

test("a generated name link opens Identity and devices through the read-only shell and never sends", { tags: ["mention.names", "mention.name-button"] }, async () => {
  const bench = await teamWindow(), { orbit, list } = bench;
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>(), refused: unknown[] = [];
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, [mentionModule], () => orbit, message => refused.push(message));
  try {
    await bench.soon(orbit.me.call(join, { name: "Ada _lab" }, { press: orbit.press() }));
    await bench.pass();
    const row = (await bench.rowsFor())[0]!, text = list.text(row, { query: "", note: "", where: "short", sends: true, inside: [], signal: new AbortController().signal })!;
    const address = /\]\((obsidian:\/\/orbit\?[^()]+)\)/.exec(text)?.[1];
    assert.ok(address);
    assert.equal(mentionLink.data.invokes.does, "read");
    assert.deepEqual(readLink(mentionLink, address), { target: { to: "agent", person: orbit.me.me, agent: BUILT_IN } });
    const params = Object.fromEntries(new URL(address).searchParams);
    assert.equal(params.vault, "Harbour (team)");
    const open = handlers.get("orbit")!;
    await bench.soon(open(params));
    assert.deepEqual(bench.opened, ["identity.page"]);
    assert.deepEqual(refused, []);
    await bench.soon(open({ ...params, target: JSON.stringify({ to: "agent", person: "somebody-else", agent: BUILT_IN }) }));
    await bench.soon(open({ ...params, target: JSON.stringify({ to: "agent", person: orbit.me.me, agent: "gone" }) }));
    await bench.soon(open({ ...params, vault: "Elsewhere" }));
    assert.equal(refused.length, 3);
    assert.deepEqual(bench.opened, ["identity.page"]);
    assert.deepEqual([bench.program.runs.length, bench.stored(), bench.program.asked], [0, 0, 0]);
  } finally { await bench.device.close(); }
});

test("a pasted name, an old form and a name that was taken out of the request ask nobody", { tags: ["mention.names", "mention.recipients"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO"), out = { ...pick, value: JSON.stringify({ ...JSON.parse(pick.value), ask: false }) };
  const link = `[@AlphainO](${linkTo({ to: "agent", person: bench.orbit.me.me, agent: BUILT_IN })})`;
  for (const [at, text] of ["@AlphainO now", link, "@ada", "@{old name}", "@ada@AlphainO@opus"].entries()) assert.ok("done" in await bench.write(text, [], `n${at}`));
  assert.ok("done" in await bench.write("@AlphainO now", [out], "out"));
  assert.deepEqual([bench.said().length, bench.program.runs.length, bench.stored()], [6, 0, 0]);
});

test("where no agent can work, a Send is only a Send", { tags: ["mention.ask"] }, async () => {
  const bench = await new Window(0).open();
  assert.deepEqual(await bench.write("@AlphainO How many?", [await bench.pick("@AlphainO")]), { done: true, made: commentOf("k1") });
  assert.deepEqual([bench.said().length, bench.stored()], [1, 0]);
});

test("a picked name that fell into code or was lost stops the Send in words, before anything is written", { tags: ["mention.recipients"] }, async () => {
  const bench = await new Window().open(), text = "`@AlphainO` how many?", inCode = await bench.pick("@AlphainO", 1);
  assert.match(failed(await bench.write(text, [inCode])), /@AlphainO 不会收到请求/);
  assert.match(failed(await bench.write("How many?", [], "k2", [{ ...inCode, from: 0, to: 0 }])), /@AlphainO 不会收到请求/);
  assert.deepEqual([bench.said(), bench.program.runs.length, bench.stored()], [[], 0, 0]);
});

test("why the agent can't work is said in the words of whoever refused, and nothing is written", { tags: ["mention.ask", "model.why-not"] }, async () => {
  const bench = await new Window().open(), says = { zh: "还没有选择模型。", en: "No model has been chosen yet." };
  bench.program.terms = async () => { throw cannot("unavailable", says); };
  assert.equal(failed(await bench.write("@AlphainO How many?", [await bench.pick("@AlphainO")])), says.zh);
  assert.deepEqual([bench.said(), bench.program.runs.length, bench.stored()], [[], 0, 0]);
});

test("a press before the line has shown its terms writes nothing; once they stand there the next press goes out", { tags: ["mention.recipients"] }, async t => {
  const { win, host, dispose } = domHost();
  t.after(dispose);
  const bench = await new Window(1, host).open(), pick = await bench.pick("@AlphainO");
  const send = (terms: TermsShown) => bench.soon(startOn(bench.orbit.me, NOTE, () => {}, bench.withTerms(() => terms)).send("@AlphainO boats?", { key: "k1", picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" }));
  assert.equal(failed(await send(bench.asker.terms())), stops.terms.zh);
  assert.deepEqual([bench.said(), bench.program.runs.length, bench.stored()], [[], 0, 0]);
  assert.deepEqual(bench.asker.terms(), new Map());
  const place = win.document.createElement("div");
  win.document.body.append(place);
  bench.list.strip!([pick], place, () => {}, { text: "@AlphainO boats?", picks: [pick], lapsed: [] });
  await bench.pass();
  assert.deepEqual(bench.asker.terms(), bench.terms);
  assert.ok("done" in await send(bench.asker.terms()));
  assert.equal(bench.program.runs.length, 1);
});

test("replacing the composer with a reply field after posting keeps the approved request", { tags: ["mention.ask"] }, async t => {
  const { win, host, dispose } = domHost();
  t.after(dispose);
  const bench = await new Window(1, host).open(), pick = await bench.pick("@AlphainO");
  const text = "@AlphainO boats?", element = win.document.createElement("div"), strip = win.document.createElement("div");
  win.document.body.append(element);
  element.append(strip);
  let replace = (): void => {};
  const { send } = startOn(bench.orbit.me, NOTE, () => { replace(); element.remove(); }, {
    fileOf: bench.asks.fileOf,
    bind: field => bench.asker.box.send(element, { own: end => replace = end }, field),
  });
  bench.list.strip!([pick], strip, () => {}, { text, picks: [pick], lapsed: [] });
  await bench.pass();
  element.dispatchEvent(new win.Event("click", { bubbles: true }));
  const result = await bench.soon(send(text, { key: "posted", picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" }));
  assert.deepEqual(result, { done: true, made: commentOf("posted") });
  assert.deepEqual([element.isConnected, bench.said(), bench.program.runs.length, bench.stored()], [false, [text], 1, 0]);
});

test("a second Send of the same draft while the first is leaving is refused in words", { tags: ["mention.ask"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO"), { terms } = bench.program;
  let go = (): void => {};
  const wait = new Promise<void>(resolve => { go = resolve; });
  bench.program.terms = async (...all) => { await wait; return terms(...all); };
  const writes = startOn(bench.orbit.me, NOTE, () => {}, bench.asks), sending = { key: "k1", picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" } as const;
  const first = writes.send("@AlphainO boats?", sending), second = await bench.soon(writes.send("@AlphainO boats?", sending));
  assert.equal(failed(second), stops.leaving.zh);
  go();
  assert.ok("done" in await bench.soon(first));
  assert.deepEqual([bench.said().length, bench.program.runs.length], [1, 1]);
});

test("even a source-free sending saved by an agent starts no work and cannot be retried without a press", { tags: ["mention.unasked"] }, async () => {
  const bench = await new Window().open(), person = bench.orbit.me.me, key = "k1";
  const agent = bench.orbit.as({ person, agent: { id: BUILT_IN } }, "agent");
  const planned = asks({ key, asker: person, words: "boats?", names: [], answer: "reply", to: [{ agent: { person, agent: BUILT_IN }, wish: null }],
    about: [{ on: { to: "file", file: NOTE as Key<"file"> }, seen: "v1", words: "boats", why: "here" }] });
  const at = new Date(bench.world.now).toISOString(), until = new Date(bench.world.now + 86_400_000).toISOString();
  await bench.soon(agent.call(storeSending, { key, source: null, asks: planned, at, until }));
  await bench.pass();
  const [left] = await bench.soon(bench.asker.unfinished());
  assert.equal(left?.open.length, 1);
  await bench.soon(bench.asker.again(key, bench.terms));
  await bench.pass();
  assert.deepEqual([bench.rows(), bench.program.runs, bench.said(), [...bench.orbit.me.all(questions)]], [[], [], [], []]);
  assert.equal(bench.stored(), 1);
});

test("without a real press the words go out, nobody is asked, and one press on Ask now makes up for it", { tags: ["mention.unasked"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO");
  bench.presses = false;
  assert.ok("done" in await bench.write("@AlphainO boats?", [pick]));
  assert.deepEqual([bench.said().length, bench.program.runs.length, bench.stored()], [1, 0, 1]);
  const [left] = await bench.soon(bench.asker.unfinished());
  assert.deepEqual([left!.sending.source, left!.open.length], [commentOf("k1"), 1]);
  const out = await bench.soon(bench.asker.again("k1", bench.terms, undefined, bench.orbit.press()));
  assert.ok("asked" in out && out.asked.length === 1, JSON.stringify(out));
  assert.deepEqual([bench.program.runs.length, bench.stored()], [1, 0]);
});

test("Ask now cannot send or display a pending request from a deleted comment or thread until restored", { tags: ["mention.unasked"] }, async () => {
  for (const whole of [false, true]) {
    const { host, life, win, dispose } = domHost();
    const bench = await new Window(1, host).open(), pick = await bench.pick("@AlphainO");
    bench.presses = false;
    assert.ok("done" in await bench.write("@AlphainO private cargo?", [pick]));
    const me = bench.orbit.me, comment = commentOf("k1"), thread = bench.thread!;
    const revision = () => me.get(threads, thread)!.$.revision;
    if (whole) await bench.soon(me.call(deleteThread, { thread }, { expect: revision() }));
    else await bench.soon(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, revision()] }));
    const again = () => bench.soon(bench.asker.again("k1", bench.terms, undefined, bench.orbit.press()));
    assert.equal((await bench.soon(bench.asker.unfinished())).length, 0);
    const box = win.document.createElement("div");
    life.own(bench.asker.box.under(comment, box));
    await bench.pass();
    assert.equal(box.textContent, "");
    assert.ok("stopped" in await again());
    assert.deepEqual([bench.program.runs.length, bench.stored()], [0, 1]);
    if (whole) await bench.soon(me.call(restoreThread, { thread }, { expect: revision() }));
    else await bench.soon(me.call(restoreComment, { comment }, { expect: bench.orbit.store.lookUp.deleted(comments, comment)!.$.revision }));
    assert.equal((await bench.soon(bench.asker.unfinished())).length, 1);
    await bench.pass();
    await new Promise(done => setImmediate(done));
    assert.match(box.textContent!, /not asked yet|还没有请求/);
    dispose();
    assert.ok("asked" in await again());
    assert.deepEqual([bench.program.runs.length, bench.stored()], [1, 0]);
    await bench.device.close();
  }
});

test("under a posted comment stand both facts, that it is posted and why the agent wasn't asked, and the reason follows each further try", { tags: ["mention.unasked", "model.why-not"] }, async () => {
  const { host, life, win, dispose } = domHost(), bench = await new Window(1, host).open(), pick = await bench.pick("@AlphainO"), { terms } = bench.program, at = commentOf("k1");
  let looks = 0;
  const reasons = [{ zh: "这个密钥刚刚失效。", en: "This key has just expired." }, { zh: "这个模型已停用", en: "This model has been retired" }];
  bench.program.terms = async (...of) => { if (of[0].ask.about[0].on.to === "item" && of[0].ask.about[0].on.item === at && ++looks % 2 === 0) throw cannot("unavailable", reasons[looks / 2 - 1]); return terms(...of); };
  assert.ok("done" in await bench.write("@AlphainO boats?", [pick]));
  assert.deepEqual([bench.said().length, bench.program.runs.length], [1, 0]);
  const el = win.document.createElement("div");
  life.own(bench.asker.box.under(at, el));
  const reads = async (en: RegExp, zh: RegExp): Promise<void> => {
    await bench.pass();
    for (const [language, says] of [["en", en], ["zh", zh]] as const) {
      (host.language as ReturnType<typeof state<string>>).value = language;
      await new Promise(done => setImmediate(done));
      assert.match(el.textContent!, says);
    }
  };
  await reads(/Your comment is posted\. AlphainO: not asked yet\. This key has just expired\.(?!\.)/, /评论已发表，还没有请求 AlphainO：这个密钥刚刚失效。(?!。)/);
  await bench.soon(bench.asker.again("k1", bench.terms, undefined, bench.orbit.press()));
  await reads(/not asked yet\. This model has been retired\./, /这个模型已停用。/);
  bench.program.terms = terms;
  await bench.soon(bench.asker.again("k1", bench.terms, undefined, bench.orbit.press()));
  await bench.pass();
  assert.deepEqual([el.textContent, bench.program.runs.length], ["", 1]);
  dispose();
});

test("Ask now after a restart is held to the terms beside it: unread or changed meanwhile, nothing goes out until they were shown", { tags: ["mention.unasked", "mention.recipients"] }, async t => {
  for (const isRead of [false, true]) {
    const { win, host, dispose } = domHost();
    t.after(dispose);
    const bench = await new Window(1, host).open(), pick = await bench.pick("@AlphainO"), was = bench.terms;
    bench.presses = false;
    await bench.write("@AlphainO boats?", [pick]);
    await bench.device.close();
    await bench.open();
    bench.program.current = { ...bench.program.current, account: "account-2" };
    const press = (terms: TermsShown) => bench.soon(bench.asker.again("k1", terms, undefined, bench.orbit.press()));
    const out = await press(isRead ? was : bench.asker.terms());
    assert.equal("stopped" in out && out.stopped, "terms");
    assert.deepEqual([bench.program.runs.length, bench.stored()], [0, 1]);
    const [left] = await bench.soon(bench.asker.unfinished());
    const place = win.document.createElement("div");
    win.document.body.append(place);
    const stopLine = bench.asker.line(left!.open, place);
    t.after(stopLine);
    await bench.pass();
    const next = await press(bench.asker.terms());
    assert.ok("asked" in next && next.asked.length === 1, JSON.stringify(next));
    assert.deepEqual([bench.program.runs.map(({ terms }) => terms.account), bench.stored()], [["account-2"], 0]);
  }
});

test("a Send that is repeated for a comment that already stands is held to the terms as well", { tags: ["mention.unasked", "mention.recipients"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO");
  bench.presses = false;
  await bench.write("@AlphainO boats?", [pick]);
  bench.presses = true;
  const { terms } = bench.program;
  bench.program.terms = async (...all) => ({ ...await terms(...all), account: "account-2" });
  bench.thread = undefined;
  assert.equal(failed(await bench.write("@AlphainO boats?", [pick])), stops.terms.zh);
  assert.equal(bench.thread, undefined);
  assert.deepEqual([bench.said().length, bench.program.runs.length, bench.stored()], [1, 0, 1]);
});

test("a restored Send must match the posted comment before it can retry the stored request", { tags: ["mention.unasked", "comment.send-once"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO");
  bench.presses = false;
  await bench.write("@AlphainO boats?", [pick]);
  bench.device.cut("killed");
  await bench.open();
  bench.presses = true;
  assert.ok("failed" in await bench.write("@AlphainO trains?", [pick]));
  assert.deepEqual([bench.said(), bench.program.runs.length, bench.stored()], [["@AlphainO boats?"], 0, 1]);
  const retry = await bench.write("@AlphainO boats?", [pick]);
  assert.ok("done" in retry);
  assert.deepEqual([bench.said().length, bench.program.runs.length, bench.stored()], [1, 1, 0]);
  await bench.device.close();
});

test("discard survives a kill: neither Ask now nor a restored Send revives the withdrawn request", { tags: ["mention.unasked", "comment.send-once"] }, async () => {
  const bench = await new Window().open(), pick = await bench.pick("@AlphainO");
  bench.presses = false;
  await bench.write("@AlphainO boats?", [pick]);
  bench.device.cut("killed");
  await bench.open();
  assert.equal((await bench.soon(bench.asker.unfinished())).length, 1);
  assert.equal(await bench.soon(bench.asker.discard("k1")), null);
  bench.device.cut("killed");
  await bench.open();
  bench.presses = true;
  assert.deepEqual(await bench.soon(bench.asker.unfinished()), []);
  assert.deepEqual(await bench.soon(bench.asker.again("k1", bench.terms, undefined, bench.orbit.press())), { stopped: "sent" });
  assert.ok("done" in await bench.write("@AlphainO boats?", [pick]));
  assert.deepEqual([bench.said().length, bench.program.runs.length, bench.stored()], [1, 0, 0]);
  await bench.device.close();
});

const drafting = () => {
  const editor = createFakeEditorServices();
  return { bench: new Window(1, undefined, "solo", editor), editor };
};

for (const reply of [false, true]) test(`a kill around each write or at 0/50/500 ms leaves one ${reply ? "reply in its thread" : "comment on its note"} or its draft, never a replay`, {
  tags: ["comment.send-once", "comment.drafts", "mention.unasked"],
}, async t => {
  const { bench, editor } = drafting();
  await bench.open();
  if (reply) await bench.write("Which boats?", [], "root");
  const thread = bench.thread, text = "@AlphainO 哪条船？";
  const destination = (app: Window) => thread ? replyIn(app.orbit.me, thread, app.asks) : startOn(app.orbit.me, NOTE, () => {}, app.asks);
  const box = destination(bench), writing = new Writing(editor.store(), box.draft, { now: () => bench.world.now, after: bench.world.later.bind(bench.world) });
  const post = async (field: Writing, send: typeof box.send, key: string) => {
    field.sending = key;
    assert.equal(await field.flush(), "kept");
    field.sendingQuestion = "none";
    assert.equal(await field.flush(), "kept");
    const sent = await send(field.text, { key, picks: field.picks, lapsed: field.lapsed, base: undefined, action: "send", question: "none" });
    assert.ok("done" in sent, JSON.stringify(sent));
    await field.confirmSent(field.text);
  };
  writing.text = text;
  const picks = [await bench.pick("@AlphainO")];
  writing.picks = picks;
  writing.touch();
  assert.equal(await bench.soon(writing.flush()), "kept");

  const image = (disk: MemoryDisk) => disk.names().map(path => [path, disk.peek(path)!] as const);
  const capture = () => ({ disk: image(bench.device.disk), local: image(bench.device.local), runs: bench.program.runs.length });
  const cuts = new Map<string, ReturnType<typeof capture>>();
  const kill = () => {
    const state = capture();
    cuts.set(JSON.stringify(state), state);
  };
  let writes = 0;
  for (const disk of [bench.device.disk, bench.device.local]) {
    for (const method of ["write", "rename", "remove", "flush"] as const) {
      const change = disk[method].bind(disk);
      t.mock.method(disk, method, async (path: string, value: string) => {
        kill();
        await change(path, value);
        writes++;
        kill();
      });
    }
  }
  kill();
  for (const ms of [50, 500]) bench.world.later(ms, kill);
  await bench.soon(post(writing, box.send, "first"));
  t.mock.restoreAll();
  assert.ok(writes > 0);
  assert.equal(bench.program.runs.length, 1);
  await bench.device.close();

  let pending = 0, drafts = 0;
  for (const cut of cuts.values()) {
    const { bench: app, editor: host } = drafting();
    for (const name of ["disk", "local"] as const) for (const [path, bytes] of cut[name]) app.device[name].put(path, bytes);
    await app.open();
    const reopened = destination(app), field = new Writing(host.store(), reopened.draft, { now: () => app.world.now, after: app.world.later.bind(app.world) });
    await app.soon(field.load(found => field.adopt(found)));
    const waiting = await app.soon(app.asker.unfinished());
    assert.equal(app.program.runs.length, 0, "reopening must not ask");
    const posted = app.said().includes(text);
    assert.ok(posted || field.text === text);
    if (field.mine) {
      assert.equal(field.text, text);
      if (posted) assert.equal(field.sending, "first");
      assert.deepEqual(field.picks, picks);
      drafts++;
    }
    if (waiting.length) {
      assert.ok(posted);
      assert.equal(waiting[0]!.sending.source, commentOf("first"));
      const again = await app.soon(app.asker.again("first", app.terms, undefined, app.orbit.press()));
      assert.ok("asked" in again && again.asked.length === 1, JSON.stringify(again));
      pending++;
    } else if (field.mine) await app.soon(post(field, reopened.send, field.sending ?? "retry"));
    const copies = [...app.orbit.me.all(comments)].filter(row => row.said.text === text);
    assert.equal(copies.length, 1);
    const postedIn = copies[0]!.thread;
    assert.ok(postedIn);
    assert.equal(app.orbit.me.get(threads, postedIn)!.on, NOTE);
    if (thread) assert.equal(postedIn, thread);
    assert.equal(app.rows().length, 1);
    assert.ok(cut.runs + app.program.runs.length <= 1);
    await app.device.close();
  }
  assert.ok(pending && drafts);
  t.diagnostic(`${writes} disk operations, ${cuts.size} distinct kill states, ${drafts} drafts, ${pending} offered retries`);
});
