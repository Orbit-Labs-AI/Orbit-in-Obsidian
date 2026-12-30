import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSources, type Visibility } from "../../../src/contracts/context.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";
import { makeAsk, openHarness } from "./harness.ts";

const note = (file: FileKey): Handle => ({ on: { to: "file", file }, why: "here", seen: null, words: null });

interface Reach {
  privacy: Visibility;
  scope: Visibility;
  answer: Visibility;
  readonly calls: { readonly path: string; readonly signal: AbortSignal | undefined }[];
  live?: (path: string, signal?: AbortSignal) => Promise<Visibility>;
}

async function team(path = "Team/Fresh.md") {
  const reach: Reach = { privacy: "shared", scope: "shared", answer: "shared", calls: [] };
  const guard: Guard = {
    generation: 1, limit: 0, privacyReady: true,
    excluded: () => false, beforeWrite: async () => {},
    privacy: () => reach.privacy,
    privacyLive: async (asked, signal) => {
      reach.calls.push({ path: asked, signal });
      if (reach.live) return reach.live(asked, signal);
      reach.scope = reach.answer;
      return reach.answer;
    },
    ignoresChanged() {}, delivered() {},
    going: async () => new Map(), coming: async () => new Map(),
  };
  const guardModule = contract({
    id: "test-transfer", name: { zh: "测试传输", en: "Test transfer" },
    gives: [give(transferGuard, { id: "test-transfer.guard", feature: "guard.private-folder", data: null })],
  });
  const registerModule = contract({
    id: "aaa-register", name: { zh: "测试登记", en: "Test register" },
    gives: [give(fileRegister, { id: "aaa.register", feature: "document.move-tracking", data: {} })],
  });
  let real: FileRegister | undefined;
  const register: FileRegister = {
    privacy: () => reach.scope,
    keyOf: (at, eye) => reach.scope === "unknown" ? undefined : real?.keyOf(at, eye),
    about: (key, eye) => reach.scope === "unknown" ? { is: "unknown", key } : real?.about(key, eye) ?? { is: "unknown", key },
    canonical: (key, eye) => real?.canonical(key, eye) ?? key,
    keysOf: (target, eye) => reach.scope === "unknown" ? [] : real?.keysOf(target, eye) ?? [],
    same: (a, b, eye) => real?.same(a, b, eye) ?? a === b,
    watch: listener => real?.watch(listener) ?? (() => {}),
  };
  const extra: Module[] = [
    { of: guardModule, load: async () => ({ default: implement(guardModule, () => ({ gives: { "test-transfer.guard": guard } })) }) },
    { of: registerModule, load: async () => ({ default: implement(registerModule, () => ({ gives: { "aaa.register": register } })) }) },
  ];
  const env = await openHarness({ workspace: "team", shared: true, extra, privacy: { git: async () => "excluded" } });
  env.orbit.me.items(fileRegister, items => { real = items.find(one => one.module === "document")?.code; });
  const file = await env.addNote(path, path.startsWith("Private/") ? "# Secret\n\nHidden words." : "# Fresh\n\nFirst question words.");
  return { env, reach, file };
}

test("a team note whose register scope is unknown waits for the live privacy answer and then joins the packet", { tags: ["context.pack", "context.privacy"] }, async () => {
  const { env, reach, file } = await team();
  try {
    reach.privacy = "unknown"; reach.scope = "unknown"; reach.answer = "shared";
    const packet = await env.pack(makeAsk("What is here?", [note(file)]), 4_000, env.orbit.me);
    const source = packet.sources.find(s => s.address === file);
    assert.ok(source, `note must reach the packet: ${JSON.stringify(packet.omitted)}`);
    assert.match(source.text, /First question words/);
    assert.equal(source.private, false);
    assert.equal(packet.hasPrivate, false);
    assert.deepEqual(reach.calls.map(c => c.path), ["Team/Fresh.md"]);
    assert.ok(reach.calls[0]!.signal instanceof AbortSignal, "the reader's signal is handed to the live privacy question");
    assert.equal(env.isCurrent(packet), true);
    reach.scope = "unknown";
    assert.equal(env.isCurrent(packet), false, "a later unknown scope invalidates the packet");
  } finally {
    await env.close();
  }
});

test("a team note whose live privacy answer stays unknown is still denied", { tags: ["context.pack", "context.privacy"] }, async () => {
  const { env, reach, file } = await team();
  try {
    reach.privacy = "unknown"; reach.scope = "unknown"; reach.answer = "unknown";
    const packet = await env.pack(makeAsk("What is here?", [note(file)]), 4_000, env.orbit.me);
    assert.equal(packet.sources.length, 0);
    const omitted = packet.omitted.find(one => one.address === file);
    assert.equal(omitted?.why, "not-allowed");
    assert.equal(omitted?.title, null);
    assert.doesNotMatch(JSON.stringify(packet), /First question words|Fresh/);
    assert.deepEqual(reach.calls.map(c => c.path), ["Team/Fresh.md"]);
  } finally {
    await env.close();
  }
});

test("a team note whose live privacy answer is private is denied while its mark says shared", { tags: ["context.pack", "context.privacy"] }, async () => {
  const { env, reach, file } = await team();
  try {
    reach.privacy = "unknown"; reach.scope = "unknown"; reach.answer = "private";
    const packet = await env.pack(makeAsk("What is here?", [note(file)]), 4_000, env.orbit.me);
    assert.equal(packet.sources.length, 0);
    const omitted = packet.omitted.find(one => one.address === file);
    assert.equal(omitted?.why, "not-allowed");
    assert.equal(omitted?.title, null);
    assert.doesNotMatch(JSON.stringify(packet), /First question words|Fresh/);
    assert.deepEqual(reach.calls.map(c => c.path), ["Team/Fresh.md"]);
  } finally {
    await env.close();
  }
});

test("a team note marked private whose live privacy answer is shared is denied", { tags: ["context.pack", "context.privacy"] }, async () => {
  const { env, reach, file } = await team("Private/Secret.md");
  try {
    reach.privacy = "unknown"; reach.scope = "unknown"; reach.answer = "shared";
    const packet = await env.pack(makeAsk("What is here?", [note(file)]), 4_000, env.orbit.me);
    assert.equal(packet.sources.length, 0);
    const omitted = packet.omitted.find(one => one.address === file);
    assert.equal(omitted?.why, "not-allowed");
    assert.equal(omitted?.title, null);
    assert.doesNotMatch(JSON.stringify(packet), /Hidden words|Secret/);
    assert.deepEqual(reach.calls.map(c => c.path), ["Private/Secret.md"]);
  } finally {
    await env.close();
  }
});

test("a source standing check asks the guard's live privacy before reporting a fresh team note", { tags: ["context.freshness", "context.privacy"] }, async () => {
  const { env, reach, file } = await team();
  try {
    const revision = await env.version(file);
    reach.privacy = "unknown"; reach.scope = "unknown"; reach.answer = "shared";
    const { out } = await env.call(checkSources, { sources: [{ address: file, revision }] });
    assert.deepEqual(out.sources, [{ title: "Fresh", state: "same" }]);
    assert.deepEqual(reach.calls.map(c => c.path), ["Team/Fresh.md"]);
    reach.scope = "unknown"; reach.answer = "unknown";
    const again = await env.call(checkSources, { sources: [{ address: file, revision }] });
    assert.notEqual(again.out.sources[0]?.state, "same", "a scope that stays unknown never reports the source as unchanged");
  } finally {
    await env.close();
  }
});

test("the live privacy question sees the reader's abort and ends the packet", { tags: ["context.pack", "context.privacy"] }, async () => {
  const { env, reach, file } = await team();
  try {
    reach.privacy = "unknown"; reach.scope = "unknown";
    reach.live = (_path, signal) => new Promise<Visibility>(resolve => {
      if (signal?.aborted) resolve("unknown");
      else signal?.addEventListener("abort", () => resolve("unknown"), { once: true });
    });
    const controller = new AbortController(), reader = env.orbit.stay(env.orbit.me, controller.signal);
    env.world.later(50, () => controller.abort());
    await assert.rejects(env.pack(makeAsk("What is here?", [note(file)]), 4_000, reader), (error: unknown) => error instanceof Error && error.name === "AbortError");
    assert.equal(reach.calls.length, 1);
    assert.equal(reach.calls[0]!.signal?.aborted, true, "the live question sees the reader's abort");
  } finally {
    await env.close();
  }
});
