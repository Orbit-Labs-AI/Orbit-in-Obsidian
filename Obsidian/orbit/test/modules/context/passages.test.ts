import assert from "node:assert/strict";
import { test } from "node:test";
import { anchors, getPassage, moveAnchor, passages, type AnchorKey, type Anchors } from "../../../src/contracts/anchor.ts";
import { deleteThread, replyTo, restoreThread, threads } from "../../../src/contracts/comment.ts";
import { packer, type ContextPacket, type ContextSource, type Packer } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import type { FileKey } from "../../../src/contracts/document.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { agentEntry, contract, implement, type AgentEntry, type Guard, type Key, type Module } from "../../../src/kernel/index.ts";
import { questionFor } from "../../../src/modules/alphaino/question.ts";
import { makeAsk, openHarness } from "./harness.ts";

const NOTE = "Notes/Harbour.md", WORDS = "nine of them pay", ASK = "@AlphainO is this right?";
const LINE = "Twelve boats lie here all winter, and nine of them pay. The harbour master counts them on Monday.";
const BODY = `# Harbour\n\nThe quay is long.\n\n## Fees\n\n${LINE}\n\nThe rest pay in spring.\n\n## Night\n\nThe lamp burns until six.\n`;
const item = (key: Key): Handle => ({ on: { to: "item", item: key }, why: "here", seen: null, words: null });
const note = (file: FileKey): Handle => ({ ...item(file), on: { to: "file", file } });
type Env = Awaited<ReturnType<typeof openHarness>>;

/** Asks in a comment on these words, as the window does: with the comment and its note. */
async function asked(words: readonly string[] = [WORDS], options: Parameters<typeof openHarness>[0] = {}, body = BODY) {
  const env = await openHarness(options), file = await env.addNote(NOTE, body), { thread, comment } = await env.commentOn(file, words, ASK);
  const ask = makeAsk(ASK, [item(comment), note(file)]);
  return { env, file, thread, comment, ask, read: (limit = 60_000) => env.pack(ask, limit) };
}
const kinds = ({ sources }: ContextPacket) => sources.map(({ kind }) => kind);
const passagesIn = ({ sources }: ContextPacket): readonly ContextSource[] => sources.filter(({ kind }) => kind === "passage");
const only = (packet: ContextPacket): ContextSource => {
  const all = passagesIn(packet);
  assert.equal(all.length, 1, JSON.stringify([kinds(packet), packet.omitted]));
  return all[0]!;
};
const blocks = (source: ContextSource) => source.text.split("\n\n");

test("the words that a comment stands on come right behind it and before the note, exactly as they were chosen", { tags: ["context.pack", "anchor.agent-read"] }, async t => {
  const { env, thread, read } = await asked();
  t.after(env.close);
  const packet = await read(), passage = only(packet), [anchor] = env.orbit.me.get(threads, thread)!.anchors;
  assert.deepEqual(kinds(packet), ["thread", "passage", "note"]);
  assert.deepEqual([passage.address, passage.why, passage.title, passage.changed, passage.private], [anchor, "here", "Harbour", false, false]);
  assert.deepEqual(blocks(passage), [
    "The discussion above is about this passage.\nIn the note today: unchanged",
    `As it was chosen and as it stands now, under "Harbour › Fees":\n${WORDS}`,
  ]);
  assert.deepEqual(packet.omitted, []);
});

test("words that were changed since are given as they were and as they stand now, and nobody has to compare", { tags: ["context.pack", "anchor.agent-read", "context.freshness"] }, async t => {
  const { env, read } = await asked();
  t.after(env.close);
  env.edit(NOTE, BODY.replace(WORDS, "all but two pay"));
  const part = only(await read());
  assert.equal(part.changed, true);
  assert.deepEqual(blocks(part), [
    "The discussion above is about this passage.\nIn the note today: These words are gone, their paragraph is still here",
    `As it was chosen, under "Harbour › Fees":\n${WORDS}`,
    `What stands there now, under "Harbour › Fees":\n${LINE.replace(WORDS, "all but two pay")}`,
  ]);
});

test("a whole paragraph that was changed, and words whose paragraph was changed around them", { tags: ["context.pack", "anchor.agent-read", "context.freshness"] }, async t => {
  const whole = await asked([LINE]), around = await asked();
  t.after(async () => { await whole.env.close(); await around.env.close(); });
  for (const { env } of [whole, around]) env.edit(NOTE, BODY.replace("Twelve boats", "Thirteen boats"));
  const changed = only(await whole.read()), same = only(await around.read());
  assert.deepEqual([changed.changed, blocks(changed)], [true, [
    "The discussion above is about this passage.\nIn the note today: Passage changed",
    `As it was chosen, under "Harbour › Fees":\n${LINE}`,
    `What stands there now, under "Harbour › Fees":\n${LINE.replace("Twelve", "Thirteen")}`,
  ]]);
  assert.deepEqual([same.changed, blocks(same)], [false, [
    "The discussion above is about this passage.\nIn the note today: Same words, but the paragraph around them changed",
    `As it was chosen and as it stands now, under "Harbour › Fees":\n${WORDS}`,
  ]]);
});

test("a passage that is gone is said to be not found, with its words, and one that may be in two places is never settled", { tags: ["context.pack", "anchor.agent-read", "anchor.not-found"] }, async t => {
  const { env, read } = await asked();
  t.after(env.close);
  env.edit(NOTE, BODY.replace(LINE + "\n\n", ""));
  const gone = only(await read());
  assert.deepEqual([gone.changed, blocks(gone)], [true, [
    "The discussion above is about this passage.\nIn the note today: Not found again so far",
    `As it was chosen, under "Harbour › Fees":\n${WORDS}`,
  ]]);
  env.edit(NOTE, `# Renamed\n\n${LINE}\n\n${LINE}\n`);
  const unsure = only(await read());
  assert.deepEqual([unsure.changed, blocks(unsure)], [true, [
    "The discussion above is about this passage.\nIn the note today: The passage may be in 2 places",
    `As it was chosen, under "Harbour › Fees":\n${WORDS}`,
    `It may be the place that begins like this, under "Renamed":\n${LINE}`,
    `It may be the place that begins like this, under "Renamed":\n${LINE}`,
  ]]);
});

test("a thread on several passages gives each in its order, and a reply on one of them says which", { tags: ["context.pack", "anchor.agent-read"] }, async t => {
  const { env, file, thread, read } = await asked([WORDS, "until six"]);
  t.after(env.close);
  const [, second] = env.orbit.me.get(threads, thread)!.anchors as AnchorKey[];
  const reply = (await env.call(replyTo, { thread, about: second!, text: "@AlphainO and this one?" })).out.comment;
  const packet = await read(), parts = passagesIn(packet);
  assert.deepEqual(kinds(packet), ["thread", "passage", "passage", "note"]);
  assert.deepEqual(parts.map(part => part.text.split("\n")[0]), ["The discussion above is about 2 passages. This is passage 1.", "The discussion above is about 2 passages. This is passage 2."]);
  assert.deepEqual(parts.map(part => part.text.split("\n").at(-1)), [WORDS, "until six"]);
  const again = await env.pack(makeAsk("@AlphainO and this one?", [item(reply), note(file)]), 60_000);
  assert.match(again.sources[0]!.text, new RegExp(`\\[focus\\] \\[${reply}\\][^\\n]*, on passage 2\\):\\n@AlphainO and this one\\?`));
});

test("what was chosen again counts, in the words that the thread shows", { tags: ["context.pack", "anchor.agent-read", "anchor.choose-again"] }, async t => {
  const { env, file, thread, read } = await asked();
  t.after(env.close);
  const [anchor] = env.orbit.me.get(threads, thread)!.anchors as AnchorKey[], from = BODY.indexOf("until six");
  await env.call(moveAnchor, { anchor: anchor!, to: { at: file, since: await env.version(file), span: { from, to: from + "until six".length } } });
  const part = only(await read());
  assert.match(part.text, /under "Harbour › Night":\nuntil six$/);
  assert.doesNotMatch(part.text, /nine of them/);
});

test("a comment deep in a long note brings the paragraphs around its passage before the distant beginning", { tags: ["context.pack", "context.budget"] }, async t => {
  const long = Array.from({ length: 140 }, (_, i) => `Paragraph ${i} tells of the harbour and of nothing else that matters here.`).join("\n\n");
  const { env, read } = await asked([WORDS], {}, `# Log\n\n${long}\n\n${BODY}`);
  t.after(env.close);
  const packet = await read(3200), text = packet.sources.map(one => one.text).join("\n");
  assert.ok(text.includes("The quay is long.") && text.includes("The rest pay in spring."));
  assert.ok(!text.includes("Paragraph 0 tells"));
  assert.equal(packet.used, JSON.stringify(packet).length);
});

test("neither a long note nor a long discussion pushes the passage out", { tags: ["context.pack", "anchor.agent-read", "context.budget"] }, async t => {
  const long = Array.from({ length: 900 }, (_, i) => `Paragraph ${i} tells of the harbour and of nothing else that matters here.`).join("\n\n");
  const { env, thread, read } = await asked([WORDS], {}, `# Log\n\n${long}\n\n${BODY}`);
  t.after(env.close);
  for (let i = 0; i < 12; i++) await env.call(replyTo, { thread, text: `Reply ${i}: ${"more words ".repeat(60)}` });
  for (const limit of [2_500, 6_000, 60_000]) {
    const packet = await read(limit), part = only(packet);
    assert.match(part.text, new RegExp(WORDS + "$"), String(limit));
    assert.equal(kinds(packet).indexOf("passage"), kinds(packet).indexOf("thread") + 1);
    assert.equal(packet.used, JSON.stringify(packet).length);
    assert.ok(packet.used <= limit);
    assert.deepEqual(packet.sources.map(({ id }) => id), packet.sources.map((_, i) => `S${i + 1}`));
    assert.ok(packet.omitted.some(({ why }) => why === "too-long"));
  }
});

test("a passage that doesn't fit is named and never cut", { tags: ["context.pack", "anchor.agent-read", "context.budget"] }, async t => {
  const line = "A long passage of the harbour log. ".repeat(100).trim(), { env, thread, read } = await asked([line, WORDS], {}, `${BODY}\n${line}\n`);
  t.after(env.close);
  const [first] = env.orbit.me.get(threads, thread)!.anchors, packet = await read(3_000);
  assert.match(only(packet).text, new RegExp(WORDS + "$"));
  assert.ok(packet.omitted.some(({ kind, address, why }) => kind === "passage" && address === first && why === "too-long"), JSON.stringify(packet.omitted));
  assert.ok(packet.used <= 3_000);
});

test("what is typed over the words and not saved yet already counts, and the packet never says that they stand unchanged", { tags: ["context.pack", "anchor.agent-read", "context.freshness"] }, async t => {
  const { env, read } = await asked();
  t.after(env.close);
  const pane = env.notes.open(NOTE), from = pane.text.indexOf(WORDS);
  assert.match(only(await read()).text, /today: unchanged/);
  pane.type({ from, to: from + WORDS.length, insert: "all but two pay" });
  assert.match(only(await read()).text, /today: These words are gone[^]*all but two pay/);
  assert.equal(env.vault.textOf(NOTE), BODY, "nothing was saved for that");
});

const denies = (deny: ReadonlySet<string>, hidden: ReadonlySet<string> = new Set()): Guard => ({
  may: ({ by, operation }) => by.agent && deny.has(operation.id) ? { yes: false, code: "not-allowed", says: { zh: "不能读", en: "Cannot read" } } : { yes: true },
  sees: (by, _of, key) => !by.agent || !hidden.has(key),
});
const NOTHING_OF_IT = /nine of them|Fees|The discussion above/;

test("an agent that may not read the note, or the passage, gets nothing of it through the discussion", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  for (const id of [getBlocks.id, getPassage.id]) {
    const { env, thread, comment } = await asked([WORDS], { guard: denies(new Set([id])) });
    t.after(env.close);
    const packet = await env.pack(makeAsk(ASK, [item(comment)]), 60_000), [anchor] = env.orbit.me.get(threads, thread)!.anchors;
    assert.match(packet.sources[0]!.text, /is this right/);
    assert.deepEqual(passagesIn(packet), [], id);
    assert.deepEqual(packet.omitted.find(({ address }) => address === anchor), { kind: "passage", address: anchor, title: null, why: "not-allowed", seen: null, private: false, detail: "not allowed" });
    if (id === getBlocks.id) assert.doesNotMatch(JSON.stringify(packet), NOTHING_OF_IT);
  }
});

test("a passage belongs to its own note: one that points into a hidden note stays out, whatever note its thread names", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  const hidden = new Set<string>(), { env, thread, comment } = await asked([WORDS], { guard: denies(new Set(), hidden) });
  t.after(env.close);
  const secret = await env.addNote("Offers.md", "# Offers\n\nWe sell at forty-one."), other = await env.commentOn(secret, ["forty-one"], "Too low?");
  const [mine] = env.orbit.me.get(threads, thread)!.anchors, [theirs] = env.orbit.me.get(threads, other.thread)!.anchors;
  await env.world.finish(env.orbit.store.commit({ by: { person: "me" }, via: "window", op: "comment.add-passage", do: [{ in: threads.id, id: thread, seen: [], set: { [`anchors/${theirs}`]: true, "$order/anchors": [mine!, theirs!] } }] }));
  const packet = () => env.pack(makeAsk(ASK, [item(comment)]), 60_000);
  assert.equal(passagesIn(await packet()).length, 2, "both may be read");
  hidden.add(secret);
  const left = await packet();
  assert.deepEqual(passagesIn(left).map(({ address }) => address), [mine]);
  assert.doesNotMatch(JSON.stringify(left), /forty-one|Offers/);
});

test("a private note gives its passage to the person's own agent alone, marked as private", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  const { env, comment, read } = await asked([WORDS], { classify: () => "private" });
  t.after(env.close);
  assert.equal(only(await read()).private, true);
  const theirs = await env.pack(makeAsk(ASK, [item(comment)], { asker: "bob", toPerson: "me" }), 60_000);
  assert.deepEqual(theirs.sources, []);
  assert.doesNotMatch(JSON.stringify(theirs), NOTHING_OF_IT);
});

test("a private passage on a shared note is omitted for a colleague", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  const { env, file, thread, comment, read } = await asked(["The quay is long."]);
  t.after(env.close);
  const { me, store } = env.orbit, other = await env.commentOn(file, [WORDS], "Check the figures.");
  const [shared] = me.get(threads, thread)!.anchors, [source] = me.get(threads, other.thread)!.anchors;
  const original = me.get(passages, source!)!.read!, mine = "anchor:privatequote" as AnchorKey;
  await env.world.finish(store.commit({ by: { person: "me" }, via: "window", op: "comment.add-passage", do: [
    { in: threads.id, id: thread, seen: [], set: { [`anchors/${mine}`]: true, "$order/anchors": [shared!, mine] } },
  ] }));
  await env.world.finish(store.commit({ by: { person: "me" }, via: "window", op: "anchor.create", do: [
    { in: passages.id, id: mine, made: true, seen: [], set: { file, read: original } },
  ] }, undefined, undefined, true));
  env.edit(NOTE, BODY.replace(WORDS, "all of them pay"));
  const own = passagesIn(await read()).find(s => s.address === mine);
  assert.equal(own?.private, true);
  assert.match(own.text, /nine of them pay/);
  const theirs = await env.pack(makeAsk(ASK, [item(comment)], { asker: "bob", toPerson: "me" }), 60_000);
  assert.doesNotMatch(JSON.stringify(theirs), /nine of them pay/);
  assert.equal(only(theirs).address, shared);
  assert.equal(theirs.omitted.find(s => s.address === mine)?.why, "not-allowed");
  assert.equal(theirs.hasPrivate, false);
});

test("a deleted thread gives no passage, and all of it is there again once it is restored", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  const { env, thread, read } = await asked();
  t.after(env.close);
  const revision = () => env.orbit.me.get(threads, thread)!.$.revision, [anchor] = env.orbit.me.get(threads, thread)!.anchors;
  await env.call(deleteThread, { thread }, { expect: revision() });
  const gone = await read();
  assert.deepEqual(kinds(gone), ["note"]);
  assert.ok(!JSON.stringify(gone).includes(anchor!) && !JSON.stringify(gone).includes("The discussion above"));
  await env.call(restoreThread, { thread }, { expect: revision() });
  assert.match(only(await read()).text, new RegExp(WORDS));
});

const changes: Record<string, (at: Awaited<ReturnType<typeof asked>> & { readonly deny: Set<string>; readonly hidden: Set<string> }) => unknown> = {
  "the words are typed over": ({ env }) => { const pane = env.notes.open(NOTE), from = pane.text.indexOf(WORDS); pane.type({ from, to: from + 4, insert: "ten" }); },
  "another passage is chosen": async ({ env, thread }) => { await env.call(moveAnchor, { anchor: env.orbit.me.get(threads, thread)!.anchors[0]! as AnchorKey, to: { at: env.orbit.me.get(threads, thread)!.on, since: await env.version(env.orbit.me.get(threads, thread)!.on as FileKey), span: { from: 2, to: 9 } } }); },
  "the agent may no longer read the note": ({ deny }) => { deny.add(getBlocks.id); },
  "the agent no longer sees the passage": ({ env, thread, hidden }) => { hidden.add(env.orbit.me.get(threads, thread)!.anchors[0]!); },
};
for (const [what, change] of Object.entries(changes)) test(`a passage keeps a packet from leaving as soon as ${what}, also when its note didn't fit`, { tags: ["context.pack", "anchor.agent-read", "context.freshness"] }, async t => {
  const deny = new Set<string>(), hidden = new Set<string>(), at = await asked([WORDS], { guard: denies(deny, hidden) }), { env, comment } = at;
  t.after(env.close);
  const ask = makeAsk(ASK, [item(comment)]), { used, sources } = await env.pack(ask, 60_000), packet = await env.pack(ask, used - JSON.stringify(sources.at(-1)).length + 160);
  assert.deepEqual([kinds(packet), env.isCurrent(packet)], [["thread", "passage"], true], JSON.stringify(packet.omitted));
  await change({ ...at, deny, hidden });
  assert.equal(env.isCurrent(packet), false);
});

async function askedWithAgent(options: Parameters<typeof openHarness>[0] = {}) {
  let entry!: AgentEntry;
  const host = contract({ id: "agent", name: { en: "Entry", zh: "入口" }, uses: [agentEntry] });
  const extra: Module[] = [
    ...(options.extra ?? []),
    { of: host, load: async () => ({ default: implement(host, ctx => { entry = ctx.use(agentEntry); return {}; }) }) },
  ];
  const at = await asked([WORDS], { ...options, extra });
  Object.assign(at.env.vault.service, { for: () => at.env.vault.service });
  let engine!: Anchors;
  at.env.orbit.me.items(anchors, ([one]) => { if (one?.code) engine = one.code; });
  const code = await at.env.world.finish(new Promise<Packer>((resolve, reject) => {
    at.env.orbit.me.items(packer, items => {
      const found = items.find(i => i.module === "context");
      if (found) found.load().then(resolve, reject);
    });
  }));
  const openRun = (stop = new AbortController()) => ({
    stop,
    run: entry.open({ from: at.env.orbit.me, agent: { id: "alphaino" }, signal: stop.signal, bounds: () => ({ yes: true }) }),
  });
  return { ...at, engine, code, openRun };
}

test("a passage is still read when anchor is busy saving its place while the packet is made", { tags: ["context.pack", "anchor.agent-read"] }, async t => {
  const { env, file, ask, engine, code, openRun } = await askedWithAgent();
  t.after(env.close);
  const entered = Promise.withResolvers<void>();
  const write = env.device.local.write.bind(env.device.local);
  let held = false;
  env.device.local.write = async (path, text) => {
    if (!held && path.includes("anchor.seen")) {
      held = true;
      entered.resolve();
      await env.world.pause(80);
    }
    return write(path, text);
  };
  const unwatch = engine.watch(file, () => {});
  t.after(unwatch);
  await env.world.run(env.world.now + 25);
  await entered.promise;
  const { run } = openRun();
  const packet = await env.world.finish(code.pack(env.orbit.stay(run, run.signal), ask, 60_000));
  assert.match(only(packet).text, new RegExp(WORDS + "$"));
  assert.deepEqual(packet.omitted, []);
});

test("a passage that the agent may not read stays out and is asked for once without waiting", { tags: ["context.pack", "anchor.agent-read", "context.privacy"] }, async t => {
  const { env, thread, comment, code, openRun } = await askedWithAgent({ guard: denies(new Set([getPassage.id])) });
  t.after(env.close);
  const { run } = openRun(), stay = env.orbit.stay(run, run.signal);
  let calls = 0;
  const wrapped = {
    ...stay,
    speaker: stay,
    call: ((operation, input, options) => {
      if (operation === getPassage) calls++;
      return stay.call(operation, input, options);
    }) as typeof stay.call,
  };
  const before = env.world.now;
  const packet = await env.world.finish(code.pack(wrapped, makeAsk(ASK, [item(comment)]), 60_000));
  const [anchor] = env.orbit.me.get(threads, thread)!.anchors;
  assert.deepEqual(passagesIn(packet), []);
  assert.deepEqual(packet.omitted.find(({ address }) => address === anchor), { kind: "passage", address: anchor, title: null, why: "not-allowed", seen: null, private: false, detail: "not allowed" });
  assert.equal(calls, 1);
  assert.equal(env.world.now, before);
});

test("if anchor stays busy past one second, the passage is omitted as unavailable and the question says so", { tags: ["context.pack", "anchor.agent-read"] }, async t => {
  const { env, file, thread, ask, engine, code, openRun } = await askedWithAgent();
  t.after(env.close);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const write = env.device.local.write.bind(env.device.local);
  let held = false;
  env.device.local.write = async (path, text) => {
    if (!held && path.includes("anchor.seen")) {
      held = true;
      entered.resolve();
      await release.promise;
    }
    return write(path, text);
  };
  const unwatch = engine.watch(file, () => {});
  t.after(() => { release.resolve(); unwatch(); });
  await env.world.run(env.world.now + 25);
  await entered.promise;
  const { run } = openRun(), began = env.world.now;
  let packet!: ContextPacket, ended = 0;
  const done = code.pack(env.orbit.stay(run, run.signal), ask, 60_000).then(result => { packet = result; ended = env.world.now; });
  await env.world.run(began + 1_100);
  await done;
  const waited = ended - began;
  release.resolve();
  await env.world.finish(env.orbit.work.rest());
  const [anchor] = env.orbit.me.get(threads, thread)!.anchors;
  assert.ok(waited <= 1_050 && waited >= 900, "expected busy wait around 1s, got " + waited + "ms");
  assert.deepEqual(passagesIn(packet), []);
  assert.deepEqual(packet.omitted.find(({ address }) => address === anchor)?.why, "unavailable");
  const prompt = questionFor({ answer: "reply" }, packet, { length: "as-needed", instructions: "" });
  assert.match(prompt, /Not everything could be read\. Missing here: passage because it can't be read now\./);
});

test("cancelling a question while waiting on a busy module stops packing at once", { tags: ["context.pack", "anchor.agent-read"] }, async t => {
  const { env, file, ask, engine, code, openRun } = await askedWithAgent();
  t.after(env.close);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const write = env.device.local.write.bind(env.device.local);
  let held = false;
  env.device.local.write = async (path, text) => {
    if (!held && path.includes("anchor.seen")) {
      held = true;
      entered.resolve();
      await release.promise;
    }
    return write(path, text);
  };
  const unwatch = engine.watch(file, () => {});
  t.after(() => { release.resolve(); unwatch(); });
  await env.world.run(env.world.now + 25);
  await entered.promise;
  const { stop, run } = openRun(), began = env.world.now;
  const packing = code.pack(env.orbit.stay(run, run.signal), ask, 60_000);
  let settled = false, stoppedAt = 0;
  const outcome = packing.then(() => { settled = true; return "ok"; }, () => { settled = true; stoppedAt = env.world.now; return "stopped"; });
  await env.world.run(began + 10);
  assert.equal(settled, false);
  stop.abort();
  await env.world.run(began + 20);
  assert.equal(await outcome, "stopped");
  assert.ok(stoppedAt - began < 100, "expected immediate stop, took " + (stoppedAt - began) + "ms");
  release.resolve();
  await env.world.finish(env.orbit.work.rest());
});
