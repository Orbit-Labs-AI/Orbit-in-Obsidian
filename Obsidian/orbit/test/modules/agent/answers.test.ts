import assert from "node:assert/strict";
import { test } from "node:test";
import type { Handoff, Why } from "../../../src/contracts/agent.ts";
import { offer, Refusal } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { answers, dropAnswer, keepAnswer, placeAnswer, viewAnswer } from "../../../src/contracts/answer.ts";
import { requestsOn } from "../../../src/contracts/agent.ts";
import { commentOf, comments, createComment, deleteComment, deleteThread, replyTo, resolveThread, restoreComment, restoreThread, threads } from "../../../src/contracts/comment.ts";
import type { Key } from "../../../src/kernel/index.ts";
import { TASK } from "./bench.ts";
import { Desk, no, refused, SECRET, TEXT } from "./desk.ts";

test("the answer to a question in a comment stands once in its thread, under the name of the agent and this run", { tags: ["agent.answer-in-note", "agent.once"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), sent = await desk.ask(question);
  const [answer, more] = desk.by(TEXT), [handoff] = desk.program.runs;
  assert.ok(answer && !more);
  assert.equal(answer.comment, commentOf(`${sent.ask.request}/reply`));
  assert.equal(answer.after, question);
  assert.equal(answer.thread, desk.orbit.me.get(comments, question)?.thread);
  assert.deepEqual(answer.$.made.by, { person: "ada", agent: { id: "alphaino", model: "small-1", session: handoff!.run } });
  assert.deepEqual([desk.state(sent), desk.row(sent.ask.request)?.answer, desk.ends], [["answered", null], answer.comment, [null]]);
  assert.equal(desk.kept(sent), undefined);
});

test("a question on a task gets its answer in the comments of the task, and one in a resolved thread opens it again", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open();
  await desk.ask(TASK);
  const [answer] = desk.by(TEXT);
  assert.equal(desk.orbit.me.get(threads, answer!.thread!)?.on, TASK);
  const other = await new Desk().open(), question = await other.question(), thread = other.orbit.me.get(comments, question)!.thread!;
  await other.soon(other.orbit.me.call(resolveThread, { thread }, { expect: other.orbit.me.get(threads, thread)!.$.revision }));
  await other.ask(thread);
  assert.deepEqual([other.by(TEXT).length, other.orbit.me.get(threads, thread)?.resolved ?? null], [1, null]);
});

test("without the right to write, the answer is kept with the reason, and one click writes it once the right is back", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question);
  assert.deepEqual([desk.by(TEXT).length, desk.state(sent), desk.ends], [0, ["failed", "not-placed"], ["not-placed"]]);
  const view = await desk.look(sent);
  assert.deepEqual([view.text, view.why, view.says?.en, view.whole], [TEXT, "refused", "No right", true]);
  await assert.rejects(desk.place(sent, view.seen!), refused("unplaced"));
  assert.equal(desk.kept(sent)?.says?.en, "No right");
  desk.gate.may = () => ({ yes: true });
  await assert.rejects(desk.place(sent, view.seen!), refused("moved"));
  await desk.place(sent, (await desk.look(sent)).seen!);
  assert.deepEqual([desk.by(TEXT).length, desk.by(TEXT)[0]!.$.made.by?.agent?.id, desk.kept(sent)], [1, "alphaino", undefined]);
  await assert.rejects(desk.place(sent, view.seen!), refused("no-answer"));
});

test("a place that refuses keeps the answer: a private target, a thread that is gone, somebody else's words under the key", { tags: ["agent.answer-in-note", "agent.once"] }, async () => {
  const hidden = await new Desk().open(), question = await hidden.question();
  hidden.gate.privacy = "private";
  const sent = await hidden.ask(question);
  assert.deepEqual([hidden.by(TEXT).length, hidden.state(sent)[1], hidden.kept(sent)?.why], [0, "not-placed", "refused"]);
  const gone = await new Desk().open(), lost = await gone.ask("comment:nowhere" as Key);
  assert.deepEqual([gone.by(TEXT).length, gone.kept(lost)?.text], [0, TEXT]);
  const taken = await new Desk().open(), asked = await taken.question(), request = taken.request({ about: [{ on: { to: "item", item: asked }, seen: null, words: null, why: "here" }] });
  await taken.soon(taken.orbit.me.call(createComment, { on: { item: TASK }, text: TEXT, comment: commentOf(`${request.ask.request}/reply`) }));
  await taken.send(request);
  await taken.pass();
  assert.deepEqual([taken.by(TEXT).length, taken.by(TEXT)[0]!.$.made.by?.agent, taken.state(request), taken.kept(request)?.text], [1, undefined, ["failed", "not-placed"], TEXT]);
});

test("a deleted question or thread gives an answer no guessed destination, but keeps the draft", { tags: ["agent.answer-in-note"] }, async () => {
  for (const via of ["deleted comment", "covered comment", "thread"]) {
    const desk = await new Desk().open(), comment = await desk.question();
    const me = desk.orbit.me, row = me.get(comments, comment)!, thread = row.thread!;
    const revision = me.get(threads, thread)!.$.revision;
    if (via === "deleted comment") await desk.soon(me.call(deleteComment, { comment }, { expect: [row.$.revision, revision] }));
    else await desk.soon(me.call(deleteThread, { thread }, { expect: revision }));
    const sent = await desk.ask(via === "thread" ? thread : comment);
    const kept = desk.kept(sent);
    assert.deepEqual([desk.by(TEXT).length, kept?.text, kept?.to, (await desk.look(sent)).seen], [0, TEXT, null, null], via);
    await desk.device.close();
  }
});

test("a reply target deleted mid-answer before finishing or stopping stays gone across restart, and can be used after restoration", { tags: ["agent.answer-in-note"] }, async () => {
  for (const whole of [false, true]) for (const stopped of [false, true]) {
    const desk = await new Desk().open(), comment = await desk.question(), pause = Promise.withResolvers<void>();
    const me = desk.orbit.me, thread = me.get(comments, comment)!.thread!;
    desk.program.work = async handoff => {
      const draft = desk.begin(handoff);
      draft.say(TEXT);
      await pause.promise;
      return desk.end(draft);
    };
    const sent = await desk.ask(comment);
    const revision = me.get(threads, thread)!.$.revision;
    if (whole) await desk.soon(me.call(deleteThread, { thread }, { expect: revision }));
    else await desk.soon(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, revision] }));
    if (stopped) await desk.soon(desk.port().stop(sent.ask.request));
    pause.resolve();
    await desk.pass();
    assert.equal(desk.by(TEXT).length, 0);
    if (!stopped) assert.equal(desk.kept(sent)?.why, "gone");
    await desk.device.close();
    await desk.open();
    const view = await desk.look(sent);
    assert.deepEqual([view.text, view.why, view.seen], [TEXT, "gone", null]);
    const again = desk.orbit.me;
    if (whole) await desk.soon(again.call(restoreThread, { thread }, { expect: again.get(threads, thread)!.$.revision }));
    else await desk.soon(again.call(restoreComment, { comment }, { expect: desk.orbit.store.lookUp.deleted(comments, comment)!.$.revision }));
    const restored = await desk.look(sent);
    assert.ok(restored.seen);
    await desk.place(sent, restored.seen);
    assert.equal(desk.by(TEXT)[0]?.after, comment);
    await desk.device.close();
  }
});

test("Stop posts only the words already shown, even when the program goes on", { tags: ["agent.answer-in-note", "agent.stop"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), gate = Promise.withResolvers<void>();
  desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say("Twelve la"); await gate.promise; draft.say(TEXT); return desk.end(draft); };
  const sent = await desk.ask(question);
  await desk.soon(desk.port().stop(sent.ask.request));
  gate.resolve();
  await desk.pass();
  assert.equal(desk.orbit.me.get(answers, sent.ask.request)?.whole, false);
  assert.deepEqual([desk.by("Twelve la").length, desk.state(sent)[0]], [1, "stopped"]);
});

test("only the live run of a request may answer: not a second draft, a past run or a made-up one", { tags: ["agent.once"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  let second: unknown, late: Promise<Why | null> | undefined;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    try { desk.begin(handoff); } catch (error) { second = error; }
    draft.say(TEXT);
    await desk.end(draft);
    late = draft.finish();
    return null;
  };
  await desk.ask(question);
  assert.ok(refused("over")(second));
  assert.equal(await late, null);
  const [past] = desk.program.runs, signal = new AbortController().signal;
  for (const handoff of [past!, { ...past!, signal }]) assert.throws(() => desk.answering.begin(handoff), refused("over"));
  assert.equal(desk.by(TEXT).length, 1);
});

test("the run, the author and the place are those of the issued handoff: a copy that says otherwise is refused, and a changed one changes nothing", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const wrong: Record<string, (handoff: Handoff, desk: Desk, other: Key) => Partial<Handoff>> = {
    same: () => ({}), session: () => ({ session: "other" }), run: () => ({ run: "run:other" as Handoff["run"] }),
    author: ({ by }) => ({ by: { ...by, agent: { ...by.agent!, session: "run:other" } } }), agent: ({ by }) => ({ by: { ...by, agent: { ...by.agent!, id: "other" } } }),
    place: (_, desk, item) => ({ ask: desk.request({ about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }] }).ask }),
  };
  for (const [what, change] of Object.entries(wrong)) {
    const desk = await new Desk().open(), question = await desk.question(), other = await desk.question("Another?", "other"), codes: unknown[] = [];
    desk.program.work = async handoff => {
      try { desk.begin({ ...handoff, ...change(handoff, desk, other) }); } catch (error) { codes.push((error as { code?: string }).code); }
      try { (handoff.by.agent as { id: string }).id = "other"; } catch { codes.push("frozen"); }
      const draft = desk.begin(handoff);
      draft.say(TEXT);
      return desk.end(draft);
    };
    const sent = await desk.ask(question), [answer, more] = desk.by(TEXT);
    assert.equal(codes[0], "over", what);
    assert.ok(answer && !more, what);
    assert.deepEqual([answer.after, answer.$.made.by?.agent?.id, answer.$.made.by?.agent?.session], [question, "alphaino", desk.row(sent.ask.request)?.run], what);
  }
});

test("what the run read in private is not carried to others by itself: the answer waits, says why, and one press of the person puts it there", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk({ hasSecret: true }).open(), question = await desk.question(), read = await desk.secret();
  desk.program.work = async handoff => { const text = await read(handoff), draft = desk.begin(handoff); draft.say(text); return desk.end(draft); };
  const sent = await desk.ask(question), view = await desk.look(sent);
  assert.deepEqual([desk.by(SECRET).length, desk.state(sent), desk.kept(sent)?.why, view.text], [0, ["failed", "not-placed"], "private", SECRET]);
  await desk.again();
  assert.deepEqual([desk.by(SECRET).length, desk.kept(sent)?.why], [0, "private"]);
  await desk.place(sent, (await desk.look(sent)).seen!);
  assert.deepEqual([desk.by(SECRET).length, desk.kept(sent)], [1, undefined]);
});

test("whatever else kept it, the sentence beside the button says that an answer draws on something private, and only then", { tags: ["agent.answer-in-note"] }, async () => {
  for (const isPrivate of [true, false]) {
    const desk = await new Desk({ hasSecret: true }).open(), question = await desk.question(), read = await desk.secret(), gate = Promise.withResolvers<void>();
    desk.program.work = async handoff => { const text = isPrivate ? await read(handoff) : TEXT, draft = desk.begin(handoff); draft.say(text); await gate.promise; return desk.end(draft); };
    const sent = await desk.ask(question);
    await desk.soon(desk.port().stop(sent.ask.request));
    gate.resolve();
    await desk.pass();
    const says = (): readonly [string | undefined, boolean] => { const kept = desk.kept(sent); return [kept?.why ?? undefined, /private/.test(kept?.says?.en ?? "")]; };
    if (!isPrivate) {
      assert.equal(desk.by(TEXT).length, 1);
      assert.equal(desk.kept(sent), undefined);
      continue;
    }
    assert.deepEqual(says(), ["private", true]);
    desk.gate.may = no;
    await assert.rejects(desk.place(sent, (await desk.look(sent)).seen!), refused("unplaced"));
    assert.deepEqual([says(), desk.kept(sent)?.says?.en.match(/private/g)?.length ?? 0], [["refused", isPrivate], isPrivate ? 1 : 0]);
  }
});

test("a crash while the person places a private answer leaves it there once, or kept with the reason and one sentence about what is private", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const outcomes = new Set<string>();
  for (let left = 0; left < 60; left++) {
    const desk = await new Desk({ hasSecret: true }).open(), question = await desk.question(), read = await desk.secret();
    desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say(await read(handoff)); return desk.end(draft); };
    const sent = await desk.ask(question), { seen } = await desk.look(sent);
    desk.device.fuse.left = left;
    await desk.place(sent, seen!).catch(() => undefined);
    if (!desk.device.fuse.dead) { outcomes.add("done"); break; }
    desk.device.cut("power");
    await desk.open();
    const kept = desk.kept(sent);
    assert.equal(desk.by(SECRET).length, kept ? 0 : 1, `after ${left}`);
    if (kept) assert.ok(kept.why === "private" || kept.why === "interrupted" && kept.says!.en.startsWith("Orbit closed") && kept.says!.en.match(/private/g)!.length === 1, `${left}: ${kept.why} ${kept.says?.en}`);
    outcomes.add(kept?.why ?? "written");
  }
  assert.deepEqual([...outcomes].sort(), ["done", "interrupted", "private", "written"]);
});

test("a kept answer moves only by a click on what was seen; nobody else can record or place one", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question), { request } = sent.ask, { seen } = await desk.look(sent);
  desk.gate.may = () => ({ yes: true });
  await assert.rejects(desk.soon(desk.orbit.me.call(placeAnswer, { request, seen: seen! })), refused("person-only"));
  await assert.rejects(desk.place(sent, "other"), refused("moved"));
  const agent = desk.orbit.as({ person: "ada", agent: { id: "other" } }, "tool");
  assert.equal(agent.may(keepAnswer).yes, false);
  await assert.rejects(desk.soon(desk.orbit.me.call(keepAnswer, { request, as: { text: "Other words", whole: true, state: "kept", agent: { id: "alphaino", model: null, session: null }, session: "", to: null, why: null, says: null, press: null, answer: null, drew: false } }, { press: desk.orbit.press() })), refused("not-allowed"));
  const twice = await Promise.allSettled([desk.place(sent, seen!), desk.place(sent, seen!)]);
  assert.deepEqual(twice.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(desk.by(TEXT).length, 1);
});

test("a kept answer can be read without a prompt only by the owner or a run with private access", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const { ask: { request } } = await desk.ask(question);
  desk.gate.may = () => ({ yes: true });
  const agent = desk.orbit.as({ person: "ada", agent: { id: "other" } }, "tool");
  for (const caller of [agent, desk.orbit.as({ person: "bob" }, "window")])
    await assert.rejects(desk.soon(caller.call(viewAnswer, { request })), refused("not-allowed"));
  const heard: string[] = [];
  desk.program.work = async ({ as }) => {
    try { heard.push((await as.call(viewAnswer, { request })).out.text); }
    catch (error) { if (!refused("not-allowed")(error)) throw error; heard.push("not-allowed"); }
    return null;
  };
  for (const key of ["shared", "private"]) {
    desk.orbit.store.privatePlace = () => key === "private";
    await desk.send(desk.request({ key, about: [{ on: { to: "item", item: question }, seen: null, words: null, why: "here" }] }));
    await desk.pass();
  }
  assert.deepEqual(heard, ["not-allowed", TEXT]);
});

test("what a person throws away is gone from this device", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question);
  await desk.soon(desk.orbit.me.call(dropAnswer, { request: sent.ask.request }, { expect: desk.kept(sent)!.$.revision }));
  for (const reopen of [false, true]) {
    if (reopen) await desk.again();
    const row = desk.became(sent);
    assert.deepEqual([row?.state, row?.text, row?.to ?? null, row?.why ?? null, row?.says ?? null], ["dropped", "", null, null, null]);
    await assert.rejects(desk.look(sent), refused("no-answer"));
  }
});

test("views follow the growing words, and one that fails disturbs neither the run nor the others", { tags: ["agent.progress"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), shown: (string | null)[] = [];
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    desk.answering.follow(handoff.request, () => { throw new Error("a broken view"); });
    const stop = desk.answering.follow(handoff.request, whole => shown.push(whole));
    draft.say("Twelve");
    await desk.world.pause(100);
    draft.say(TEXT);
    const end = await desk.end(draft);
    draft.say("too late");
    queueMicrotask(stop);
    return end;
  };
  await desk.ask(question);
  assert.deepEqual(shown.slice(0, 3), ["", "Twelve", TEXT]);
  assert.ok(!shown.includes("too late"));
  assert.equal(desk.by(TEXT).length, 1);
  assert.ok(desk.orbit.problems.some(({ error }) => error instanceof Error && error.message === "a broken view"));
});

test("an empty answer is no answer", { tags: ["agent.progress"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say(" \n"); return desk.end(draft); };
  const sent = await desk.ask(question);
  assert.deepEqual([desk.state(sent), desk.all().length, desk.kept(sent)], [["failed", "no-answer"], 1, undefined]);
});

for (const how of ["killed", "power"] as const) test(`when the device is cut off (${how}), a growing private reply is kept once without publishing or asking again`, { tags: ["agent.answer-in-note", "agent.once", "alphaino.live-answer"] }, async () => {
  const desk = await new Desk({ hasSecret: true }).open(), question = await desk.question(), read = await desk.secret();
  const shown: (string | null)[] = [], saved: (string | undefined)[] = [], never = Promise.withResolvers<Why | null>();
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    desk.answering.follow(handoff.request, text => {
      shown.push(text);
      if (text) saved.push(desk.orbit.me.get(answers, handoff.request)?.text);
    });
    draft.say(await read(handoff));
    return never.promise;
  };
  const sent = await desk.ask(question);
  assert.equal(shown.at(-1), SECRET);
  const words = SECRET + " and more";
  desk.drafts[0]!.say(SECRET + " and");
  desk.drafts[0]!.say(words);
  await desk.pass();
  assert.deepEqual(shown, ["", SECRET, words]);
  assert.deepEqual(saved, [SECRET, words]);
  await assert.rejects(desk.look(sent), refused("being-written"));
  desk.device.cut(how);
  await desk.open();
  const view = await desk.look(sent);
  assert.deepEqual([desk.state(sent), view.whole, view.why, view.text], [["failed", "interrupted"], false, "private", words]);
  assert.match(view.says!.en, /private/);
  assert.deepEqual([desk.by(words).length, desk.program.runs.length], [0, 1]);
  await desk.again();
  assert.deepEqual([(await desk.look(sent)).text, desk.program.runs.length], [words, 1]);
});

test("closing Orbit keeps the partial reply once across two restarts without a second model call", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), never = Promise.withResolvers<Why | null>();
  desk.program.work = handoff => { desk.begin(handoff).say("Twelve la"); return never.promise; };
  const sent = await desk.ask(question);
  await desk.soon(desk.orbit.leaving());
  await desk.again();
  await desk.again();
  assert.deepEqual([desk.by("Twelve la").length, desk.became(sent)?.state, desk.became(sent)?.whole, desk.program.runs.length], [1, "placed", false, 1]);
});

test("a first start that fails neither hangs nor answers for the next request", { tags: ["agent.answer-in-note", "agent.once"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), work = desk.program.work;
  desk.program.work = async handoff => { desk.begin(handoff).say("Twelve la"); throw new Error("the store can't be opened"); };
  const first = await desk.ask(question);
  assert.deepEqual([desk.state(first), desk.became(first)?.whole], [["failed", "unavailable"], false]);
  desk.program.work = work;
  const second = await desk.question("And now? @AlphainO", "again"), request = desk.request({ key: "again", about: [{ on: { to: "item", item: second }, seen: null, words: null, why: "here" }] });
  await desk.send(request);
  await desk.pass();
  assert.deepEqual([desk.state(request), desk.by(TEXT).map(({ after }) => after), desk.by("Twelve la").map(({ after }) => after)], [["answered", null], [second], [question]]);
});

test("one press takes the answer back out of the thread, and a reply that was written since stays", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), sent = await desk.ask(question);
  const [answer] = desk.by(TEXT), thread = answer!.thread!;
  await desk.soon(desk.orbit.me.call(replyTo, { thread, text: "Thank you" }));
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.equal(desk.by(TEXT).length, 1);
  await desk.soon(undo!(desk.orbit.press()));
  assert.deepEqual([desk.by(TEXT).length, desk.by("Thank you").length], [0, 1]);
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

test("a request that was asked in a thread on a task stands below its comment and not on the task as well", { tags: ["agent.progress"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question(), seen = { comment: 0, task: 0 };
  requestsOn(desk.orbit.me, question, found => { seen.comment = found.length; });
  requestsOn(desk.orbit.me, TASK, found => { seen.task = found.length; });
  await desk.send(desk.request({ about: [question, TASK].map(item => ({ on: { to: "item", item }, seen: null, words: null, why: "here" })) as never }));
  await desk.pass();
  assert.deepEqual(seen, { comment: 1, task: 0 });
});

test("after a crash the partial reply waits for the shell and never keeps a starting refusal as its reason", { tags: ["agent.answer-in-note", "agent.go-on"] }, async () => {
  const desk = new Desk();
  let attached = true;
  const waiting: ((session: AbortSignal) => void)[] = [];
  const starting = { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." };
  const ui = {
    stay(signal: AbortSignal) {
      if (!attached) throw new Refusal("off", starting);
      return desk.orbit.stay(desk.orbit.me, signal);
    },
    whenAttached(run: (session: AbortSignal) => void) {
      if (attached) { run(new AbortController().signal); return () => {}; }
      waiting.push(run);
      return () => { const at = waiting.indexOf(run); if (at >= 0) waiting.splice(at, 1); };
    },
  } as unknown as Screens;
  const setup = desk.device.setup.bind(desk.device);
  desk.device.setup = () => { const base = setup(); return { ...base, services: [...base.services ?? [], offer(screens, ui)] }; };
  desk.gate.may = asked => asked.operation.id === replyTo.id && !attached ? { yes: false, code: "off", says: starting } : { yes: true };
  await desk.open();
  const question = await desk.question();
  const never = Promise.withResolvers<Why | null>();
  desk.program.work = handoff => { desk.begin(handoff).say("Twelve la"); return never.promise; };
  const sent = await desk.ask(question);
  await desk.pass();
  assert.equal(desk.became(sent)?.text, "Twelve la");
  desk.device.cut("killed");
  attached = false;
  await desk.open();
  await desk.pass();
  assert.notEqual(desk.became(sent)?.says?.en, starting.en);
  assert.equal(desk.by("Twelve la").length, 0);
  attached = true;
  for (const run of waiting.splice(0)) run(new AbortController().signal);
  await desk.pass();
  assert.equal(desk.by("Twelve la").length, 1);
  assert.equal(desk.became(sent)?.state, "placed");
});

test("a starting refusal during resumePlacement leaves the partial reply kept as broken and ready to place, never stuck in writing", { tags: ["agent.answer-in-note", "agent.go-on"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  const starting = { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." };
  const never = Promise.withResolvers<Why | null>();
  desk.program.work = handoff => { desk.begin(handoff).say("Twelve la"); return never.promise; };
  const sent = await desk.ask(question);
  await desk.pass();
  assert.equal(desk.became(sent)?.text, "Twelve la");
  desk.device.cut("killed");
  let offNow = true;
  desk.gate.may = asked => asked.operation.id === replyTo.id && offNow ? { yes: false, code: "off", says: starting } : { yes: true };
  await desk.open();
  await desk.pass();
  const after = desk.became(sent);
  assert.equal(after?.state, "kept", JSON.stringify(after));
  assert.equal(after?.why, "broken");
  assert.notEqual(after?.says?.en, starting.en);
  const looked = await desk.look(sent);
  assert.notEqual(looked.says?.en, starting.en);
  assert.ok(looked.seen);
  offNow = false;
  await desk.place(sent, looked.seen);
  assert.equal(desk.by("Twelve la").length, 1);
  assert.equal(desk.became(sent)?.state, "placed");
});

test("a starting refusal during placeAnswer returns the kept answer to kept and allows placing or dropping it next", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = asked => asked.operation.id === replyTo.id ? { yes: false, code: "not-allowed", says: { zh: "没有权限", en: "No right" } } : { yes: true };
  const sent = await desk.ask(question);
  assert.equal(desk.became(sent)?.why, "refused");
  const starting = { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." };
  let offNow = true;
  desk.gate.may = asked => asked.operation.id === replyTo.id && offNow ? { yes: false, code: "off", says: starting } : { yes: true };
  const before = await desk.look(sent);
  assert.ok(before.seen);
  await assert.rejects(desk.place(sent, before.seen), refused("off"));
  const after = desk.became(sent);
  assert.equal(after?.state, "kept", JSON.stringify(after));
  const again = await desk.look(sent);
  assert.ok(again.seen, "placeAnswer is still available");
  offNow = false;
  await desk.place(sent, again.seen);
  assert.equal(desk.by(TEXT).length, 1);
  assert.equal(desk.became(sent)?.state, "placed");

  const secondComment = await desk.question("Second question @AlphainO", "asked-2");
  offNow = true;
  const second = await desk.send(desk.request({ key: "second-request", about: [{ on: { to: "item", item: secondComment }, seen: null, words: null, why: "here" }] }));
  await desk.pass();
  const beforeDrop = await desk.look(second);
  assert.ok(beforeDrop.seen);
  await assert.rejects(desk.place(second, beforeDrop.seen), refused("off"));
  offNow = false;
  await desk.soon(desk.orbit.me.call(dropAnswer, { request: second.ask.request }));
  assert.equal(desk.became(second)?.state, "dropped");
});
