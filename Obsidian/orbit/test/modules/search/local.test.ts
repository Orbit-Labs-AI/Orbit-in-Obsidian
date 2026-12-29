import { deepEqual, doesNotMatch, equal, match, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { choose, listModels, localInfo, manageLocal, status } from "../../../src/contracts/model.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { gemma, type GemmaFiles } from "../../../src/platform/desktop/gemma.ts";
import { addSecret, openSenses, titles, why } from "./senses.ts";

const tags = { tags: ["model.search-models", "search.meaning"] };
const bytes = new TextEncoder().encode("synthetic test model");
const hash = createHash("sha256").update(bytes).digest("hex");
const options = { work: "vectors" } as const;
const notes = { "Note.md": "a whale" };

function fixture() {
  const state = {
    supported: true, free: 800_000_000, license: "apache-2.0", corrupt: false, cut: false,
    requests: [] as string[], prompts: [] as string[], partial: [] as number[], installed: "",
    held: false, waiting: Promise.resolve(), staged: false,
  };
  const files: GemmaFiles = {
    free: async () => state.free,
    current: async () => state.installed ? { path: "model", bytes: bytes.length, sha: state.installed, stamp: state.installed } : undefined,
    async stage() {
      state.staged = true;
      return {
        path: "partial",
        async append(part) { state.partial.push(...part); },
        async finish() {},
        async publish(sha) { deepEqual(state.partial, [...bytes]); state.installed = sha; },
        async discard() { state.staged = false; state.partial = []; },
      };
    },
    async *read(path) { yield path === "partial" ? Uint8Array.from(state.partial) : bytes; },
    async remove(sha) { equal(sha, state.installed); state.installed = ""; },
  };
  const local = gemma(files, {
    available: async () => state.supported,
    async run(file, inputs, signal, leaves) {
      if (file !== "partial") {
        state.held = true;
        await state.waiting;
        if (!leaves() || signal.aborted) throw new Refusal("changed", "source changed");
        state.prompts.push(...inputs);
      }
      return inputs.map(text => /whale|cetacean|sea\b/.test(text) ? [1, 0] : [0, 1]);
    },
  }, async (url, offset, most, signal) => {
    if (url.includes("/api/models/")) {
      state.requests.push("details");
      const card = { sha: "1".repeat(40), cardData: { license: state.license }, siblings: [{ rfilename: "embeddinggemma-2-Q8_0.gguf", lfs: { sha256: hash, size: bytes.length } }] };
      return { status: 200, headers: {}, out: (async function* () { yield new TextEncoder().encode(JSON.stringify(card)); })() };
    }
    match(url, /\/resolve\/1{40}\/embeddinggemma-2-Q8_0\.gguf$/);
    equal(most, bytes.length - offset);
    state.requests.push("weights:" + offset);
    async function* receive() {
      if (!offset && state.cut) { yield bytes.subarray(0, 4); return; }
      signal.throwIfAborted();
      yield state.corrupt ? new Uint8Array(most) : bytes.subarray(offset);
    }
    return { status: offset ? 206 : 200, headers: { "content-range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}` }, out: receive() };
  });
  const pressed = (signal = new AbortController().signal) => {
    let fresh = true;
    return local.for({ by: { person: "me" }, module: "model", signal, pressed: true, operation: "model.manage-local", takePress() { const yes = fresh; fresh = false; return yes; } });
  };
  return { state, local, pressed };
}

test("the first search on a supported computer offers EmbeddingGemma 2 without acquiring anything", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes });
  const initial = (await s.soon(s.me().call(status, options))).out;
  equal(initial.choice?.name, "EmbeddingGemma 2");
  equal(initial.terms, null);
  match(initial.blocked!.says.en, /download/i);
  const found = await s.look({ words: "whale", meaning: true });
  equal(found.found[0]?.file, "Note.md");
  ok(why(found).includes("meaning-off"));
  await s.pass(32_000);
  await rejects(s.soon(s.me().call(manageLocal, { action: "review" })), { code: "person-only" });
  await rejects(s.press(manageLocal, { action: "install", ticket: "not-read" }), { code: "changed" });
  deepEqual(state.requests, []);
  state.license = "unknown";
  await rejects(s.press(manageLocal, { action: "review" }), { code: "broken" });
  state.license = "apache-2.0";
  const offer = await s.press(manageLocal, { action: "review" });
  equal(offer!.bytes, bytes.length);
  ok(offer!.reserve > bytes.length);
  equal(offer!.free, state.free);
  deepEqual(state.requests, ["details", "details"]);
  equal(s.sent().length, 0);
});

test("disk headroom is rechecked at consent; a mismatched SHA-256 leaves no file", tags, async () => {
  const { pressed, state } = fixture();
  const offer = await pressed().review();
  state.free = offer.bytes + offer.reserve - 1;
  await rejects(pressed().install(offer.ticket).next(), { code: "disk" });
  deepEqual(state.requests, ["details"]);
  state.free++;
  state.corrupt = true;
  const work = pressed().install((await pressed().review()).ticket);
  equal((await work.next()).value, bytes.length);
  await rejects(work.next(), { code: "checksum" });
  deepEqual([state.staged, state.partial, state.installed], [false, [], ""]);
});

test("Stop before publication discards staged bytes and consumes the consent; a cut stream resumes at the exact byte", tags, async () => {
  const { state, pressed } = fixture();
  const stop = new AbortController(), { ticket } = await pressed().review(), download = pressed(stop.signal).install(ticket);
  await download.next();
  ok(state.staged);
  stop.abort();
  await rejects(download.next(), { name: "AbortError" });
  deepEqual([state.staged, state.partial, state.installed], [false, [], ""]);
  await rejects(pressed().install(ticket).next(), { code: "changed" });
  state.cut = true;
  const restart = pressed().install((await pressed().review()).ticket);
  await restart.next();
  ok((await restart.next()).done);
  deepEqual(state.requests.slice(-2), ["weights:0", "weights:4"]);
  equal(state.installed, hash);
  equal(state.staged, false);
});

test("the existing index uses only local, public, in-scope passages and makes no requests after installation", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes: { ...notes, "Hidden/A.md": "closedmarker", ".private.md": "dotmarker" } });
  await s.closes("Hidden");
  await s.press(addSecret, { title: "pocketmarker", private: true });
  const offer = await s.press(manageLocal, { action: "review" });
  await s.press(manageLocal, { action: "install", ticket: offer!.ticket });
  const info = (await s.soon(s.me().call(localInfo, {}))).out;
  equal(info.sha, hash);
  equal(info.bytes, bytes.length);
  const current = (await s.soon(s.me().call(status, options))).out;
  equal(current.terms?.here, true);
  await s.pass(31_000);
  await s.look("whale");
  await s.made();
  ok(titles(await s.look("cetacean")).includes("Note"));
  await s.look({ words: "whale", private: true });
  const sent = state.prompts.join(" ");
  match(sent, /title: none \| text: .*whale/s);
  match(sent, /task: search result \| query: cetacean/);
  doesNotMatch(sent, /closedmarker|pocketmarker|dotmarker/);
  deepEqual(state.requests, ["details", "weights:0"]);
  deepEqual(s.sent(), []);
  await s.press(manageLocal, { action: "remove", ticket: info.sha });
  equal(state.installed, "");
  equal((await s.soon(s.me().call(localInfo, {}))).out.bytes, 0);
  ok(why(await s.look({ words: "cetacean", meaning: true })).includes("meaning-off"));
  equal((await s.look("whale")).found[0]?.file, "Note.md");
});

test("switching to local discards the old question vector and suspends even a previously approved server ranker", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes: { ...notes, "Second.md": "whale at sea" } });
  const key = await s.add();
  await s.use("vectors", key);
  await s.use("ranking", key);
  await s.pass(31_000);
  await s.look("whale");
  await s.made();
  ok(s.sent().some(text => text.includes("query: whale")));
  ok(s.server.asks("/rerank").length);
  const before = [s.sent().length, s.server.asks("/rerank").length];
  state.installed = hash;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  await s.pass(1_000);
  await s.made();
  await s.look("whale");
  await s.look("sea");
  ok(state.prompts.some(text => text.includes("query: whale")));
  deepEqual([s.sent().length, s.server.asks("/rerank").length], before);
  deepEqual(state.requests, []);
});

test("a source deleted while the local runtime is starting cannot be dispatched", tags, async t => {
  const { local, state } = fixture(), pending = Promise.withResolvers<void>();
  const s = await openSenses(t, { local, notes: { "Gone.md": "removedmarker" } });
  state.installed = hash;
  state.waiting = pending.promise;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  await s.pass(31_000);
  await s.look({ words: "removedmarker", meaning: false });
  for (let i = 0; i < 20 && !state.held; i++) await s.pass(200);
  ok(state.held);
  s.remove("Gone.md");
  await s.pass(300);
  pending.resolve();
  await s.pass(2_000);
  doesNotMatch(state.prompts.join(" "), /removedmarker/);
  deepEqual(titles(await s.look("removedmarker")), []);
  deepEqual(state.requests, []);
});

for (const form of ["computer", "phone"] as const) test(`${form} without a runtime stays lexical rather than choosing a configured server`, tags, async t => {
  const { state, local } = fixture();
  state.supported = false;
  const s = await openSenses(t, { form, notes, local });
  if (form === "computer") await s.add();
  const listed = (await s.soon(s.me().call(listModels, options))).out.models;
  ok(listed.every(item => !item.chosen));
  const result = await s.look({ words: "whale", meaning: true });
  ok(why(result).includes(form === "computer" ? "meaning-off" : "meaning-on-computer"));
  equal(result.found[0]?.file, "Note.md");
  deepEqual(s.sent(), []);
  deepEqual(state.requests, []);
});
