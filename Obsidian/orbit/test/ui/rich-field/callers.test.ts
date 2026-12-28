import assert from "node:assert/strict";
import { test } from "node:test";
import type { App, Component } from "obsidian";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const richField = await import("../../../src/ui/rich-field/index.ts");
const {
  allowFieldCommand,
  createComposer,
  createField,
  createFields,
  createShow,
  createText,
  declarations,
  picked,
  textCommands,
  Triggers,
  Writings,
} = richField;

import type {
  Base,
  Composer,
  ComposerOptions,
  Draft,
  DraftKey,
  DraftStore,
  Field,
  FieldFrame,
  FieldHost,
  Fields,
  Picked,
  Sending,
  SendingQuestion,
  Sent,
  SettleResult,
  Shared,
  ShowOptions,
  Text,
  TextOptions,
  Tick,
  Ticked,
} from "../../../src/ui/rich-field/index.ts";

interface CommentEntry {
  readonly id: string;
  readonly body: string;
}

interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly revision: string;
  readonly note: string;
}

function mountCommentBox(
  fields: Fields,
  host: FieldHost,
  parent: HTMLElement,
  person: string,
  thread: { readonly id: string; readonly note: string },
  frame: FieldFrame,
  reply: (text: string, key: string, picks: readonly Picked[], question: SendingQuestion) => Promise<string>,
): Composer {
  const options: ComposerOptions = {
    label: "Reply",
    hint: "Write a reply...",
    note: thread.note,
    draft: ["comment", person, "reply", thread.id],
    frame,
    sendLabel: "Reply",
    withoutAsking: true,
    onCancel: () => {},
    more: [{ id: "resolve", label: "Reply and resolve", icon: "check" }],
    send: async (text: string, sending: Sending): Promise<Sent> => {
      const made = await reply(text, sending.key, sending.picks, sending.question);
      return { done: true, made };
    },
  };
  return fields.composer(host, parent, options);
}

function mountTaskTitle(
  fields: Fields,
  host: FieldHost,
  parent: HTMLElement,
  task: TaskRecord,
  frame: FieldFrame,
  saveTitle: (title: string, key: string, base: Base | undefined) => Promise<Base>,
): Text {
  const options: TextOptions = {
    shape: "line",
    label: "Title",
    draft: ["task", task.id, "title"],
    base: { text: task.title, revision: task.revision },
    frame,
    send: async (title: string, sending: Sending): Promise<Sent> => ({
      done: true,
      base: await saveTitle(title, sending.key, sending.base),
    }),
  };
  return fields.text(host, parent, options);
}

function mountTaskDescription(
  fields: Fields,
  host: FieldHost,
  parent: HTMLElement,
  task: TaskRecord,
  frame: FieldFrame,
  saveDescription: (description: string, key: string, base: Base | undefined) => Promise<Base>,
  toggleBox: (tick: Tick) => Promise<Ticked>,
): Text {
  const options: TextOptions = {
    shape: "long",
    label: "Description",
    note: task.note,
    draft: ["task", task.id, "description"],
    base: { text: task.description, revision: task.revision },
    frame,
    send: async (description: string, sending: Sending): Promise<Sent> => ({
      done: true,
      base: await saveDescription(description, sending.key, sending.base),
    }),
    onTick: toggleBox,
  };
  return fields.text(host, parent, options);
}

function mountCommentList(
  fields: Fields,
  host: FieldHost,
  parent: HTMLElement,
  note: string,
  comments: readonly CommentEntry[],
  onTick?: (commentId: string, tick: Tick) => Promise<Ticked>,
): readonly Component[] {
  return comments.map(comment => {
    const options: ShowOptions = {
      text: comment.body,
      shape: "short",
      note,
      ...(onTick ? { onTick: tick => onTick(comment.id, tick) } : {}),
    };
    return fields.show(host, parent, options);
  });
}

function mountPlainNoteField(
  fields: Fields,
  host: FieldHost,
  parent: HTMLElement,
  onSubmit: () => void,
): Field {
  return fields.field(host, parent, {
    label: "Quick note",
    shape: "short",
    enter: "send",
    onSubmit,
  });
}

test("index.ts exports the one caller door and hides internal implementation modules", () => {
  const exported = Object.keys(richField).sort();
  assert.deepEqual(exported, [
    "Triggers",
    "Writings",
    "allowFieldCommand",
    "createComposer",
    "createField",
    "createFields",
    "createShow",
    "createText",
    "declarations",
    "picked",
    "textCommands",
  ]);
  for (const hidden of [
    "OrbitField",
    "OrbitComposer",
    "OrbitText",
    "Shown",
    "Writer",
    "Writing",
    "look",
    "lookAgain",
    "standIn",
    "byOrbit",
    "nativeCore",
    "plainCore",
    "draw",
    "escapeHtmlOutsideCode",
    "standInMergeThree",
    "bring",
    "remapPicks",
    "FIELD_WORDS",
    "resolveFrame",
  ]) {
    assert.equal(hidden in richField, false, `${hidden} should not be exported from index.ts`);
  }
  assert.ok(declarations.length >= 10);
  assert.equal(typeof createField, "function");
  assert.equal(typeof createShow, "function");
  assert.equal(typeof createText, "function");
  assert.equal(typeof createComposer, "function");
  assert.equal(typeof createFields, "function");
  assert.equal(typeof allowFieldCommand, "function");
  assert.equal(typeof textCommands, "function");
  assert.equal(typeof Triggers, "function");
  assert.equal(typeof Writings, "function");
  assert.ok(picked);
});

test("createFields builds a coherent Fields door for comment box, title, description, and comment list callers", () => {
  const map = new Map<string, Draft>();
  const store: DraftStore = {
    async get(key: DraftKey) {
      return map.get(JSON.stringify(key)) ?? null;
    },
    async put(draft: Draft) {
      map.set(JSON.stringify(draft.key), draft);
    },
    async delete(key: DraftKey) {
      map.delete(JSON.stringify(key));
    },
    async list() {
      return [...map.values()];
    },
  };
  const shared: Shared = {
    triggers: [],
    writings: new Writings(store, { now: () => Date.now(), after: (ms, run) => { const h = setTimeout(run, ms); return () => clearTimeout(h); } }),
  };
  const fields = createFields(shared);
  assert.equal(typeof fields.field, "function");
  assert.equal(typeof fields.composer, "function");
  assert.equal(typeof fields.text, "function");
  assert.equal(typeof fields.show, "function");
  assert.equal(typeof mountCommentBox, "function");
  assert.equal(typeof mountTaskTitle, "function");
  assert.equal(typeof mountTaskDescription, "function");
  assert.equal(typeof mountCommentList, "function");
  assert.equal(typeof mountPlainNoteField, "function");

  const closeDialog = async (box: Composer | Text): Promise<SettleResult> => box.settle();
  const checkStrictSend = (opts: ComposerOptions) => opts;
  const checkStrictTick = (opts: TextOptions) => opts;
  checkStrictSend({
    label: "Reply",
    draft: ["comment", "strict"],
    // @ts-expect-error
    send: async () => {},
  });
  checkStrictTick({
    label: "Desc",
    draft: ["task", "strict", "desc"],
    base: { text: "- [ ] a", revision: "1" },
    send: async () => ({ done: true }),
    // @ts-expect-error
    onTick: async () => {},
  });

  assert.equal(typeof closeDialog, "function");
  const fakeApp = {} as App;
  const fakeOwner = { addChild: <T>(c: T) => c } as unknown as Component;
  assert.ok(fakeApp);
  assert.ok(fakeOwner);
});
