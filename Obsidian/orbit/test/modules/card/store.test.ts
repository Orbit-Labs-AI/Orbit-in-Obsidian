import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeNet } from "../../kit/services/net.ts";
import {
  CACHE_FILE_MAX_CHARS,
  CACHE_VERSION,
  CardStore,
  FETCH_JOB_DEADLINE_MS,
  MAX_PARALLEL,
  RETRY_MAX,
  retryAfter,
} from "../../../src/modules/card/store.ts";
import { resolveCard } from "../../../src/modules/card/sources.ts";
import type { CardDiagnostic, CardResult, GitHubSource } from "../../../src/contracts/card.ts";
import * as fixtures from "./fixtures.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const jsonRes = (body: unknown, status = 200) => ({ status, headers: { "content-type": "application/json" }, body: enc(JSON.stringify(body)) });

test("CardStore deduplicates in-flight loads, caps parallelism at 4, enforces 20 s job deadline and backs off failures", { tags: ["card.load-policy", "card.cache"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = createFakeNet({ signal: life.signal });
  const gate = Promise.withResolvers<void>();
  let active = 0;
  let peak = 0;
  let calls = 0;

  fake.setHandler(async req => {
    const id = new URL(req.url).searchParams.get("id");
    calls += 1;
    active += 1;
    peak = Math.max(peak, active);
    await gate.promise;
    active -= 1;
    return !id || id === "13" ? { status: 500, headers: {}, body: enc("err") } : jsonRes({ ...fixtures.reply, id_str: id });
  });

  let saves = 0;
  const store = new CardStore({ net: fake.service, clock, persist: () => { saves += 1; } });
  t.after(() => store.dispose());
  const post = (id: string) => resolveCard(`https://x.com/sample/status/${id}`, false)!;

  const pending = Promise.all(["1", "2", "3", "4", "5", "6", "7", "8", "1", "2"].map(id => store.load(post(id))));
  await clock.advance(0);
  assert.equal(active, MAX_PARALLEL);
  gate.resolve();
  const results = await pending;
  assert.ok(results.every(r => r.state === "ok"));
  assert.equal(calls, 8, "duplicate IDs share one request");
  assert.ok(peak <= MAX_PARALLEL);
  assert.equal(store.peek(post("3"))?.state, "ok");
  assert.ok(saves >= 8);

  const fail = await store.load(post("13"));
  assert.equal(fail.state, "error");
  assert.equal(store.peek(post("13"))?.state, "error");
  await clock.advance(61e3);
  assert.equal(store.peek(post("13")), null);

  assert.equal(RETRY_MAX, 5 * 60e3);
  assert.equal(retryAfter({ state: "error", count: 10 }), 5 * 60e3);
  assert.equal(retryAfter({ state: "gone", count: 1 }), 3600e3);
  assert.equal(retryAfter({ state: "connect", count: 1 }), 10 * 60e3);

  const signals: AbortSignal[] = [];
  const hungStore = new CardStore({
    net: fake.service,
    clock,
    persist: () => {},
    fetcher: async (_ref, ctx) => {
      signals.push(ctx.signal);
      return await new Promise<CardResult>(() => {});
    },
  });
  t.after(() => hungStore.dispose());
  const loads = Array.from({ length: MAX_PARALLEL + 1 }, (_, i) => hungStore.load(post(String(100 + i))));
  await clock.advance(0);
  assert.equal(signals.length, MAX_PARALLEL);
  await clock.advance(FETCH_JOB_DEADLINE_MS);
  assert.equal(signals.length, MAX_PARALLEL + 1, "deadline frees slot for queued card");
  assert.ok(signals.slice(0, MAX_PARALLEL).every(s => s.aborted));
  assert.equal(signals[MAX_PARALLEL]?.aborted, false);
  const settled = await Promise.all(loads.slice(0, MAX_PARALLEL));
  assert.ok(settled.every(r => r.state === "error"));
});

test("backwards wall-clock shifts neither block retries nor hide stale cached cards when online", { tags: ["card.cache", "card.load-policy"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = createFakeNet({ signal: life.signal, handler: async () => jsonRes({ ...fixtures.reply, id_str: "21" }) });
  const store = new CardStore({ net: fake.service, clock, persist: () => {} });
  t.after(() => store.dispose());
  const post = (id: string) => resolveCard(`https://x.com/sample/status/${id}`, false)!;

  store.fail(post("1"), "error");
  store.fail(post("2"), "gone");
  clock.shiftWallClock(-3600e3);
  await clock.advance(120e3);
  assert.equal(store.peek(post("1")), null);
  store.fail(post("1"), "error");
  store.trim();
  assert.equal(store.failures.has("x:2"), false);
  await clock.advance(60e3);
  assert.equal(store.peek(post("1")), null);

  await store.load(post("21"));
  const reloaded = new CardStore({ net: fake.service, clock, persist: () => {}, saved: JSON.parse(store.serialize()) });
  t.after(() => reloaded.dispose());
  const freshPeek = reloaded.peek(post("21"));
  assert.equal(freshPeek?.state, "ok");
  if (freshPeek?.state === "ok") assert.equal(freshPeek.stale, false);
  clock.shiftWallClock(-3600e3);
  const stalePeek = reloaded.peek(post("21"));
  if (stalePeek?.state === "ok") assert.equal(stalePeek.stale, true);
  reloaded.offline = true;
  const offPeek = reloaded.peek(post("21"));
  if (offPeek?.state === "ok") assert.equal(offPeek.stale, false);
});

test("private GitHub repos are never cached or serialized, and cache size/char limits keep MRU entries and heights", { tags: ["card.cache", "card.github-private", "card.show"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = createFakeNet({ signal: life.signal });

  const privateSource: GitHubSource = {
    connected: () => true,
    lookup: () => null,
    fetchCard: async () => ({ repo: "acme/secret", kind: "issue", number: 1, title: "Secret", state: "open", author: "ada" }),
  };

  let saves = 0;
  const store = new CardStore({ net: fake.service, clock, persist: () => { saves += 1; }, githubSource: () => privateSource });
  t.after(() => store.dispose());
  const privRef = resolveCard("https://github.com/acme/secret/issues/1", true)!;
  const privRes = await store.load(privRef);
  assert.equal(privRes.state, "ok");
  assert.equal(store.entries.has(privRef.id), false, "private GitHub card never enters cache");
  assert.equal(saves, 0);

  const poisoned = {
    v: CACHE_VERSION,
    entries: {
      "github:issue:acme/secret#1": { data: { kind: "github", v: 1, itemKind: "issue", repo: "acme/secret", url: privRef.url, site: "GitHub", title: "Leak", description: "", picture: "", icon: "", author: "", date: "" }, fetched: clock.now(), used: clock.now() },
      "x:bad": { data: { v: 0 }, fetched: 1, used: 1 },
    },
    heights: { "x:1": 240 },
  };
  const hydrated = new CardStore({ net: fake.service, clock, persist: () => {}, saved: poisoned });
  t.after(() => hydrated.dispose());
  assert.equal(hydrated.entries.size, 0, "private GitHub and old schema entries dropped on hydrate");
  assert.equal(hydrated.heights.get("x:1"), 240);

  const mru = new CardStore({ net: fake.service, clock, persist: () => {} });
  t.after(() => mru.dispose());
  const bigDesc = "x".repeat(Math.ceil(CACHE_FILE_MAX_CHARS / 3));
  for (let i = 0; i < 5; i++) {
    mru.entries.set(`web:https://example.com/${i}`, {
      data: { kind: "web", v: 1, url: `https://example.com/${i}`, site: "example.com", title: String(i), description: bigDesc, picture: "", icon: "", author: "", date: "" },
      fetched: i,
      used: i,
    });
  }
  const serialized = JSON.parse(mru.serialize()) as { entries: Record<string, unknown> };
  assert.ok(JSON.stringify(serialized).length <= CACHE_FILE_MAX_CHARS + 400);
  assert.deepEqual(Object.keys(serialized.entries), ["web:https://example.com/4", "web:https://example.com/3"]);

  mru.limit = 0;
  assert.deepEqual(Object.keys(JSON.parse(mru.serialize()).entries), []);
  mru.trim();
  assert.equal(mru.entries.size, 5, "memory keeps working set even when persisted limit is 0");

  for (let i = 0; i < 510; i++) mru.recordHeight(`x:${i}`, 100 + i);
  assert.equal(mru.heights.size, 500);
});

test("offline mode cancels in-flight and queued requests, blocks late responses and keeps cached cards visible", { tags: ["card.offline"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const gate = Promise.withResolvers<void>();
  const fake = createFakeNet({
    signal: life.signal,
    handler: async req => {
      const id = new URL(req.url).searchParams.get("id");
      await gate.promise;
      return id === "1" ? { status: 429, headers: {}, body: enc("limit") } : jsonRes({ ...fixtures.reply, id_str: id ?? "1" });
    },
  });

  const store = new CardStore({ net: fake.service, clock, persist: () => {} });
  t.after(() => store.dispose());
  const refs = Array.from({ length: MAX_PARALLEL * 2 }, (_, i) => resolveCard(`https://x.com/reader/status/${i + 1}`, false)!);
  const pending = refs.map(r => store.load(r));
  await clock.advance(0);
  assert.equal(fake.requests.length, MAX_PARALLEL);
  assert.equal(store.queue.length, MAX_PARALLEL);

  store.offline = true;
  gate.resolve();
  await clock.advance(0);
  await Promise.all(pending);
  assert.equal(fake.requests.length, MAX_PARALLEL, "no fallback or queued requests started after going offline");
  assert.equal(store.entries.size, 0);
  assert.equal(store.failures.size, 0);
  assert.equal(store.loading.size, 0);
  assert.equal((await store.load(refs[1]!, { force: true })).state, "offline");

  store.offline = false;
  assert.equal((await store.load(refs[1]!)).state, "ok");
  assert.equal(store.peek(refs[1]!)?.state, "ok");

  const early = store.load(refs[2]!);
  store.offline = true;
  store.offline = false;
  await early;
  assert.equal(store.entries.has(refs[2]!.id), false, "offline-then-online invalidates prior load");
});

test("refresh keeps cached card on transient failure or partial downgrade, replaces on gone, and emits URL-free diagnostics", { tags: ["card.refresh", "card.refused-reason", "card.diagnostics"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = createFakeNet({ signal: life.signal });
  const diags: CardDiagnostic[] = [];

  let mode: "ok" | "partial" | "fail" | "gone" | "refused" = "ok";
  const store = new CardStore({
    net: fake.service,
    clock,
    persist: () => {},
    onDiagnostic: d => diags.push(d),
    fetcher: async ref => {
      if (mode === "fail") throw new Error("timeout");
      if (mode === "gone") return { state: "gone" };
      if (mode === "refused") return { state: "refused", reason: "blocked-address" };
      if (mode === "partial") {
        return {
          state: "ok",
          partial: true,
          data: { kind: "web", v: 1, url: ref.url, site: "example.com", title: "Partial", description: "", picture: "", icon: "", author: "", date: "" },
        };
      }
      return {
        state: "ok",
        data: { kind: "web", v: 1, url: ref.url, site: "example.com", title: "Full", description: "Good", picture: "", icon: "", author: "", date: "" },
      };
    },
  });
  t.after(() => store.dispose());
  const ref = resolveCard("https://example.com/secret-path?token=xyz", true)!;

  assert.equal((await store.load(ref)).state, "ok");
  mode = "partial";
  const partialRes = await store.load(ref, { force: true });
  assert.equal(partialRes.state, "ok");
  if (partialRes.state === "ok") assert.equal(partialRes.data.title, "Full", "partial response never downgrades full cached card");

  mode = "fail";
  const failRes = await store.load(ref, { force: true });
  assert.equal(failRes.state, "error");
  assert.equal(store.peek(ref)?.state, "ok", "cached card survives transient refresh failure");

  mode = "gone";
  const goneRes = await store.load(ref, { force: true });
  assert.equal(goneRes.state, "gone");
  assert.equal(store.entries.has(ref.id), false, "definitive 404/410 deletes cached card");

  mode = "refused";
  const refRes = await store.load(ref, { force: true });
  assert.equal(refRes.state, "refused");
  assert.equal(store.peek(ref)?.state, "refused");

  assert.ok(diags.length >= 4);
  for (const d of diags) {
    assert.equal(JSON.stringify(d).includes("secret-path"), false, "diagnostics never contain URLs");
    assert.equal(JSON.stringify(d).includes("token=xyz"), false);
  }

  let forgetWrites = 0;
  const quiet = new CardStore({ net: fake.service, clock, persist: () => { forgetWrites += 1; } });
  t.after(() => quiet.dispose());
  quiet.forget(["x:missing"]);
  quiet.clear();
  assert.equal(forgetWrites, 0);
});
