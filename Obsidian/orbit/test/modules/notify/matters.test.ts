import assert from "node:assert/strict";
import { test } from "node:test";
import type { Listed } from "../../../src/contracts/inbox.ts";
import { reviews } from "../../../src/contracts/notify.ts";
import type { Context, Key } from "../../../src/kernel/index.ts";
import { waitingMatter } from "../../../src/modules/notify/matters.ts";

const context = (kind: "solo" | "team"): Context => ({
  me: "me", device: "dev-1", workspace: { kind, name: "Harbour" },
  nameOf: (id: string) => id === "bob" ? "Bob" : "",
  say: (words: { zh: string; en: string }, values: Record<string, string | number> = {}) =>
    words.en.replace(/\{([^{}]+)\}/g, (_, key) => String(values[key] ?? key)),
}) as unknown as Context;

const entry = (change: Partial<Listed>): Listed => ({
  source: "review.waiting", entry: "review/r1", round: "1", kind: "revise", item: "review:plan" as Key,
  title: "Plan", line: null, where: "Notes/Plan.md", since: "2026-12-30T00:00:00.000Z", due: null,
  from: null, revision: null, private: false, read: false, until: null, ...change,
});

test("notify.system-banners: a person is not told about their own Inbox entry, while colleagues and agents still reach them", { tags: ["notify.system-banners"] }, () => {
  const solo = context("solo"), team = context("team");
  assert.equal(waitingMatter(solo, entry({})), null, "solo revise from nobody is the sole person's own request");
  assert.equal(waitingMatter(solo, entry({ kind: "review", from: { person: "me", agent: null } })), null);
  assert.equal(waitingMatter(team, entry({ kind: "revise", from: { person: "me", agent: null } })), null);
  assert.equal(waitingMatter(team, entry({ kind: "mention", from: { person: "me", agent: null } })), null);
  assert.equal(waitingMatter(team, entry({ kind: "revise", from: { person: "bob", agent: null } }))?.kind, reviews);
  assert.equal(waitingMatter(team, entry({ kind: "accept", from: { person: "bob", agent: null } })) !== null, true);
  assert.equal(waitingMatter(solo, entry({ kind: "revise", from: { person: "me", agent: "alphaino" } }))?.kind, reviews);
  assert.equal(waitingMatter(team, entry({ kind: "revise", from: { person: "bob", agent: "alphaino" } }))?.kind, reviews);
  const review = waitingMatter(solo, entry({ kind: "review", from: { person: "me", agent: "alphaino" } }));
  assert.equal(review?.kind, reviews);
  assert.match(review!.says, /waits for your review/);
  assert.equal(waitingMatter(team, entry({ kind: "due" })), null, "a kind without a telling stays silent");
});
