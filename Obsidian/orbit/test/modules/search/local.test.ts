import { deepEqual, doesNotMatch, equal, match, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { accountsPart, choose, listModels, localInfo, localSearch, manageLocal, modelModule, status } from "../../../src/contracts/model.ts";
import { searchView } from "../../../src/contracts/search.ts";
import { localEmbeddings, workers } from "../../../src/contracts/services.ts";
import { dialogs, offer, Orbit, Refusal, type Draw, type Given } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { modelHost } from "../../kit/models.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { drawPartRow } from "../../../src/modules/config/rows.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { domHost } from "../../ui/dom-host.ts";
import { gemma, type GemmaFiles } from "../../../src/platform/desktop/gemma.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { addSecret, openSenses, titles, why } from "./senses.ts";

const tags = { tags: ["model.search-models", "search.meaning"] };
const bytes = new TextEncoder().encode("synthetic test model");
const hash = createHash("sha256").update(bytes).digest("hex");
const options = { work: "vectors" } as const;
const notes = { "Note.md": "a whale" };

const programText = "synthetic llama.cpp", programBytes = new TextEncoder().encode(programText);
const program = { url: "https://github.com/ggml-org/llama.cpp/releases/download/b1/llama-b1-bin-linux-x64.tar.gz", bytes: programBytes.length, sha256: createHash("sha256").update(programText).digest("hex"), kept: 40 };

function fixture() {
  const state = {
    supported: true, free: 800_000_000, license: "apache-2.0", corrupt: false, cut: false,
    requests: [] as string[], prompts: [] as string[], partial: [] as number[], installed: "", order: [] as string[], present: true, programSha: program.sha256,
    held: false, waiting: Promise.resolve(), staged: false, blocked: false, raw: "", failRun: false,
    pauseDownload: false, downloadSignal: undefined as AbortSignal | undefined, discard: Promise.resolve(), discarding: false,
    metaRevision: "1".repeat(40), metaSha: hash, metaBytes: bytes.length,
    appended: Promise.withResolvers<void>(), closing: Promise.withResolvers<void>(),
  };
  const files: GemmaFiles = {
    async free() {
      if (state.blocked) throw new Refusal("unavailable", "unsafe model directory");
      return state.free;
    },
    current: async () => state.installed ? { path: "model", bytes: bytes.length, sha: state.installed, stamp: state.installed } : undefined,
    async stage() {
      state.staged = true;
      return {
        path: "partial",
        async append(part) { state.partial.push(...part); state.appended.resolve(); },
        async finish() {},
        async publish(sha) { state.order.push("publish"); deepEqual(state.partial, [...bytes]); state.installed = sha; },
        async discard() { state.order.push("discard"); state.discarding = true; state.closing.resolve(); await state.discard; state.staged = false; state.partial = []; },
      };
    },
    async *read(path) { yield path === "partial" ? Uint8Array.from(state.partial) : bytes; },
    async remove(sha) { equal(sha, state.installed); state.installed = ""; },
  };
  const local = gemma(files, {
    available: async () => state.supported,
    installed: async () => state.present,
    async run(file, inputs, { signal, leaves }) {
      state.order.push("run");
      if (file !== "partial") {
        if (state.failRun) throw new Refusal("unavailable", "llama-embedding exited");
        state.held = true;
        await state.waiting;
        if (!leaves() || signal.aborted) throw new Refusal("changed", "source changed");
        state.prompts.push(...inputs);
      }
      return inputs.map(text => /whale|cetacean|sea\b/.test(text) ? [1, 0] : [0, 1]);
    },
    release: async () => { state.order.push("release"); },
  }, async (url, offset, most, signal) => {
    if (url.includes("/api/models/")) {
      state.requests.push("details");
      const card = { sha: state.metaRevision, cardData: { license: state.license }, siblings: [{ rfilename: "embeddinggemma-2-Q8_0.gguf", lfs: { sha256: state.metaSha, size: state.metaBytes } }] };
      return { status: 200, headers: {}, out: (async function* () { yield new TextEncoder().encode(state.raw || JSON.stringify(card)); })() };
    }
    match(url, /\/resolve\/1{40}\/embeddinggemma-2-Q8_0\.gguf$/);
    equal(most, bytes.length - offset);
    state.requests.push("weights:" + offset);
    async function* receive() {
      if (state.pauseDownload) {
        state.downloadSignal = signal;
        yield bytes.subarray(0, 4);
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      }
      if (!offset && state.cut) { yield bytes.subarray(0, 4); return; }
      signal.throwIfAborted();
      yield state.corrupt ? new Uint8Array(most) : bytes.subarray(offset);
    }
    return { status: offset ? 206 : 200, headers: { "content-range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}` }, out: receive() };
  }, {
    get build() { return { ...program, sha256: state.programSha }; },
    async fetch(url, most) { state.order.push("fetch"); equal(url, program.url); equal(most, program.bytes); return programBytes; },
    async install() { state.order.push("install"); },
    async remove() { state.order.push("remove-program"); },
  }, { revision: "1".repeat(40), file: "embeddinggemma-2-Q8_0.gguf", bytes: bytes.length, sha256: hash, licence: "apache-2.0" });
  const pressed = (signal = new AbortController().signal) => {
    let fresh = true;
    return local.for({ by: { person: "me" }, module: "model", signal, pressed: true, operation: "model.manage-local", takePress() { const yes = fresh; fresh = false; return yes; } });
  };
  return { state, local, pressed };
}

async function accounts(t: TestContext, s: Awaited<ReturnType<typeof openSenses>>) {
  const dom = domHost(), box = dom.win.document.createElement("div"), life = new AbortController();
  const opened: Given[] = [];
  dom.win.document.body.append(box);
  const { orbit } = s.here;
  const stay = settingsStay(orbit.stay(orbit.me, life.signal), {
    device: { form: "computer", carrier: null }, open: async what => { opened.push(what); },
    note: () => null, pressed: () => orbit.press(),
  });
  let end: (() => void) | undefined;
  const off = stay.parts(parts => {
    const part = parts.find(item => item.id === accountsPart.id);
    if (part && !end) end = drawPartRow(dom.host, stay, part)(box);
  });
  t.after(() => { end?.(); off(); life.abort(); dom.dispose(); });
  await s.pass(500);
  dom.flushFrames();
  deepEqual(dom.errors, []);
  return { box, opened };
}

test("the desktop Model and accounts row opens the consent sheet by a real button before installation", tags, async t => {
  const { local, state } = fixture(), s = await openSenses(t, { local });
  const { box, opened } = await accounts(t, s);
  const row = [...box.querySelectorAll<HTMLElement>(".orbit-setting-state")].find(one => one.textContent?.includes("EmbeddingGemma 2"));
  ok(row, box.textContent ?? "");
  const button = row.querySelector("button");
  ok(button, "the uninstalled model needs an actionable control");
  button.click();
  await s.pass(50);
  deepEqual(opened, [localSearch]);
  deepEqual(state.requests, []);
});

async function firstSearch(t: TestContext, local: ReturnType<typeof fixture>["local"]) {
  const dom = domHost(), doc = dom.win.document;
  const opened: string[] = [];
  const ui = {
    host: dom.host, here: dom.ground,
    stay: (signal: AbortSignal) => s.here.orbit.stay(s.me(), signal),
    async open(what: Given<Draw>, input = {}) {
      opened.push(what.id);
      const life = new AbortController(), { signal } = life, stay = ui.stay(signal);
      const ready = Promise.withResolvers<Draw>(), el = doc.createElement("div");
      stay.items(what.to, items => {
        const item = items.find(one => one.id === what.id);
        if (item) void item.load().then(ready.resolve, ready.reject);
      });
      const draw = await ready.promise;
      doc.body.append(el);
      const close = () => { life.abort(); el.remove(); };
      t.after(close);
      await draw({ el, signal, host: dom.host, input, title() {}, close, pressed: () => s.here.orbit.press() }, stay);
    },
  } as Screens;
  const s = await openSenses(t, { local, notes, ui });
  t.after(() => dom.dispose());
  const settle = async () => { await s.pass(500); dom.clock.pass(0); await s.pass(500); dom.flushFrames(); };
  const button = (label: string) => [...doc.querySelectorAll("button")].find(one => one.textContent?.includes(label));
  const click = async (label: string) => {
    const target = button(label);
    ok(target, `Expected ${label} in ${doc.body.textContent}`);
    target.click();
    await settle();
  };
  await s.look({ words: "whale", meaning: true });
  deepEqual(opened, []);
  await s.soon(ui.open(searchView, {}));
  await settle();
  const field = doc.querySelector<HTMLInputElement>(".orbit-page-find input");
  ok(field);
  const checkScope = async (label: string) => {
    await click(label);
    match(doc.querySelector(".orbit-popover")?.textContent ?? "", /DOCX.*50 MB/);
    dom.pressKey("Escape");
    await settle();
    ok(!doc.querySelector(".orbit-popover"));
  };
  ok(!button(localSearch.name.en));
  await checkScope("What can I find in attachments?");
  field.value = "whale";
  field.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
  await settle();
  const wordsStillWork = () => {
    equal(doc.querySelector<HTMLInputElement>(".orbit-page-find input")?.value, "whale");
    match(doc.querySelector(".orbit-search .orbit-list-line")?.textContent ?? "", /Note/);
  };
  await checkScope("1 note, some skipped, by words only");
  wordsStillWork();
  deepEqual(opened, [searchView.id]);
  return { s, dom, doc, opened, button, click, wordsStillWork };
}

test("attachment scope stays available before and after typing; local setup keeps the query on cancel and installs once after agreement", tags, async t => {
  const { local, state } = fixture();
  const { s, dom, doc, opened, button, click, wordsStillWork } = await firstSearch(t, local);
  deepEqual(state.requests, []);
  await click(localSearch.name.en);
  deepEqual(opened, [searchView.id, localSearch.id]);
  deepEqual(state.requests, []);
  match(doc.body.textContent ?? "", /Apache 2\.0/);
  await click("Cancel");
  wordsStillWork();
  ok(button("1 note, some skipped, by words only"));
  await click(localSearch.name.en);
  state.license = "unknown";
  await click("Check size on Hugging Face");
  wordsStillWork();
  state.license = "apache-2.0";
  const free = state.free;
  state.free = 0;
  await click("Retry");
  match(doc.body.textContent ?? "", /Free another/);
  await click("Agree and download");
  deepEqual(state.requests, ["details", "details"]);
  wordsStillWork();
  state.free = free;
  await click("Check again");
  deepEqual(state.requests, ["details", "details", "details"]);
  deepEqual(state.prompts, []);
  await click("Agree and download");
  equal((await s.made()).here, true);
  await click("Close");
  wordsStillWork();
  ok(!button(localSearch.name.en));
  deepEqual(state.requests, ["details", "details", "details", "weights:0"]);
  equal(state.order.filter(step => step === "publish").length, 1);
  deepEqual(s.sent(), []);
  deepEqual(dom.errors, []);
});

test("Stop in the local search dialog aborts the pending download and discards it without reporting a problem", tags, async t => {
  const { local, state } = fixture(), dom = domHost(), life = new AbortController(), { signal } = life;
  state.present = false;
  const world = new World(), device = new Device(world, modules.filter(part => part.of === modelModule));
  const fake = createFakeWorkers({ signal }), refused: unknown[] = [];
  const ui = { host: dom.host, here: dom.ground, stay: (until: AbortSignal) => device.orbit.stay(device.orbit.me, until) } as Screens;
  const orbit = device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
    ...device.setup(), environment: { device: "computer" }, refused: error => refused.push(error),
    services: [offer(screens, ui), offer(localEmbeddings, local), offer(workers, fake.service), modelHost(signal, "computer")],
  }));
  t.after(async () => { life.abort(); await world.finish(orbit.close()); await fake.dispose(); dom.dispose(); });
  const stay = orbit.stay(orbit.me, signal), ready = Promise.withResolvers<Draw>();
  stay.items(dialogs, items => {
    const item = items.find(one => one.id === localSearch.id);
    if (item) void item.load().then(ready.resolve, ready.reject);
  });
  const draw = await world.finish(ready.promise), el = dom.win.document.createElement("div");
  dom.win.document.body.append(el);
  await draw({ el, signal, host: dom.host, input: {}, title() {}, close: () => life.abort(), pressed: () => orbit.press() }, stay);
  const settle = async () => { dom.clock.pass(0); await world.run(world.now + 100); dom.flushFrames(); };
  const click = async (label: string) => {
    const button = [...el.querySelectorAll("button")].find(one => one.textContent?.includes(label));
    ok(button, el.textContent ?? label);
    button.click();
    await settle();
  };
  await settle();
  await click("Check size on Hugging Face");
  match(el.textContent ?? "", /llama\.cpp b13805/);
  match(el.textContent ?? "", /github\.com/);
  match(el.textContent ?? "", /outside the vault/);
  match(el.textContent ?? "", /MIT/);
  deepEqual(state.requests, ["details"]);
  state.pauseDownload = true;
  await click("Agree and download");
  equal(state.partial.length, 4);
  equal(state.downloadSignal?.aborted, false);
  await click("Stop");
  const stopAbortedAfterClick = state.downloadSignal?.aborted;
  const discardedAfterClick = state.discarding && !state.staged && !state.partial.length;
  deepEqual({ stopAbortedAfterClick, discardedAfterClick }, { stopAbortedAfterClick: true, discardedAfterClick: true });
  deepEqual(orbit.problems, []);
  deepEqual(refused, []);
  deepEqual(dom.errors, []);
});

test("a blocked cache leaves accounts, explicit server choices and literal search usable", tags, async t => {
  const { local, state } = fixture();
  state.blocked = true;
  const { s, button } = await firstSearch(t, local);
  ok(!button(localSearch.name.en));
  const key = await s.add();
  const info = (await s.soon(s.me().call(localInfo, {}))).out;
  equal(info.supported, false);
  equal((await s.soon(s.me().call(status, options))).out.blocked?.why, "local-unavailable");
  ok((await s.soon(s.me().call(listModels, options))).out.models.some(item => item.provider === key));
  const { box } = await accounts(t, s);
  match(box.textContent!, /Connect an account/i);
  match(box.textContent!, /storage unavailable/i);
  equal((await s.look("whale")).found[0]?.file, "Note.md");
  deepEqual(state.requests, []);
});

test("malformed model metadata is refused without acquiring weights", tags, async () => {
  const { pressed, state } = fixture();
  for (state.raw of ["{", "null", '{"siblings":{}}']) await rejects(pressed().review(), { code: "broken" });
  deepEqual(state.requests, ["details", "details", "details"]);
});

test("the download sheet's Stop ends the acquisition only after the partial file has been discarded", tags, async () => {
  const { state, pressed } = fixture(), stop = new AbortController(), hold = Promise.withResolvers<void>();
  const { ticket } = await pressed().review();
  state.pauseDownload = true;
  state.discard = hold.promise;
  let done = false;
  const caught = rejects(pressed().install(ticket, stop.signal).next().finally(() => { done = true; }), { name: "AbortError" });
  await state.appended.promise;
  stop.abort();
  await state.closing.promise;
  try { equal(done, false); } finally { hold.resolve(); }
  await caught;
  deepEqual([state.staged, state.partial], [false, []]);
  ok((await pressed().review()).ticket);
});

test("a fresh review immediately after a cancelled operation waits for its pending discard", tags, async t => {
  const { state, local } = fixture(), s = await openSenses(t, { local });
  const offer = await s.press(manageLocal, { action: "review" }), hold = Promise.withResolvers<void>();
  state.pauseDownload = true;
  state.discard = hold.promise;
  const call = s.me().call(manageLocal, { action: "install", ticket: offer!.ticket }, { press: s.here.orbit.press() });
  const rejected = rejects(Promise.resolve(call), { code: "uncertain" });
  await s.pass(200);
  equal(state.partial.length, 4);
  call.cancel();
  await s.soon(rejected);
  ok(state.discarding);
  const retry = s.me().call(manageLocal, { action: "review" }, { press: s.here.orbit.press() });
  let finished = false;
  const result = Promise.resolve(retry).finally(() => { finished = true; });
  const observed = Promise.allSettled([result]);
  try {
    await s.pass(100);
    equal(finished, false, "retry must not encounter a busy staging area");
  } finally { hold.resolve(); await s.soon(observed); }
  deepEqual([state.staged, state.partial, state.installed], [false, [], ""]);
  ok((await result).out?.ticket);
});

for (const failure of ["missing file", "runtime exit"] as const) test(`a local ${failure} pauses indexing, not a bad passage or an account error`, tags, async t => {
  const { state, local } = fixture(), s = await openSenses(t, { local, notes });
  state.installed = hash;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  await s.pass(31_000);
  await s.look("whale");
  await s.made();
  if (failure === "missing file") state.installed = "";
  else state.failRun = true;
  s.write("New.md", "a second whale");
  await s.pass(3_000);
  const progress = await s.ready();
  ok(progress?.waits, JSON.stringify(progress));
  ok(progress.ready < progress.all, "unindexed passages must not count as ready");
  match(progress.waits.en, /local|computer/i);
  doesNotMatch(progress.waits.en, /address|key|server|account/i);
  ok(titles(await s.look({ words: "second", meaning: false })).includes("New"));
  deepEqual(state.requests, []);
});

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

test("model.list for vectors returns the local EmbeddingGemma option through its output schema", tags, async t => {
  const { local } = fixture(), s = await openSenses(t, { local });
  const listed = (await s.soon(s.me().call(listModels, options))).out.models;
  const offered = listed.find(one => one.model === "local/embeddinggemma-2");
  ok(offered, "the local EmbeddingGemma option must be listed");
  deepEqual({ model: offered.model, name: offered.name, provider: offered.provider, providerName: offered.providerName, levels: offered.levels }, { model: "local/embeddinggemma-2", name: "EmbeddingGemma 2", provider: "local", providerName: "llama.cpp", levels: [] });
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

test("model weights come only from the revision and SHA-256 pinned in source, never metadata that names another file", tags, async () => {
  const { pressed, state } = fixture();
  state.metaRevision = "2".repeat(40);
  await rejects(pressed().review(), { code: "broken" });
  state.metaRevision = "1".repeat(40);
  state.metaSha = "3".repeat(64);
  await rejects(pressed().review(), { code: "broken" });
  state.metaSha = hash;
  state.metaBytes = bytes.length + 1;
  await rejects(pressed().review(), { code: "broken" });
  deepEqual(state.requests, ["details", "details", "details"]);
  state.metaBytes = bytes.length;
  state.corrupt = true;
  const work = pressed().install((await pressed().review()).ticket);
  await rejects((async () => { for await (const part of work) void part; })(), { code: "checksum" });
  deepEqual([state.staged, state.installed, state.order], [false, "", ["release", "discard"]]);
});

test("the source pins the official EmbeddingGemma 2 revision, size and SHA-256", tags, async () => {
  const { gemmaWeights } = await import("../../../src/platform/desktop/gemma.ts");
  deepEqual(gemmaWeights, {
    revision: "6ea3e3a309d12a4779cfda98b8c19800d2d5da71", file: "embeddinggemma-2-Q8_0.gguf",
    bytes: 309855456, sha256: "2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135", licence: "apache-2.0",
  });
});

test("what holds the model for the trial run is ended before the file is published", tags, async () => {
  const { pressed, state } = fixture();
  const work = pressed().install((await pressed().review()).ticket);
  while (!(await work.next()).done);
  deepEqual(state.order, ["run", "release", "publish", "release", "discard"]);
});

test("the offer names the program that runs the model when the computer has none, and a computer that has one gets no program", tags, async () => {
  const { pressed, state } = fixture();
  state.present = false;
  const offer = await pressed().review();
  deepEqual(offer.program, { name: "llama.cpp b13805", licence: "MIT", url: program.url, bytes: program.bytes });
  equal(offer.reserve, 512 * 1024 * 1024 + program.bytes + program.kept);
  deepEqual(state.requests, ["details"]);
  state.present = true;
  equal((await pressed().review()).program, undefined);
});

test("the program is fetched with the model after the same press: no space refuses before anything is fetched, a wrong SHA-256 leaves nothing", tags, async () => {
  const { pressed, state } = fixture();
  state.present = false;
  const offer = await pressed().review();
  state.free = offer.bytes + offer.reserve - 1;
  await rejects(pressed().install(offer.ticket).next(), { code: "disk" });
  deepEqual([state.requests, state.order], [["details"], []]);
  state.free = offer.bytes + offer.reserve;
  state.programSha = "0".repeat(64);
  const work = pressed().install((await pressed().review()).ticket);
  equal((await work.next()).value, bytes.length);
  await rejects(work.next(), { code: "checksum" });
  deepEqual([state.order, state.staged, state.installed], [["fetch", "release", "discard"], false, ""]);
  state.programSha = program.sha256;
  state.order.length = 0;
  const again = pressed().install((await pressed().review()).ticket);
  while (!(await again.next()).done);
  deepEqual(state.order, ["fetch", "install", "run", "release", "publish", "release", "discard"]);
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

test("removing the local model keeps the file while another member uses it and deletes it with the last one", tags, async t => {
  const { local, state } = fixture();
  state.installed = hash;
  const s = await openSenses(t, { local });
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  const first = (await s.soon(s.me().call(localInfo, {}))).out;
  deepEqual([first.sha, first.usedByOthers], [hash, false]);
  const setup = s.here.setup.bind(s.here), host = s.here.host.bind(s.here);
  await s.close();
  s.here.host = () => ({ ...host(), profile: { prefix: "" } });
  s.here.setup = () => ({ ...setup(), person: "another" });
  await s.begin();
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  const shared = (await s.soon(s.me().call(localInfo, {}))).out;
  deepEqual([shared.sha, shared.usedByOthers], [hash, true]);
  await s.press(manageLocal, { action: "remove", ticket: shared.sha });
  const afterSecond = (await s.soon(s.me().call(localInfo, {}))).out;
  deepEqual([state.installed, afterSecond.sha, afterSecond.usedByOthers], [hash, hash, true]);
  await s.close();
  s.here.setup = setup;
  s.here.host = host;
  await s.begin();
  const last = (await s.soon(s.me().call(localInfo, {}))).out;
  deepEqual([last.sha, last.usedByOthers], [hash, false]);
  equal((await s.soon(s.me().call(status, options))).out.terms?.provider, "local");
  await s.press(manageLocal, { action: "remove", ticket: last.sha });
  deepEqual([state.installed, (await s.soon(s.me().call(localInfo, {}))).out.sha], ["", ""]);
});

test("a second member using local search cannot change the first member's server choice or ranking approval", tags, async t => {
  const { local, state } = fixture();
  state.installed = hash;
  const s = await openSenses(t, { local }), key = await s.add();
  await s.use("vectors", key);
  await s.use("ranking", key);
  const current = async (work: "vectors" | "ranking") => (await s.soon(s.me().call(status, { work }))).out;
  const first = await current("vectors"), rank = await current("ranking");
  ok(first.terms && rank.terms && !rank.blocked);
  const setup = s.here.setup.bind(s.here), host = s.here.host.bind(s.here);
  await s.close();
  s.here.host = () => ({ ...host(), profile: { prefix: "" } });
  s.here.setup = () => ({ ...setup(), person: "another" });
  await s.begin();
  equal((await current("vectors")).terms, null);
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  equal((await current("vectors")).terms?.provider, "local");
  equal((await current("ranking")).blocked?.why, "no-choice");
  await s.close();
  s.here.setup = setup;
  s.here.host = host;
  await s.begin();
  equal((await current("vectors")).terms?.seal, first.terms.seal);
  equal((await current("ranking")).terms?.seal, rank.terms.seal);
  equal((await current("ranking")).blocked, null);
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

test("a ranker works beside the local model once it is agreed after the switch; an agreement from before the switch does not count", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes: { ...notes, "Second.md": "whale at sea" } });
  const key = await s.add(), ranking = async () => (await s.soon(s.me().call(status, { work: "ranking" }))).out;
  await s.use("ranking", key);
  equal((await ranking()).blocked, null);
  state.installed = hash;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  equal((await ranking()).blocked?.why, "consent");
  await s.agree("ranking");
  const agreed = await ranking();
  equal(agreed.blocked, null);
  match(agreed.terms!.disclosure.en, /up to 20 finds each time \(found by EmbeddingGemma 2 on this computer\), go to .* for bge-reranker-v2-m3/);
  await s.pass(31_000);
  await s.made();
  await s.look("whale");
  ok(state.prompts.some(text => text.includes("query: whale")), "the local model made the question vector");
  equal(s.server.asks("/rerank").length, 1);
  await s.press(choose, { work: "ranking", model: null });
  await s.use("ranking", key);
  equal((await ranking()).blocked, null);
  await s.look("sea");
  equal(s.server.asks("/rerank").length, 2);
  await s.press(choose, { ...options, model: null });
  equal((await ranking()).blocked?.why, "consent");
  await s.look("whale");
  equal(s.server.asks("/rerank").length, 2);
  deepEqual(state.requests, []);
});

test("taking the local model away does not bring back an agreement from before it", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes });
  const key = await s.add(), ranking = async () => (await s.soon(s.me().call(status, { work: "ranking" }))).out;
  await s.use("ranking", key);
  state.installed = hash;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  equal((await ranking()).blocked?.why, "consent");
  await s.press(choose, { ...options, model: null });
  equal((await ranking()).blocked?.why, "consent");
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  equal((await ranking()).blocked?.why, "consent");
  await s.press(manageLocal, { action: "remove", ticket: hash });
  equal((await ranking()).blocked?.why, "consent");
  await s.look("whale");
  equal(s.server.asks("/rerank").length, 0);
});

test("beside the local model an agent's search is ordered only by a ranker on this computer, and a private search by none", tags, async t => {
  const { local, state } = fixture();
  const s = await openSenses(t, { local, notes: { ...notes, "Second.md": "whale at sea" }, server: new StandInServer("https://models.example.org") });
  const far = await s.add();
  state.installed = hash;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  await s.use("ranking", far);
  equal((await s.soon(s.me().call(status, { work: "ranking" }))).out.terms?.here, false);
  await s.pass(31_000);
  await s.made();
  await s.look("whale", s.agent());
  equal(s.server.asks("/rerank").length, 0);
  await s.look("whale");
  equal(s.server.asks("/rerank").length, 1);
  await s.look({ words: "whale", private: true });
  equal(s.server.asks("/rerank").length, 1);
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

test("turning local search off, choosing another model and Remove end the running server at once", tags, async t => {
  const { local, state } = fixture();
  state.installed = hash;
  const s = await openSenses(t, { local });
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  state.order.length = 0;
  await s.press(choose, { ...options, model: null });
  ok(state.order.includes("release"));
  state.order.length = 0;
  await s.press(choose, { ...options, model: "local/embeddinggemma-2" });
  state.order.length = 0;
  const key = await s.add();
  await s.use("vectors", key);
  ok(state.order.includes("release"));
  state.order.length = 0;
  state.installed = hash;
  await s.press(manageLocal, { action: "remove", ticket: hash });
  ok(state.order.includes("release"));
});

test("the local row names the remote model search uses when there is no llama.cpp and still opens the fetch", tags, async t => {
  const { local, state } = fixture();
  state.supported = false;
  const s = await openSenses(t, { local, notes }), key = await s.add();
  await s.use("vectors", key);
  const { box, opened } = await accounts(t, s);
  const row = [...box.querySelectorAll<HTMLElement>(".orbit-setting-state, .orbit-setting-item")].find(one => one.textContent?.includes("EmbeddingGemma 2"));
  ok(row, box.textContent ?? "");
  const { choice } = (await s.soon(s.me().call(status, options))).out;
  ok(choice);
  ok(row.textContent?.includes(`Semantic search uses ${choice.name}.`), row.textContent ?? "");
  doesNotMatch(row.textContent ?? "", /only keyword search is available|search goes by words/i);
  const button = row.querySelector("button");
  ok(button, "the row keeps the action that opens the local search sheet");
  button.click();
  await s.pass(50);
  deepEqual(opened, [localSearch]);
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
