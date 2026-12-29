import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const { Writing, Writings } = await import("../../../src/ui/rich-field/drafts.ts");
import { standInMergeThree, systemClock } from "./test-standins.ts";
const { Writer } = await import("../../../src/ui/rich-field/writer.ts");
import type { DraftStore } from "../../../src/ui/rich-field/ports.ts";
import type { Base, Draft, DraftKey, Sent, WritingOptions } from "../../../src/ui/rich-field/types.ts";
import type { Shared } from "../../../src/ui/rich-field/writer.ts";
import type { App, Component } from "obsidian";

function makeMemoryStore(options: { readonly getDelayMs?: number; readonly putDelayMs?: number } = {}) {
  const map = new Map<string, Draft>();
  const ops: string[] = [];
  const wait = (ms?: number) => (ms ? new Promise<void>(r => setTimeout(r, ms)) : Promise.resolve());
  const store: DraftStore = {
    async get(key: DraftKey) {
      ops.push(`get:${JSON.stringify(key)}`);
      await wait(options.getDelayMs);
      return map.get(JSON.stringify(key)) ?? null;
    },
    async put(draft: Draft) {
      ops.push(`put:${draft.text}`);
      await wait(options.putDelayMs);
      map.set(JSON.stringify(draft.key), draft);
    },
    async delete(key: DraftKey) {
      ops.push(`del:${JSON.stringify(key)}`);
      map.delete(JSON.stringify(key));
    },
    async list() {
      return [...map.values()];
    },
  };
  return { store, map, ops };
}

class FakeTextBox extends Writer {
  protected readonly action = "save";
  editing = false;
  base: Base;
  draftText: string;
  #openedAt = 0;
  readonly drawn: string[] = [];
  readonly sentLog: Array<{ readonly text: string; readonly base: Base | undefined }> = [];

  constructor(options: WritingOptions & { readonly base: Base }, shared: Shared) {
    super({ app: { vault: { getFileByPath: () => null } } as unknown as App, owner: {} as Component }, options, shared);
    this.base = options.base;
    this.draftText = options.base.text;
  }

  openEdit(): void {
    if (this.editing) return;
    this.#openedAt = this.writing.settled;
    this.editing = true;
    this.draftText = this.writing.mine ? this.writing.text : this.base.text;
  }

  type(next: string): void {
    this.draftText = next;
    this.writing.text = next;
    this.writing.failed = this.writing.restored = undefined;
    this.writing.touch();
    this.writing.tell();
  }

  get same(): boolean {
    return this.draftText === (this.writing.base ?? this.base).text;
  }

  escapeLine(): void {
    if (this.writing.away) return;
    void this.back();
  }

  async back(): Promise<void> {
    if (this.writing.away) return;
    await this.writing.forget(this.base);
    this.editing = false;
    this.drawn.push(this.base.text);
  }

  protected sent(base: Base | undefined): void {
    if (base) this.base = base;
    this.sentLog.push({ text: this.base.text, base });
    this.editing = false;
    this.drawn.push(this.base.text);
  }

  protected refresh(): void {
    const { writing } = this;
    if (writing.base && (writing.base.revision !== this.base.revision || writing.base.text !== this.base.text)) {
      this.base = writing.base;
      if (!this.editing && !this.gone) this.drawn.push(this.base.text);
    }
    if (this.editing && writing.settled !== this.#openedAt && !writing.mine && !writing.away) {
      this.#openedAt = writing.settled;
      this.editing = false;
      this.drawn.push(this.base.text);
    }
  }

  closeDialog(): void {
    const { writing } = this;
    if (this.editing) {
      if (
        writing.mine
        && !writing.restored
        && !writing.theirs
        && !writing.failed
        && !writing.away
        && !this.same
      ) {
        void this.send();
      }
      this.editing = false;
    }
    this.goodbye();
  }
}

test("an item asks only after its explicit save succeeds; ordinary saves never reuse that press", { tags: ["mention.ask", "editor.edit-in-place"] }, async () => {
  const { store } = makeMemoryStore(), calls: string[] = [];
  const box = new FakeTextBox({
    label: "Description", draft: ["task", "pier", "description"], base: { text: "Harbour", revision: "1" },
    send: async text => {
      calls.push("saved " + text);
      return text === "stale" ? { failed: "changed" } : { done: true, base: { text, revision: "2" } };
    },
  }, { triggers: [], writings: new Writings(store, systemClock), notify: () => {} });
  await box.ready;
  const ask = async (text: string) => { calls.push("asked " + text); };
  box.openEdit();
  box.type("stale");
  await box.send("save-and-ask", ask);
  box.type("question");
  await box.send("save-and-ask", ask);
  box.openEdit();
  box.type("blur");
  await box.send();
  box.closeDialog();
  assert.deepEqual(calls, ["saved stale", "saved question", "asked question", "saved blur"]);
});

test("standInMergeThree handles identity edits, disjoint edits, and returns null on conflicting edits", () => {
  assert.equal(standInMergeThree("base", "base", "base added"), "base added");
  assert.equal(standInMergeThree("base", "same", "same"), "same");
  assert.equal(standInMergeThree("base", "mine", "base"), "mine");
  assert.equal(standInMergeThree("a b c", "A b c", "a b C"), "A b C");
  assert.equal(standInMergeThree("a b c", "a X c", "a Y c"), null);
});

test("Writing serializes saves so a slow put never resurrects a forgotten draft and settled increments monotonically", async () => {
  const { store, map } = makeMemoryStore({ putDelayMs: 25 });
  const key: DraftKey = ["task", "ser-1", "title"];
  const writing = new Writing(store, key, systemClock);
  assert.equal(writing.settled, 0);

  writing.text = "should be deleted";
  writing.touch();
  await new Promise(resolve => setTimeout(resolve, 5));
  await writing.forget({ text: "Base", revision: "1" });
  await new Promise(resolve => setTimeout(resolve, 60));

  assert.equal(writing.settled, 1);
  assert.equal(map.get(JSON.stringify(key)), undefined);
  assert.equal(writing.kept, "nothing");
});

test("B2.7: closing a dialog with unresolved conflict or failed save never auto-sends behind the user's back", { tags: ["editor.edit-in-place", "editor.join-changes"] }, async () => {
  const { store, map } = makeMemoryStore();
  const writings = new Writings(store, systemClock);
  const shared: Shared = { triggers: [], writings, notify: () => {} };
  const calls: string[] = [];
  const key: DraftKey = ["task", "b27", "description"];

  const boxConflict = new FakeTextBox(
    {
      label: "Description",
      draft: key,
      base: { text: "Line 1", revision: "1" },
      send: async text => {
        calls.push(text);
        return { done: true };
      },
    },
    shared,
  );
  await boxConflict.ready;
  boxConflict.openEdit();
  boxConflict.type("Line 1 mine");
  const merged = boxConflict.changed({ text: "Line 1 theirs", revision: "2" });
  assert.equal(merged, false);
  boxConflict.closeDialog();
  await new Promise(resolve => setTimeout(resolve, 30));

  assert.deepEqual(calls, []);
  assert.equal(map.get(JSON.stringify(key))?.text, "Line 1 mine");

  const keyFail: DraftKey = ["task", "b27-fail", "title"];
  let failCalls = 0;
  const boxFailed = new FakeTextBox(
    {
      label: "Title",
      draft: keyFail,
      base: { text: "Original", revision: "1" },
      send: async (): Promise<Sent> => {
        failCalls++;
        return { failed: "Network down" };
      },
    },
    shared,
  );
  await boxFailed.ready;
  boxFailed.openEdit();
  boxFailed.type("Edited title");
  await boxFailed.send();
  assert.equal(failCalls, 1);

  boxFailed.closeDialog();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(failCalls, 1);
  assert.equal(map.get(JSON.stringify(keyFail))?.text, "Edited title");
});

test("B2.8: Escape on a line title while save is in flight does not wipe the draft or close the box", { tags: ["editor.submit-keys"] }, async () => {
  const { store, map } = makeMemoryStore();
  const writings = new Writings(store, systemClock);
  const shared: Shared = { triggers: [], writings, notify: () => {} };
  const key: DraftKey = ["task", "b28", "title"];
  let finishSend!: (res: Sent) => void;

  const box = new FakeTextBox(
    {
      label: "Title",
      shape: "line",
      draft: key,
      base: { text: "Title A", revision: "1" },
      send: () =>
        new Promise<Sent>(resolve => {
          finishSend = resolve;
        }),
    },
    shared,
  );
  await box.ready;
  box.openEdit();
  box.type("Title A B");

  const sending = box.send();
  await new Promise(resolve => setTimeout(resolve, 5));
  box.escapeLine();

  assert.equal(box.editing, true);
  assert.equal(map.get(JSON.stringify(key))?.text, "Title A B");

  finishSend({ failed: "Network down" });
  await sending;

  assert.equal(box.editing, true);
  assert.equal(map.get(JSON.stringify(key))?.text, "Title A B");
});

test("B2.3: two text boxes sharing one draft key close and sync base when either saves, while untouched open box stays open", async () => {
  const { store } = makeMemoryStore();
  const writings = new Writings(store, systemClock);
  const shared: Shared = { triggers: [], writings, notify: () => {} };
  const key: DraftKey = ["task", "b23", "title"];
  const base: Base = { text: "Original Title", revision: "1" };

  const boxA = new FakeTextBox(
    {
      label: "Title A",
      draft: key,
      base,
      send: async text => ({ done: true, base: { text, revision: "2" } }),
    },
    shared,
  );
  const boxB = new FakeTextBox(
    {
      label: "Title B",
      draft: key,
      base,
      send: async text => ({ done: true, base: { text, revision: "2" } }),
    },
    shared,
  );
  await Promise.all([boxA.ready, boxB.ready]);

  boxA.openEdit();
  assert.equal(boxA.editing, true);
  boxB.openEdit();
  boxB.type("Original Title Edited");
  await boxB.send();

  assert.equal(boxB.editing, false);
  assert.equal(boxB.base.text, "Original Title Edited");
  assert.equal(boxA.editing, false);
  assert.equal(boxA.base.text, "Original Title Edited");
  assert.equal(boxA.base.revision, "2");
  assert.equal(boxA.drawn.at(-1), "Original Title Edited");

  boxA.openEdit();
  assert.equal(boxA.editing, true);
});

test("blocker 1: finishing a save forgets only the sent text and keeps newer text as a draft on the new base", async () => {
  const { store, map } = makeMemoryStore();
  const writings = new Writings(store, systemClock);
  const shared: Shared = { triggers: [], writings, notify: () => {} };
  const key: DraftKey = ["task", "b1-keep", "desc"];
  let finishSend!: (res: Sent) => void;

  const box = new FakeTextBox(
    {
      label: "Description",
      draft: key,
      base: { text: "Old text.", revision: "1" },
      send: () =>
        new Promise<Sent>(resolve => {
          finishSend = resolve;
        }),
    },
    shared,
  );
  await box.ready;
  box.openEdit();
  box.type("Old text. Mine.");

  const saving = box.send();
  await new Promise(resolve => setTimeout(resolve, 5));

  box.type("Old text. Mine. Second thought.");
  finishSend({ done: true, base: { text: "Old text. Mine.", revision: "2" } });
  await saving;

  assert.equal(box.editing, true);
  assert.equal(box.base.text, "Old text. Mine.");
  assert.equal(box.base.revision, "2");
  assert.equal(map.get(JSON.stringify(key))?.text, "Old text. Mine. Second thought.");
  assert.equal(map.get(JSON.stringify(key))?.base?.revision, "2");
});
