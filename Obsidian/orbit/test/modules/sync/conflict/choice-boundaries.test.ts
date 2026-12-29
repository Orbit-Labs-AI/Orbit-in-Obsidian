import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  conflictReceipts, type ConflictIssue, type ConflictKey, type ConflictLedger, type ConflictFiles,
  type ConflictUpdate, type ConflictVersion,
} from "../../../../src/contracts/conflict.ts";
import type { ManagedNotes } from "../../../../src/contracts/docmodel.ts";
import { transferGuard } from "../../../../src/contracts/guard.ts";
import { digest, type Context, type Eye, type Revision, type Speaker, type Values } from "../../../../src/kernel/index.ts";
import { canonical } from "../../../../src/shared/old.ts";
import { domHost } from "../../../ui/dom-host.ts";
import { choices } from "../../../../src/modules/sync/conflict/choice.ts";
import { records } from "../../../../src/modules/sync/conflict/records.ts";
import { card } from "../../../../src/modules/sync/conflict/card.ts";

const first = "Tuesday\n";
const second = "Wednesday\n";
const original = "📅\n" + first + "Lunch\nThursday\n";
const stamp = { person: null, device: null, at: null };
const encode = (text: string) => new TextEncoder().encode(text);
const sum = (text: string) => createHash("sha256").update(text).digest("hex");
const file = (text: string): ConflictVersion => ({ bytes: encode(text), sum: sum(text), by: stamp });
const side = (words: string) => ({ by: stamp, words, sum: sum(original.replace(first, words)), copy: null });
const issue: ConflictIssue = {
  kind: "text", file: null, first: side(first), second: side(second), base: "Monday\n",
  anchor: {
    reason: "changed", quote: first, prefix: "📅\n", suffix: "Lunch\nThursday\n",
    line: 1, from: "📅\n".length, to: ("📅\n" + first).length,
  },
};

function comparison(path = "Plan.txt", local = false) {
  let conflict = "conflict:plan" as ConflictKey;
  const signal = new AbortController().signal;
  const by = { person: "lin" };
  const journal: ConflictUpdate[] = [];
  const undo: string[] = [];
  const state = {
    text: original, round: "a", mayEdit: true, late: "", failSaved: false, writes: 0,
    receipt: undefined as Values<typeof conflictReceipts> | undefined,
  };
  const now = () => ({ path, version: sum(state.text), text: state.text.replaceAll("\r\n", "\n"), headings: [] });
  const notes: ManagedNotes = {
    read: async () => now(),
    create: async () => assert.fail("a reviewed note already exists"),
    async write(request) {
      if (state.late) state.text += state.late;
      const changes = request.make(now());
      assert.equal(request.undo, "own step");
      if (changes.length) {
        undo.push(state.text);
        let result = now().text;
        for (const c of [...changes].sort((a, b) => b.from - a.from)) {
          result = result.slice(0, c.from) + c.insert + result.slice(c.to);
        }
        state.text = state.text.includes("\r\n") ? result.replaceAll("\n", "\r\n") : result;
        state.writes++;
      }
      return { path, version: now().version, back: [], already: false, saved: false };
    },
  };
  const files: ConflictFiles = {
    connect: () => () => {},
    local: async () => local ? [JSON.stringify({
      schema: 1, id: "934df785-ec3d-4da8-a07c-97ee291f526c", path, kind: issue.kind, base: issue.base,
      ...issue.anchor, ours: first, theirs: second,
    })] : [],
    inspect: async () => file(state.text),
    preserve: async () => assert.fail("a passage needs no new file"),
    async replace(target, seen, next) {
      assert.equal(target, path);
      assert.ok(!target.endsWith(".md"), "Markdown must use the managed editor");
      if (seen.sum !== sum(state.text)) return false;
      assert.ok(next);
      state.text = new TextDecoder().decode(next);
      state.writes++;
      return true;
    },
  };
  const ledger: ConflictLedger = {
    list: async () => assert.fail("review has an exact key"),
    async find(id) {
      assert.equal(id, conflict);
      const rival = state.round !== "a";
      return {
        issue, revision: local ? null : state.round as Revision,
        entry: { conflict, path, kind: issue.kind, preview: first, round: state.round, at: null, state: rival ? "competing" : "open" },
        picks: rival ? [first, second].map((words, index) => ({
          choice: { take: index ? "second" as const : "first" as const, selected: sum(words) }, by: stamp,
        })) : [],
      };
    },
    async keep(_, receipt, caller) {
      if (receipt.stage === "saved" && state.failSaved) throw new Error("device stopped before saved receipt");
      state.receipt = structuredClone({ ...receipt, actor: digest(canonical(caller.by)) });
    },
    async save(update) { journal.push(update); },
  };
  const may = () => state.mayEdit ? { yes: true } : { yes: false, code: "denied", says: { en: "Read only", zh: "只读" } };
  const get = (collection: unknown) => collection === conflictReceipts ? state.receipt : undefined;
  const all = () => [];
  const turn = { by, key: "decision-1", via: "ui", signal, get, all, may } as unknown as Eye & Speaker & { key: string };
  const guard = { generation: 0, privacy: () => local ? "private" : "shared", beforeWrite: async () => {} };
  let lifetime = new AbortController();
  const context = {
    get signal() { return lifetime.signal; },
    defer(stop: () => void) { lifetime.signal.addEventListener("abort", stop, { once: true }); },
    by, me: by.person, device: "tablet", workspace: { kind: "team", name: "Studio" }, get, now: () => 1,
    all, has: () => false,
    items(point: unknown, show: (items: unknown[]) => void) {
      show(point === transferGuard ? [{ module: "guard", code: guard }] : []);
      return () => show([]);
    },
  } as unknown as Context;
  const open = () => {
    const part = choices(context, ledger, files);
    part.gives["sync.conflict-notes"](notes);
    return part.operations;
  };
  let handlers = open();
  async function privateReview() {
    const source = records(context, files).ledger;
    const owner = await source.list({}, turn, false);
    assert.equal(owner.total, 1);
    conflict = owner.entries[0]!.conflict;
    assert.match(conflict, /^local-conflict:/);
    const agent = { ...turn, by: { ...by, agent: { id: "shared" } } };
    for (const other of [agent, { ...turn, by: { person: "alex" } }]) {
      assert.deepEqual(await source.list({}, other, false), { entries: [], total: 0 });
      await assert.rejects(source.find(conflict, other));
    }
    const dom = domHost();
    const end = new AbortController();
    const ui = { here: dom.ground, open: async () => assert.fail("an agent must not open a private draft") };
    const surface = { ...context, use: () => ui, defer: (stop: () => void) => end.signal.addEventListener("abort", stop) };
    try {
      const shown = await card(surface as unknown as Context).operations.showConflicts({ conflict }, agent);
      assert.equal(shown.shown, "offered");
    } finally {
      end.abort();
      dom.dispose();
    }
    ledger.find = source.find.bind(source);
    handlers = open();
    return review();
  }
  async function review() {
    const read = await handlers.readConflict({ conflict }, turn);
    assert.ok(read.review, read.reason?.en);
    const token = read.review;
    return async (take: "first" | "second") => {
      assert.ok(read.allowed.includes(take));
      return handlers.resolveFileConflict.run({ conflict, review: token, take }, turn);
    };
  }
  return { state, journal, undo, review, privateReview, restart() {
    lifetime.abort();
    lifetime = new AbortController();
    handlers = open();
  } };
}

test("sync.conflict-safe-choice: an edit outside the quote also expires a displayed review", async () => {
  const { state, journal, review } = comparison();
  const choose = await review();
  state.text += "New travel plans\n";
  const newer = state.text;
  await assert.rejects(choose("second"), { code: "stale" });
  assert.equal(state.text, newer);
  assert.equal(state.writes + journal.length, 0);
});

test("sync.conflict-safe-choice: an old review cannot clear newly arrived opposing decisions", async () => {
  const { state, journal, review } = comparison();
  const choose = await review();
  state.round = "b";
  await assert.rejects(choose("second"), { code: "stale" });
  assert.equal(state.writes + journal.length, 0);
});

test("sync.conflict-safe-choice: one managed undo step changes only the reviewed passage, even with CRLF", async () => {
  const { state, journal, review, undo } = comparison("Plan.md");
  state.text = original.replaceAll("\n", "\r\n");
  const before = state.text;
  const choose = await review();
  await choose("second");
  assert.equal(state.text, before.replace("Tuesday", "Wednesday"));
  assert.equal(journal.length, 1);
  assert.deepEqual(undo, [before]);
});

test("sync.conflict-safe-choice: composition commits between review and the managed edit turn", async () => {
  const { state, journal, review, undo } = comparison("Plan.md");
  const choose = await review();
  state.late = "刚打完的字";
  await assert.rejects(choose("second"), { code: "stale" });
  assert.equal(state.text, original + state.late);
  assert.equal(undo.length + journal.length, 0);
});

test("sync.conflict-records: only the owner sees a private draft and no decision goes to the team ledger", async () => {
  const { state, journal, privateReview } = comparison("Private.md", true);
  const choose = await privateReview();
  await choose("second");
  assert.equal(state.text, original.replace(first, second));
  assert.equal(state.receipt?.stage, "saved");
  assert.equal(journal.length, 0);
});

test("sync.conflict-safe-choice: losing edit rights stops even a byte-identical decision", async () => {
  const { state, journal, review } = comparison();
  const choose = await review();
  state.mayEdit = false;
  await assert.rejects(choose("first"), { code: "denied" });
  assert.equal(state.writes + journal.length, 0);
  assert.equal(state.receipt, undefined);
});

test("sync.conflict-safe-choice: a restart after replacement finishes the record, not a second file write", async () => {
  const { state, journal, review, restart } = comparison();
  const choose = await review();
  state.failSaved = true;
  await assert.rejects(choose("second"));
  assert.equal(state.receipt?.stage, "prepared");
  assert.equal(state.text, original.replace(first, second));
  assert.equal(journal.length, 0);
  state.failSaved = false;
  restart();
  await choose("second");
  assert.equal(state.writes, 1);
  assert.equal(journal.length, 1);
  assert.equal(state.receipt?.stage, "saved");
});

test("sync.conflict-safe-choice: identical offline picks agree despite unrelated local paragraphs", async () => {
  const decisions = [];
  for (const tail of ["Train\n", "Bus\n"]) {
    const { state, journal, review } = comparison();
    state.text += tail;
    const choose = await review();
    await choose("first");
    assert.equal(state.text, original + tail);
    assert.equal(journal.length, 1);
    const saved = journal[0]!;
    assert.ok("choice" in saved);
    decisions.push(saved.choice);
  }
  assert.deepEqual(decisions[0], decisions[1]);
});
