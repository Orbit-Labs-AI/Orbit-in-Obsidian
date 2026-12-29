import assert from "node:assert/strict";
import { test } from "node:test";
import { CardStore, retryAfter } from "../../../src/modules/card/store.ts";
import { resolveCard } from "../../../src/modules/card/sources.ts";
import type { CardDiagnostic, CardResult, GitHubSource } from "../../../src/contracts/card.ts";
import * as fixtures from "./fixtures.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const jsonRes = (body: unknown, status = 200) => ({ status, headers: { "content-type": "application/json" }, body: enc(JSON.stringify(body)) });

test("CardStore deduplicates in-flight loads, caps parallelism at 4, enforces 20 s job deadline and backs off failures", { tags: ["card.load-policy", "card.cache"] }, async t => {
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb();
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

  const store = new CardStore({ web: fake.service, clock });
  t.after(() => store.dispose());
  const post = (id: string) => resolveCard(`https://x.com/sample/status/${id}`, false)!;

  const pending = Promise.all(["1", "2", "3", "4", "5", "6", "7", "8", "1", "2"].map(id => store.load(post(id))));
  await clock.advance(0);
  assert.equal(active, 4);
  gate.resolve();
  const results = await pending;
  assert.ok(results.every(r => r.state === "ok"));
  assert.equal(calls, 8);
  assert.equal(peak, 4);
  assert.equal(store.peek(post("3"))?.state, "ok");

  const fail = await store.load(post("13"));
  assert.equal(fail.state, "error");
  assert.equal(store.peek(post("13"))?.state, "error");
  await clock.advance(61_000);
  assert.equal(store.peek(post("13")), null);

  assert.equal(retryAfter({ state: "error", count: 1 }), 60_000);
  assert.equal(retryAfter({ state: "error", count: 2 }), 120_000);
  assert.equal(retryAfter({ state: "error", count: 10 }), 300_000);
  assert.equal(retryAfter({ state: "gone", count: 1 }), 3_600_000);
  assert.equal(retryAfter({ state: "connect", count: 1 }), 600_000);

  const signals: AbortSignal[] = [];
  const hungStore = new CardStore({
    web: fake.service,
    clock,
    fetcher: async (_ref, ctx) => {
      signals.push(ctx.signal);
      return await new Promise<CardResult>(() => {});
    },
  });
  t.after(() => hungStore.dispose());
  const loads = Array.from({ length: 5 }, (_, i) => hungStore.load(post(String(100 + i))));
  await clock.advance(0);
  assert.equal(signals.length, 4);
  await clock.advance(20_000);
  assert.equal(signals.length, 5);
  assert.ok(signals.slice(0, 4).every(s => s.aborted));
  assert.equal(signals[4]?.aborted, false);
  const settled = await Promise.all(loads.slice(0, 4));
  assert.ok(settled.every(r => r.state === "error"));
});

test("backwards wall-clock shifts neither block retries nor hide stale cached cards", { tags: ["card.cache", "card.load-policy"] }, async t => {
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb({ handler: async () => jsonRes({ ...fixtures.reply, id_str: "21" }) });
  const store = new CardStore({ web: fake.service, clock });
  t.after(() => store.dispose());
  const post = (id: string) => resolveCard(`https://x.com/sample/status/${id}`, false)!;

  await store.fail(post("1"), "error");
  await store.fail(post("2"), "gone");
  clock.shiftWallClock(-3_600_000);
  await clock.advance(120_000);
  assert.equal(store.peek(post("1")), null);
  await store.fail(post("1"), "error");
  store.trim();
  assert.equal(store.failures.has("x:2"), false);
  await clock.advance(60_000);
  assert.equal(store.peek(post("1")), null);

  await store.load(post("21"));
  const freshPeek = store.peek(post("21"));
  assert.equal(freshPeek?.state, "ok");
  if (freshPeek?.state === "ok") assert.equal(freshPeek.stale, false);
  clock.shiftWallClock(-3_600_000);
  const stalePeek = store.peek(post("21"));
  assert.equal(stalePeek?.state, "ok");
  if (stalePeek?.state === "ok") assert.equal(stalePeek.stale, true);
});

test("private GitHub repos are never cached, MRU cache limit holds including 0, and height map caps at 500", { tags: ["card.cache", "card.github-private", "card.show"] }, async t => {
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb({
    handler: async req => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: enc(`<head><title>${new URL(req.url).pathname}</title></head>`),
    }),
  });

  const privateSource: GitHubSource = {
    connected: () => true,
    lookup: () => null,
    fetchCard: async () => ({ repo: "acme/secret", kind: "issue", number: 1, title: "Secret", state: "open", author: "ada" }),
  };

  const store = new CardStore({ web: fake.service, clock, githubSource: () => privateSource });
  t.after(() => store.dispose());
  const privRef = resolveCard("https://github.com/acme/secret/issues/1", true)!;
  const privRes = await store.load(privRef);
  assert.equal(privRes.state, "ok");
  assert.equal(store.entries.has(privRef.id), false);

  const mru = new CardStore({ web: fake.service, clock, limit: 2 });
  t.after(() => mru.dispose());
  const ref = (s: string) => resolveCard(`https://example.com/${s}`, true)!;
  await mru.load(ref("a"));
  await mru.load(ref("b"));
  assert.equal(mru.peek(ref("a"))?.state, "ok");
  await mru.load(ref("c"));
  assert.deepEqual([...mru.entries.keys()], [ref("a").id, ref("c").id]);

  mru.limit = 0;
  mru.trim();
  assert.equal(mru.entries.size, 0);
  await mru.load(ref("d"));
  assert.equal(mru.entries.size, 0);
  assert.equal(mru.peek(ref("d")), null);

  for (let i = 0; i < 510; i++) mru.recordHeight(`x:${i}`, 100 + i);
  assert.equal(mru.heights.size, 500);
});

test("offline mode cancels in-flight and queued requests, blocks late responses and keeps cached cards visible", { tags: ["card.offline"] }, async t => {
  const clock = fixtures.makeFakeClock();
  const gate = Promise.withResolvers<void>();
  const fake = fixtures.createFakeWeb({
    handler: async req => {
      const id = new URL(req.url).searchParams.get("id");
      await gate.promise;
      return id === "1" ? { status: 429, headers: {}, body: enc("limit") } : jsonRes({ ...fixtures.reply, id_str: id ?? "1" });
    },
  });

  const store = new CardStore({ web: fake.service, clock });
  t.after(() => store.dispose());
  const refs = Array.from({ length: 8 }, (_, i) => resolveCard(`https://x.com/reader/status/${i + 1}`, false)!);
  const pending = refs.map(r => store.load(r));
  await clock.advance(0);
  assert.equal(fake.requests.length, 4);
  assert.equal(store.queue.length, 4);

  store.offline = true;
  gate.resolve();
  await clock.advance(0);
  await Promise.all(pending);
  assert.equal(fake.requests.length, 4);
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
  assert.equal(store.entries.has(refs[2]!.id), false);
});

test("failed renewal returns kept card with true age, partial never downgrades, gone deletes, and diagnostics stay URL-free", { tags: ["card.refresh", "card.refused-reason", "card.diagnostics"] }, async t => {
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb();
  const diags: CardDiagnostic[] = [];

  let mode: "ok" | "partial" | "fail" | "gone" | "refused" = "ok";
  const store = new CardStore({
    web: fake.service,
    clock,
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
  if (partialRes.state === "ok") assert.equal(partialRes.data.title, "Full");

  await clock.advance(8 * 24 * 3_600_000);
  mode = "fail";
  const failRes = await store.load(ref, { force: true });
  assert.equal(failRes.state, "ok");
  if (failRes.state === "ok") {
    assert.equal(failRes.data.title, "Full");
    assert.equal(failRes.stale, true);
  }
  assert.equal(store.recentFailure(ref.id)?.state, "error");

  mode = "refused";
  assert.equal((await store.load(ref, { force: true })).state, "ok");
  store.offline = true;
  assert.equal((await store.load(ref, { force: true })).state, "ok");
  store.offline = false;
  mode = "gone";
  const goneRes = await store.load(ref, { force: true });
  assert.equal(goneRes.state, "gone");
  assert.equal(store.entries.has(ref.id), false);

  mode = "refused";
  const refRes = await store.load(ref, { force: true });
  assert.equal(refRes.state, "refused");
  assert.equal(store.peek(ref)?.state, "refused");

  assert.ok(diags.length >= 4);
  for (const d of diags) {
    assert.equal(JSON.stringify(d).includes("secret-path"), false);
    assert.equal(JSON.stringify(d).includes("token=xyz"), false);
  }
});
