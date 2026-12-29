import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { choose, deleteConsent, exchanges, updateServer } from "../../../src/contracts/model.ts";
import { rankers, vectorMakers, type Asking, type Ranker, type VectorMaker } from "../../../src/contracts/search.ts";
import type { NetAnswer, NetResponse } from "../../../src/contracts/services.ts";
import { alike, meaningOf } from "../../kit/model-server.ts";
import { code, openOwn } from "./own.ts";

const EMBEDS = "embeddinggemma-2:270m", tags = { tags: ["model.search-models", "model.own-server"] };
/** What search is given to ask with, together with the terms that the person has agreed to. */
async function opened(t: TestContext, { model = EMBEDS, ranks = "bge-reranker-v2-m3" } = {}) {
  const it = await openOwn(t), { server } = it.server.models.some(({ id }) => id === model) ? await it.add() : (it.server.models = [...it.server.models, { id: model }], await it.add());
  const got: { maker?: VectorMaker; ranker?: Ranker } = {}, { me } = it.here.orbit;
  me.items(vectorMakers, ([one]) => { if (one) void one.load().then(maker => { got.maker = maker; }); });
  me.items(rankers, ([one]) => { if (one) void one.load().then(ranker => { got.ranker = ranker; }); });
  await it.until(() => !!got.maker && !!got.ranker, "who makes vectors and who ranks");
  const vectors = await it.use(`${server}/${model}`, "vectors"), ranking = await it.use(`${server}/${ranks}`, "ranking");
  const asking = (seal: string, more: Partial<Asking> = {}): Asking => ({ seal, signal: new AbortController().signal, leaves: () => true, ...more });
  const bodies = (path: string) => it.server.asks(path).map(({ body }) => body);
  /** Changes what the server says before it arrives. */
  const twist = (change: (said: any) => unknown) => {
    const answer = it.server.answer.bind(it.server);
    it.server.answer = async (request, signal): Promise<NetResponse | NetAnswer> => {
      const reply = await answer(request, signal);
      return "body" in reply ? { ...reply, body: new TextEncoder().encode(JSON.stringify(change(JSON.parse(new TextDecoder().decode(reply.body as Uint8Array))))) } : reply;
    };
    return () => { it.server.answer = answer; };
  };
  return { ...it, asking, bodies, maker: got.maker!, me, ranker: got.ranker!, ranking, server, stand: it.server, twist, vectors };
}
const near = (a: Int8Array, b: readonly number[]) => alike([...a], b) / Math.hypot(...a);

test("each text gets its own vector whatever the order of the answer, and the request counts with its tokens and no price", { tags: ["model.search-models", "model.own-server", "model.usage"] }, async t => {
  const it = await opened(t), texts = ["Whales rest.", "A storm.", "望远镜可以借用。"], before = it.rows().length;
  const made = await it.world.finish(it.maker.make(texts, "passages", it.asking(it.vectors.seal)));
  deepStrictEqual(made.map((vector, at) => near(vector, meaningOf(`title: none | text: ${texts[at]}`)) > 0.98), [true, true, true]);
  const [sent] = it.bodies("/embeddings");
  deepStrictEqual(sent, { model: EMBEDS, input: texts.map(text => `title: none | text: ${text}`), encoding_format: "float" });
  await it.world.finish(it.maker.make(["who rests?"], "question", it.asking(it.vectors.seal)));
  deepStrictEqual(it.bodies("/embeddings")[1].input, ["task: search result | query: who rests?"]);
  await it.settle();
  const rows = [...it.me.all(exchanges)].slice(before);
  strictEqual(rows.length, 2);
  ok(!JSON.stringify(rows).includes("Whales"));
});

test("a model gets the words before a text that its maker asks for, and every other model the plain text", tags, async t => {
  const asks: readonly (readonly [string, string, string])[] = [
    ["qwen3-embedding:0.6b", "Instruct: Find the passages in my notes that answer the question\nQuery: rest", "rest"],
    ["multilingual-e5-small", "query: rest", "passage: rest"], ["nomic-embed-text:latest", "rest", "rest"],
  ];
  for (const [model, question, passage] of asks) {
    const it = await opened(t, { model }), all = Array.from({ length: 300 }, (_, i) => Math.cos(i));
    it.twist(said => ({ ...said, data: said.data.map((row: object) => ({ ...row, embedding: all })) }));
    const [one] = await it.world.finish(it.maker.make(["rest"], "question", it.asking(it.vectors.seal)));
    await it.world.finish(it.maker.make(["rest"], "passages", it.asking(it.vectors.seal)));
    deepStrictEqual(it.bodies("/embeddings").map(({ input }) => input[0]), [question, passage], model);
    strictEqual(one!.length, model.startsWith("qwen3") ? 256 : 300);
    strictEqual(Math.max(...one!), 127);
  }
});

test("vectors may be compared only for the same address and model", tags, async t => {
  const { maker: { fingerprint } } = await opened(t), here = { model: "server:a/one", destination: "http://localhost:11434/v1/embeddings" };
  strictEqual(fingerprint(here), fingerprint({ ...here }));
  strictEqual(new Set([here, { ...here, model: "server:a/two" }, { ...here, destination: "http://localhost:1234/v1/embeddings" }].map(fingerprint)).size, 3);
});

const wrong: readonly (readonly [string, (said: any) => unknown])[] = [
  ["a vector is missing", said => ({ ...said, data: said.data.slice(1) })], ["one comes twice", said => ({ ...said, data: [said.data[0], said.data[0]] })],
  ["one is longer", said => ({ ...said, data: [said.data[0], { ...said.data[1], embedding: [...said.data[1].embedding, 1] }] })],
  ["one is empty", said => ({ ...said, data: said.data.map((row: object) => ({ ...row, embedding: [] })) })],
  ["one has no direction", said => ({ ...said, data: said.data.map((row: { embedding: number[] }) => ({ ...row, embedding: row.embedding.map(() => 0) })) })],
  ["one holds no number", said => ({ ...said, data: said.data.map((row: { embedding: number[] }) => ({ ...row, embedding: row.embedding.map(() => "1") })) })],
  ["it is text in base64", said => ({ ...said, data: said.data.map((row: object) => ({ ...row, embedding: "AAAA" })) })], ["it is something else", () => []], ["it is null", () => null],
];
test("an answer that can't be a vector for each text is refused as a whole", tags, async t => {
  const it = await opened(t);
  for (const [what, change] of wrong) {
    const back = it.twist(change);
    await rejects(it.world.finish(it.maker.make(["a", "b"], "passages", it.asking(it.vectors.seal))), code("broken"), what);
    back();
  }
  strictEqual((await it.world.finish(it.maker.make(["a", "b"], "passages", it.asking(it.vectors.seal)))).length, 2);
});

test("nothing leaves with another seal, for the other work, after the yes is taken back, or when the asker says no at the last moment", { tags: ["model.search-models", "model.own-server", "model.disclosure"] }, async t => {
  const it = await opened(t), make = (asking: Asking) => it.world.finish(it.maker.make(["Whales rest."], "passages", asking)), rank = (asking: Asking) => it.world.finish(it.ranker.rank("rest", ["a", "b"], asking));
  const asked = it.stand.asked.length;
  await rejects(make(it.asking("another")), code("changed"));
  await rejects(make(it.asking(it.ranking.seal)), code("changed"));
  await rejects(rank(it.asking(it.vectors.seal)), code("changed"));
  await rejects(make(it.asking(it.vectors.seal, { leaves: () => false })));
  await rejects(rank(it.asking(it.ranking.seal, { leaves: () => false })));
  await it.press(updateServer, { server: it.server, address: "http://localhost:1234" });
  await rejects(make(it.asking(it.vectors.seal)));
  await it.press(updateServer, { server: it.server, address: it.stand.origin });
  await it.press(choose, { work: "vectors", model: `${it.server}/${EMBEDS}` });
  await it.press(deleteConsent, { account: it.vectors.account });
  await rejects(make(it.asking(it.vectors.seal)));
  await rejects(rank(it.asking(it.ranking.seal)));
  strictEqual(it.stand.asked.filter(({ path }) => path !== "/models").length, it.stand.asked.slice(0, asked).filter(({ path }) => path !== "/models").length);
});

test("why a server gave nothing is told apart, and giving up ends the request", { tags: ["model.search-models", "model.own-server", "model.why-not"] }, async t => {
  const it = await opened(t), make = (more: Partial<Asking> = {}) => it.world.finish(it.maker.make(["Whales rest."], "passages", it.asking(it.vectors.seal, more)));
  for (const [mood, why] of [["gone", "unreachable"], [404, "gone"], [413, "too-large"], [500, "service"]] as const) {
    it.stand.mood = mood;
    await rejects(make(), code(why), String(mood));
  }
  it.stand.mood = "silent";
  let isOpen = true;
  const answer = it.stand.answer.bind(it.stand), end = new AbortController(), asked = it.stand.asked.length;
  it.stand.answer = async (request, signal) => { signal.addEventListener("abort", () => { isOpen = false; }); return answer(request, signal); };
  const pending = it.maker.make(["Whales rest."], "passages", it.asking(it.vectors.seal, { signal: end.signal })).then(() => "answered", (error: { code?: string }) => error.code);
  await it.until(() => it.stand.asked.length > asked, "the request");
  end.abort();
  deepStrictEqual([await it.world.finish(pending), isOpen], ["stopped", false]);
});
