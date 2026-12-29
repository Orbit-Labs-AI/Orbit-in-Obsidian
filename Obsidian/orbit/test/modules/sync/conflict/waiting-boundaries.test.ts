import assert from "node:assert/strict";
import test from "node:test";
import {
  conflictLimits, conflicts, showConflicts, type ConflictEntry, type ConflictLedger,
} from "../../../../src/contracts/conflict.ts";
import type { WaitingSource } from "../../../../src/contracts/inbox.ts";
import type { Context, Eye } from "../../../../src/kernel/index.ts";
import { waiting } from "../../../../src/modules/sync/conflict/waiting.ts";

const tags = ["sync.conflict-todo"];
const row = (id: number): ConflictEntry => ({
  conflict: `conflict:note-${id}`, path: `Notes/Plan-${id}.md`, kind: "text", at: null,
  preview: "Tuesday or Wednesday?", round: "first", state: "open",
});

function feed(mine: ConflictEntry[], others: ConflictEntry[] = []) {
  const eye = {
    by: { person: "lin" }, signal: new AbortController().signal, may: () => ({ yes: true }),
    get: (of: unknown, key: string) => of === conflicts ? { $: { private: key === "conflict:note-200" } } : undefined,
  } as unknown as Eye;
  const context = { ...eye, me: "lin", workspace: { kind: "team", name: "Studio" } } as unknown as Context;
  const ledger: ConflictLedger = {
    async list({ offset = 0 }, _, onlyMine) {
      const entries = onlyMine ? mine : [...others, ...mine];
      return { entries: entries.slice(offset, offset + conflictLimits.page), total: entries.length };
    },
    find: async () => assert.fail("inbox should not read full note contents"),
    save: async () => assert.fail("counting must not save a decision"),
    keep: async () => assert.fail("counting must not save a receipt"),
  };
  const source: WaitingSource = waiting(context, ledger);
  return { read: async () => (await source.read(eye)).entries, source };
}

test("my private conflict after a full page is still private and other people's questions do not fill my inbox", { tags }, async () => {
  const mine = Array.from({ length: conflictLimits.page + 1 }, (_, i) => row(i));
  const others = Array.from({ length: conflictLimits.page }, (_, i) => row(1000 + i));
  const { read } = feed(mine, others);
  const entries = await read();
  assert.equal(entries.length, mine.length);
  assert.equal(new Set(entries.map(entry => entry.entry)).size, mine.length);
  assert.ok(entries.every(entry => entry.kind === "settle"));
  const unrelated = new Set<string>(others.map(item => item.conflict));
  assert.ok(entries.every(entry => !unrelated.has(entry.item)));
  const last = entries.find(entry => entry.item === "conflict:note-200");
  assert.equal(last?.private, true);
});

test("a rename, a decision and a rival reopen the same inbox item once, linked to the conflict rather than the reused path", { tags }, async () => {
  const original = row(5);
  const mine = [original];
  const { read, source } = feed(mine);
  const [first] = await read();
  assert.ok(first);
  mine.length = 0;
  assert.equal((await read()).length, 0);
  mine.push({ ...original, path: "Moved.md", round: "rival", state: "competing" });
  const now = await read();
  assert.equal(now.length, 1);
  const reopened = now[0]!;
  assert.equal(reopened.entry, first.entry);
  assert.notEqual(reopened.round, first.round);
  const open = source.opens?.({ ...reopened, read: false, source: "sync.conflict-todos", until: null });
  assert.equal(open?.by.id, showConflicts.id);
  assert.equal((open?.input as { conflict?: string }).conflict, original.conflict);
});
