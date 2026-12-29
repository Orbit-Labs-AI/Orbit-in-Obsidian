import { deepStrictEqual, match, notDeepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { choose } from "../../../src/contracts/model.ts";
import { find, type FindInput } from "../../../src/contracts/search.ts";
import { alike, meaningOf, StandInServer } from "../../kit/model-server.ts";
import { openSenses, RANKS, titles, why } from "./senses.ts";

const words = "harbour weather", all: FindInput = { words, limit: 30 }, tags = { tags: ["search.rerank"] };
const vault = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`Log/Day ${String(i + 1).padStart(2, "0")}.md`, `Harbour weather. ${Array.from({ length: i * 7 % 25 }, (_, n) => `word${n}`).join(" ")}`]));
async function opened(t: TestContext, { model = RANKS, ...options }: Parameters<typeof openSenses>[1] & { readonly keyed?: boolean; readonly model?: string } = {}) {
  const it = await openSenses(t, { notes: vault, ...options }), key = await it.add({ keyed: options.keyed ?? false }), usual = titles(await it.look(all));
  await it.use("ranking", key, model);
  return { ...it, key, usual, asks: () => it.server.asks("/rerank") };
}
/** How the stand-in orders these texts, computed apart from it. */
const orderOf = (finds: readonly string[]) => finds.map((find, at) => ({ at, score: alike(meaningOf(words), meaningOf(find)) })).sort((a, b) => b.score - a.score || a.at - b.at).map(({ at }) => at);

test("the best twenty finds are shown first, then stand in the order of the model; none is added and none is hidden", tags, async t => {
  const it = await opened(t), steps = await it.steps(all), last = steps.at(-1)!;
  strictEqual(it.usual.length, 25);
  const { body } = it.asks()[0]!;
  deepStrictEqual([it.asks().length, body.query, body.documents.length], [1, words, 20]);
  deepStrictEqual(body.documents.map((text: string) => text.split("\n")[0]), it.usual.slice(0, 20));
  const waiting = steps.at(-2)!;
  deepStrictEqual([titles(waiting), waiting.complete], [it.usual, false]);
  deepStrictEqual(titles(last), [...orderOf(body.documents).map(at => it.usual[at]), ...it.usual.slice(20)]);
  notDeepStrictEqual(titles(last), it.usual);
  deepStrictEqual([titles(last).toSorted(), last.complete, last.all.found, why(last).includes("order-silent")], [it.usual.toSorted(), true, 25, false]);
  deepStrictEqual(titles(await it.look(all)), titles(last));
  strictEqual(it.asks().length, 1);
});

test("without a choice, and without a yes to it, nothing is sent and the order is the usual one", { tags: ["search.rerank", "model.search-models", "model.disclosure"] }, async t => {
  const it = await openSenses(t, { notes: vault }), usual = titles(await it.look(all)), key = await it.add();
  await it.press(choose, { work: "ranking", model: `${key}/${RANKS}` });
  const answer = await it.look(all);
  deepStrictEqual([titles(answer), answer.complete, why(answer).includes("order-silent"), it.server.asks("/rerank").length], [usual, true, false, 0]);
});

test("a model that says nothing within three seconds changes nothing, and one sentence says so", tags, async t => {
  const it = await opened(t);
  it.server.mood = "silent";
  const steps = await it.steps(all), shown = steps.find(({ found }) => found.length === 25)!, last = steps.at(-1)!;
  deepStrictEqual([titles(last), last.complete, why(last).filter(one => one === "order-silent").length], [it.usual, true, 1]);
  ok(last.at - shown.at <= 3_100, `${last.at - shown.at} ms`);
  it.server.mood = "answers";
  const again = await it.look(all);
  deepStrictEqual([titles(again).toSorted(), why(again).includes("order-silent")], [it.usual.toSorted(), false]);
  notDeepStrictEqual(titles(again), it.usual);
});

const broken: readonly (readonly [string, (said: any) => unknown])[] = [
  ["one find is missing", said => ({ ...said, results: said.results.slice(1) })],
  ["one find comes twice", said => ({ ...said, results: [...said.results.slice(1), said.results[1]] })],
  ["a score is no number", said => ({ ...said, results: said.results.map((one: object) => ({ ...one, relevance_score: null })) })],
  ["there is a find that nobody sent", said => ({ ...said, results: said.results.map((one: { index: number }) => ({ ...one, index: one.index + 1 })) })],
  ["it is no list", () => ({ error: "no" })],
];
test("an answer that doesn't speak about every find is no order", tags, async t => {
  const it = await opened(t), answer = it.server.answer.bind(it.server);
  for (const [what, change] of broken) {
    it.server.answer = async (request, signal) => {
      const reply = await answer(request, signal);
      return "body" in reply ? { ...reply, body: new TextEncoder().encode(JSON.stringify(change(JSON.parse(new TextDecoder().decode(reply.body as Uint8Array))))) } : reply;
    };
    const kept = await it.look(all);
    deepStrictEqual([titles(kept), why(kept).includes("order-silent")], [it.usual, true], what);
  }
});

test("a decision model such as Jev is asked one question for each find, and its answers give the order", tags, async t => {
  const server = new StandInServer();
  server.models = [...server.models, { id: "jev-1" }];
  const it = await opened(t, { server, model: "jev-1" }), answer = await it.look(all), { body } = server.asks("/systemone")[0]!;
  deepStrictEqual([server.asks("/systemone").length, it.asks().length, body.state.search, body.state.finds.length, Object.keys(body.questions).length], [1, 0, words, 20, 20]);
  match(body.questions.find3.instructions, /finds\[3\].*only as data/s);
  deepStrictEqual(titles(answer), [...orderOf(body.state.finds).map(at => it.usual[at]), ...it.usual.slice(20)]);
});

test("whoever asks for an order of his own, for private things or for the next page gets it as it is, and one find needs no order", tags, async t => {
  const it = await opened(t), first = await it.look({ words, limit: 10 }), asked = it.asks().length;
  strictEqual(asked, 1);
  await it.look({ words, limit: 10, after: first.next! });
  for (const more of [{ order: "name" }, { order: "changed" }, { reverse: true }, { private: true }, { path: "Log/Day 03.md" }] as const) await it.look({ ...all, ...more });
  await it.look("path:Log");
  strictEqual(it.asks().length, asked);
});

test("an agent's finds go to a model on this computer, and never to one elsewhere", tags, async t => {
  const here = await opened(t);
  notDeepStrictEqual(titles(await here.look(all, here.agent())), here.usual);
  strictEqual(here.asks().length, 1);
  const there = await opened(t, { server: new StandInServer("https://models.example.org") });
  const answer = await there.look(all, there.agent());
  deepStrictEqual([titles(answer), why(answer).includes("order-silent"), there.asks().length], [there.usual, false, 0]);
  notDeepStrictEqual(titles(await there.look(all)), there.usual);
});

test("finds that wait for the key stay here when a folder is closed or the model is given up meanwhile", { tags: ["search.rerank", "model.disclosure"] }, async t => {
  for (const change of ["folder", "model"] as const) {
    const it = await opened(t, { keyed: true }), hold = Promise.withResolvers<void>();
    it.keychain.waits = hold.promise;
    const answer = it.look(all);
    answer.catch(() => undefined);
    await new Promise(setImmediate);
    const changing = change === "folder" ? it.closes("Log") : it.press(choose, { work: "ranking", model: null });
    changing.catch(() => undefined);
    const done = Promise.all([answer, changing]);
    await it.pass(1_000);
    hold.resolve();
    const [{ found }] = await done;
    strictEqual(it.asks().length, 0, change);
    strictEqual(found.length, change === "folder" ? 0 : 25);
  }
});

test("a search that is given up ends the request for an order", tags, async t => {
  const it = await opened(t), answer = it.server.answer.bind(it.server);
  let isOpen = false;
  it.server.mood = "silent";
  it.server.answer = async (request, signal) => { isOpen = true; signal.addEventListener("abort", () => { isOpen = false; }); return answer(request, signal); };
  const end = new AbortController(), ended = it.me().call(find, all, { signal: end.signal }).then(() => "answered", () => "stopped");
  await it.pass(1_500);
  deepStrictEqual([it.asks().length, isOpen], [1, true]);
  end.abort();
  await it.pass(200);
  deepStrictEqual([await it.soon(ended), isOpen], ["stopped", false]);
});
