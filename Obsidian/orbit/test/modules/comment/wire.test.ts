import assert from "node:assert/strict";
import { test } from "node:test";
import { noteNameOf } from "../../../src/modules/comment/read/scope.ts";
import {
  commentModule,
  commentPassages,
  commentOf,
  comments,
  commentWindowDialog,
  createComment,
  deleteComment,
  deleteThread,
  draftOf,
  openNew,
  openThread,
  reopenThread,
  replyTo,
  resolveThread,
  restoreComment,
  restoreThread,
  threads,
  type SelectionKey,
  type ThreadKey,
} from "../../../src/contracts/comment.ts";
import {
  documentModule,
  ensureFile,
  fileRegister,
  registeredFiles,
  type FileKey,
  type FileRegister,
} from "../../../src/contracts/document.ts";
import {
  drafts,
  editorModule,
  fields,
  setDraft,
  type FieldsService,
} from "../../../src/contracts/editor.ts";
import {
  agentEntry,
  operation,
  shape,
  text,
  contract,
  implement,
  offer,
  Orbit,
  Refusal,
  switchModule,
  undo,
  updateSettings,
  type AgentEntry,
  type Json,
  type Key,
  type Module,
  type Setup,
} from "../../../src/kernel/index.ts";
import { inboxModule, listWaiting } from "../../../src/contracts/inbox.ts";
import { itemSources, type ItemSource } from "../../../src/contracts/search.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { transport, type Transport } from "../../../src/contracts/sync.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { give, resolveConflict } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { taskModules } from "../task/fixture.ts";
import { readThread } from "../../../src/modules/comment/rules.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { state } from "../../../src/ui/component.ts";
import { domHost } from "../../ui/dom-host.ts";
import { screens, type OpenNote, type Picked, type Screens } from "../../../src/ui/host.ts";
import { read, watched } from "./anchor-stand.ts";
import { createHarness, NOTE_BODY, WiredDevice } from "./wired.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const NOTE_A = "Notes/Harbour.md";
const NOTE_B = "Notes/Tide.md";

test("a discussion and a note use the same title for a mixed-case Markdown suffix", { tags: ["comment.agent-read"] }, () => {
  assert.equal(noteNameOf("Notes/Review.MD"), "Review");
  assert.equal(noteNameOf("Docs\\Part.One.mD"), "Part.One");
  assert.equal(noteNameOf("Media/sample.md.png"), "sample.md.png");
});

test("selected words become a selection that is fixed as the command runs, several cursors several passages, and the same words again find what was begun", async () => {
  const h = await createHarness({ seed: 31, initialNote: { path: NOTE_A, selected: true }, withAnchors: true, onOpen: () => { h.picked.now = []; } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  try {
    await h.open();
    const { me } = h.device.orbit, spans = [{ from: 2, to: 9 }, { from: 11, to: 19 }];
    const publicPicks = (rows: readonly { id: string }[]) => rows.map(row => row.id).filter(id => /^comment\.(?:set-selection|forget-selection|selections)$/.test(id));
    assert.deepEqual(publicPicks(h.device.orbit.offered({ person: me.me, agent: { id: "alphaino" } }, "agent")), []);
    assert.deepEqual(publicPicks(h.device.orbit.operations()), []);
    assert.deepEqual(publicPicks(commentModule.collections), []);
    const press = async (now: Picked["spans"]) => {
      h.picked.now = now;
      const { shown } = (await h.world.finish(me.call(openNew, {}))).out;
      assert.equal(shown, "here");
      return h.openedDialogs.at(-1)!.input as { readonly on: Key<"file">; readonly selection?: SelectionKey; readonly selected?: boolean };
    };
    const first = await press(spans);
    assert.deepEqual(h.picks().get(first.selection!)!.reads.map(({ span }) => span), spans.map(({ from }) => ({ from, to: from + `words ${from}`.length })));
    assert.notEqual((await press(spans)).selection, first.selection, "nothing was written there, so nothing is taken up");
    await h.world.finish(me.call(setDraft, { draft: JSON.stringify(draftOf(me.me, { new: first.selection! })), module: "comment", parts: [...draftOf(me.me, { new: first.selection! })], preview: "Half", text: "Half", sending: "k1" }));
    assert.equal((await press(spans)).selection, first.selection);
    assert.notEqual((await press(spans.slice(0, 1))).selection, first.selection, "other words are another comment");
    assert.deepEqual(await press([]), { on: first.on, selected: true }, "words whose place is not certain are not kept");
    const { thread } = (await h.world.finish(me.call(createComment, { on: { selection: first.selection! }, text: "Half of it" }, { key: "k1" }))).out;
    assert.equal(me.get(threads, thread)!.anchors.length, 2);
    const kept = (await press(spans.slice(1))).selection!;
    await h.world.finish(me.call(switchModule, { module: "anchor", on: false, for: "device" }, { press: h.device.orbit.press() }));
    assert.deepEqual(await press(spans), { on: first.on, selected: true }, "without anchor the words are not kept, and nothing is widened silently");
    await assert.rejects(h.world.finish(me.call(createComment, { on: { selection: kept }, text: "Now" })), (error: unknown) => error instanceof Refusal && error.reason === "off");
    assert.equal(h.picks().get(kept)!.reads.length, 1, "what was chosen waits for anchor");
    await h.world.finish(me.call(createComment, { on: { item: first.on }, text: "On the whole note" }));
    await h.world.finish(me.call(switchModule, { module: "anchor", on: true, for: "device" }, { press: h.device.orbit.press() }));
    assert.equal(me.get(threads, (await h.world.finish(me.call(createComment, { on: { selection: kept }, text: "Now" }))).out.thread)!.anchors.length, 1);
    assert.equal(await h.services.files.service.read(NOTE_A), NOTE_BODY);
  } finally {
    await h.dispose();
  }
});

test("a live draft keeps its passage through other selections and a missing passage can be chosen again only for one's own draft", async () => {
  const h = await createHarness({ seed: 32, withAnchors: true });
  try {
    await h.open();
    const { me } = h.device.orbit;
    h.services.files.put(NOTE_A, NOTE_BODY);
    h.services.files.flush();
    const { out: { file } } = await h.world.finish(me.call(ensureFile, { path: NOTE_A }));
    const input = { file, reads: [{ ...read("fee"), place: `${file}/p/abc` }] };
    const picks = h.picks(), first = picks.set(input);
    const missing = "selection:lost123456";
    for (const selection of [first, missing] as const) {
      const parts = [...draftOf(me.me, { new: selection })];
      await h.world.finish(me.call(setDraft, { draft: JSON.stringify(parts), module: "comment", parts, preview: "Half", text: "Half" }));
    }
    for (let i = 0; i < 200; i++) picks.set(input);
    await h.world.run();
    picks.release(first);
    assert.equal(h.picks().get(first)?.reads[0]?.words, "fee");
    assert.ok(picks.rows.peek().length <= 200);
    assert.throws(() => picks.set({ ...input, selection: "selection:not-mine" }), { code: "no-passage" });
    assert.equal(picks.set({ ...input, selection: missing }), missing);
  } finally { await h.dispose(); }
});

test("a marks reader stops immediately and follows anchor across a restart", { tags: ["comment.marks"] }, async () => {
  const h = await createHarness({ seed: 33, withAnchors: true });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  try {
    await h.open();
    const orbit = h.device.orbit, { me } = orbit, stay = orbit.stay(me, new AbortController().signal);
    const { file } = (await h.world.finish(me.call(ensureFile, { path: NOTE_A }))).out;
    await h.world.finish(me.call(createComment, { on: { passages: [{ at: file, since: "v1", span: { from: 2, to: 5 } }] }, text: "First" }));
    const api = await h.world.finish(new Promise<import("../../../src/contracts/comment.ts").CommentPassages>(resolve => {
      stay.items(commentPassages, items => { if (items[0]?.code) resolve(items[0].code); });
    }));
    let late = 0;
    api.watch(file, () => { late++; })();
    await h.world.run();
    assert.equal(late, 0);
    const stop = api.watch(file, () => {});
    await h.world.run();
    assert.equal(watched.get(file)?.size, 1);
    for (const on of [false, true]) {
      await h.world.finish(me.call(switchModule, { module: "anchor", on, for: "device" }, { press: orbit.press() }));
      await h.world.run();
      assert.equal(watched.get(file)?.size, Number(on));
    }
    stop();
    assert.equal(watched.get(file)?.size, 0);
  } finally { await h.dispose(); }
});

test("commentModule is registered in src/modules/index.ts", () => {
  const entry = registeredModules.find(item => item.of.id === commentModule.id);
  assert.ok(entry, "commentModule must be registered in src/modules/index.ts");
});

test("open-new reads screens.note before opening dialog, ensures durable key via document-register, and forwards selected flag", async () => {
  let noteChangedInsideOpen = false;
  const h = await createHarness({
    seed: 22,
    initialNote: { path: NOTE_A, selected: false },
    onOpen: () => {
      h.activeNote.value = { path: NOTE_B, selected: true };
      noteChangedInsideOpen = true;
    },
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.put(NOTE_B, "# Tide\n");
  h.services.files.flush();

  try {
    await h.open();
    const reg = await h.getRegister();
    assert.equal(reg.keyOf(NOTE_A, h.device.orbit.me), undefined);

    const first = await h.world.finish(h.device.orbit.me.call(openNew, {}));
    assert.deepEqual(first.out, { shown: "here" });
    assert.equal(noteChangedInsideOpen, true);

    const keyA = reg.keyOf(NOTE_A, h.device.orbit.me);
    assert.ok(keyA, "document.ensure-key must register NOTE_A");
    assert.match(keyA, /^file:[a-z0-9]{10}$/);
    assert.equal(h.openedDialogs.length, 1);
    assert.equal(h.openedDialogs[0]!.id, commentWindowDialog.id);
    assert.deepEqual(h.openedDialogs[0]!.input, { on: keyA, selected: false });

    const countAfterFirst = [...h.device.orbit.me.all(registeredFiles)].length;
    h.activeNote.value = { path: NOTE_A, selected: true };
    await h.world.finish(h.device.orbit.me.call(openNew, {}));
    assert.equal([...h.device.orbit.me.all(registeredFiles)].length, countAfterFirst);
    assert.deepEqual(h.openedDialogs[1]!.input, { on: keyA, selected: true });
    assert.equal([...h.device.orbit.me.all(threads)].length, 0);
    assert.equal([...h.device.orbit.me.all(comments)].length, 0);

    h.activeNote.value = null;
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(openNew, {})),
      (err: unknown) => err instanceof Refusal && err.reason === "no-note",
    );

    const explicit = await h.world.finish(h.device.orbit.me.call(openNew, { on: keyA }));
    assert.deepEqual(explicit.out, { shown: "here" });
    assert.deepEqual(h.openedDialogs[2]!.input, { on: keyA });
  } finally {
    await h.dispose();
  }
});

for (const kind of ["solo", "team"] as const) test(`in ${kind} opening an unregistered private note puts the file, discussion, answers and undo only in the private log`, { tags: ["comment.write", "comment.reply", "comment.resolve"] }, async t => {
  const path = "Notes/私有/Island.md", workspace = { kind, name: "" };
  const h = await createHarness({ workspace, withGuard: true, initialNote: { path, selected: false } });
  h.services.files.put(path, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(() => h.dispose());
  const { me } = h.device.orbit, register = await h.getRegister();
  await h.world.finish(me.call(openNew, {}));
  const item = register.keyOf(path, me);
  assert.ok(item);
  if (kind === "team") assert.ok(h.device.notices.some(text => text.includes("this device")));
  assert.equal(me.get(registeredFiles, item)?.$.private, true);
  h.activeNote.value = { path, selected: true };
  h.picked.now = [{ from: 0, to: 4 }];
  await h.world.finish(me.call(openNew, {}));
  assert.equal((h.openedDialogs.at(-1)?.input as { selected?: boolean }).selected, true);
  assert.equal(h.picks().rows.peek().length, 0);
  const { out: { thread, comment } } = await h.world.finish(me.call(createComment, { on: { item }, text: "Private words" }));
  const reply = await h.world.finish(me.call(replyTo, { thread, after: comment, text: "Private answer" }));
  assert.equal(me.get(comments, reply.out.comment)?.$.private, true);
  await h.world.finish(me.call(undo, { act: reply.act! }));
  assert.equal(me.get(comments, reply.out.comment), undefined);
  await h.world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  assert.equal(me.get(threads, thread)?.resolved, true);
  await h.world.finish(me.call(reopenThread, { thread }));
  const parts = [...draftOf(me.me, { reply: thread })], draft = JSON.stringify(parts);
  await h.world.finish(me.call(setDraft, { draft, module: "comment", parts, preview: "Unsent", text: "Unsent private reply" }));
  await h.reopenIn(workspace);
  const reopened = h.device.orbit.me;
  assert.equal((await h.world.finish(reopened.text(drafts, draft, "text")))?.text, "Unsent private reply");
  assert.equal(reopened.get(threads, thread)?.$.private, true);
  assert.equal(reopened.get(threads, thread)?.resolved, null);
  assert.equal(reopened.get(comments, comment)?.said.text, "Private words");
  const disk = h.device.disk, common = disk.names("log/").map(name => disk.peek(name)).join("");
  if (kind === "team") {
    assert.equal(disk.names("private/log/").length, 0);
    assert.ok(h.device.local.names("private/log/").length > 0);
  }
  for (const token of [path, item, thread, comment, reply.out.comment, "Private words", "Private answer", "Unsent private reply"]) assert.ok(!common.includes(token));
});

for (const kind of ["solo", "team"] as const) test(`the first command on a private page in ${kind} works before the next frame`, { tags: ["comment.write"] }, async t => {
  const path = "Private/Chart.md";
  const h = await createHarness({ withGuard: true, workspace: { kind, name: "" }, initialNote: { path, selected: false } });
  h.services.files.put(path, NOTE_BODY);
  h.services.files.flush();
  await h.boot();
  t.after(() => h.dispose());
  await h.world.finish(h.device.orbit.part(guardModule.id).start());
  await h.world.finish(h.device.orbit.me.call(openNew, {}));
  assert.equal(h.openedDialogs.length, 1);
  const item = (h.openedDialogs[0]!.input as { on: FileKey }).on;
  assert.equal(h.device.orbit.me.get(registeredFiles, item)?.$.private, true);
});

test("a shared agent cannot open or register a private page through the owner’s window", { tags: ["comment.agent-read", "comment.write"] }, async t => {
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  const path = "Private/Window.md", stop = new AbortController(), dom = domHost();
  const noFields = (() => ({ field: () => { throw new Error("no field in this test"); }, composer: () => { throw new Error("no composer in this test"); }, text: () => { throw new Error("no text in this test"); }, show: () => ({ unload() {}, async update() {} }) })) as unknown as FieldsService;
  const h = await createHarness({ withGuard: true, extra: [client], initialNote: { path, selected: false }, drawnIn: { host: dom.host, fields: noFields } });
  h.services.files.put(path, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(async () => { stop.abort(); await h.dispose(); dom.dispose(); });
  const { orbit } = h.device, register = await h.getRegister();
  await h.world.finish(orbit.part("agent").start());
  const agentRun = entry.open({ from: orbit.me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }) });
  await assert.rejects(h.world.finish(agentRun.call(openNew, {})), { code: "private" });
  assert.equal(register.keyOf(path, orbit.me), undefined);
  assert.equal(h.openedDialogs.length, 0);
  await h.world.finish(orbit.me.call(openNew, {}));
  const item = register.keyOf(path, orbit.me);
  assert.ok(item);
  await assert.rejects(h.world.finish(agentRun.call(openNew, {})), { code: "private" });
  await assert.rejects(h.world.finish(agentRun.call(openNew, { on: item })), { code: "private" });
  await assert.rejects(h.world.finish(agentRun.call(createComment, { on: { item }, text: "Not here" })), { code: "private" });
  assert.equal(h.openedDialogs.length, 1);
  assert.equal([...orbit.me.all(comments)].length, 0);
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  h.activeNote.value = { path: NOTE_A, selected: false };
  await assert.rejects(h.world.finish(agentRun.call(openNew, {})), { code: "needs-key" });
  assert.equal(register.keyOf(NOTE_A, orbit.me), undefined);
  await h.world.finish(orbit.me.call(openNew, {}));
  assert.ok(register.keyOf(NOTE_A, orbit.me));
  assert.deepEqual((await h.world.finish(agentRun.call(openNew, {}))).out, { shown: "offered" });
  assert.equal(h.openedDialogs.length, 2);
});

test("after moving a note into Private only deletion, restoration and their undo may touch the earlier shared discussion", { tags: ["comment.delete", "comment.follow-note"] }, async t => {
  const h = await createHarness(), path = "Private/Sealed plans.md";
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(() => h.dispose());
  const { me } = h.device.orbit, register = await h.getRegister(), { disk } = h.device;
  const file = (await h.world.finish(me.call(ensureFile, { path: NOTE_A }))).out.file;
  const body = "A shared remark before the move";
  const { out: { thread, comment } } = await h.world.finish(me.call(createComment, { on: { item: file }, text: body }));
  h.services.files.rename(NOTE_A, path, { is: "other" });
  h.services.files.flush();
  await h.world.run();
  const mine = (await h.world.finish(me.call(ensureFile, { path }))).out.file;
  assert.notEqual(mine, file);
  assert.equal(register.keysOf(mine, me)[0], mine);
  assert.ok(register.keysOf(mine, me).includes(file));
  const secret = (await h.world.finish(me.call(createComment, { on: { item: mine }, text: "A private word" }))).out;
  const log = (prefix: string) => disk.names(prefix).map(name => disk.peek(name)).join("\n");
  const common = new Set(log("log/").split("\n")), personal = log("private/log/");
  const threadRevision = () => me.get(threads, thread)!.$.revision;
  const hide = () => h.world.finish(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, threadRevision()] }));
  await assert.rejects(h.world.finish(me.call(replyTo, { thread, text: "A private word" })), { code: "private" });
  await assert.rejects(h.world.finish(me.call(resolveThread, { thread }, { expect: threadRevision() })), { code: "private" });
  await assert.rejects(h.world.finish(me.call(createComment, { on: { item: file }, text: "Do not use an old key" })), { code: "private" });
  const hidden = await hide();
  await h.world.finish(me.call(undo, { act: hidden.act! }));
  assert.equal(me.get(comments, comment)?.said.text, body);
  await hide();
  await h.world.finish(me.call(restoreComment, { comment }, { expect: h.device.orbit.store.lookUp.deleted(comments, comment)!.$.revision }));
  const hideAll = () => h.world.finish(me.call(deleteThread, { thread }, { expect: threadRevision() }));
  const removed = await hideAll();
  await h.world.finish(me.call(undo, { act: removed.act! }));
  await hideAll();
  await h.world.finish(me.call(restoreThread, { thread }, { expect: threadRevision() }));
  assert.equal(readThread(h.device.orbit.store.lookUp, thread).visible[0]?.said.text, body);
  assert.equal(me.get(comments, secret.comment)?.said.text, "A private word");
  assert.equal(log("private/log/"), personal);
  const changes = log("log/").split("\n").filter(line => !common.has(line)).join("\n");
  assert.ok(changes.includes(comment) && changes.includes(thread) && changes.includes(hidden.act!) && changes.includes(removed.act!));
  for (const token of [path, "Sealed plans", body, "A private word", NOTE_BODY, mine, secret.comment, secret.thread]) assert.ok(!changes.includes(token));
});

test("an older shared key linked through Private no longer offers an inbox reply after a move to another shared path", { tags: ["comment.follow-note", "inbox.comment-relevance"] }, async t => {
  const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const h = await createHarness({ withGuard: true, extra: [inbox] });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(() => h.dispose());
  const { orbit } = h.device, { me } = orbit, register = await h.getRegister();
  const key = async (path: string) => (await h.world.finish(me.call(ensureFile, { path }))).out.file;
  const move = async (from: string, to: string) => {
    h.services.files.rename(from, to, { is: "other" });
    h.services.files.flush();
    await h.world.run();
  };
  const waiting = async () => (await h.world.finish(me.call(listWaiting, { of: "waiting" }))).out.entries.map(entry => entry.item);
  const first = await key(NOTE_A), path = "Private/Dock.md";
  const { thread } = (await h.world.finish(me.call(createComment, { on: { item: first }, text: "Before" }))).out;
  const writer = orbit.as({ person: "me", agent: { id: "writer" } }, "agent");
  await h.world.finish(writer.call(replyTo, { thread, text: "Needs an answer" }));
  assert.deepEqual(await waiting(), [thread]);
  await move(NOTE_A, path);
  const mine = await key(path);
  await move(path, NOTE_B);
  assert.equal(register.keyOf(NOTE_B, me), undefined);
  assert.equal(register.privacy(NOTE_B, me), "shared");
  assert.equal(register.about(mine, me).is, "here");
  const current = await key(NOTE_B);
  assert.notEqual(first, current);
  assert.equal(me.get(registeredFiles, first)?.gone, true);
  assert.deepEqual(await waiting(), []);
  await assert.rejects(h.world.finish(me.call(replyTo, { thread, text: "Not under the old key" })), { code: "private" });
});

test("opening all discussions from a former key uses today's write key, not the old discussion's key", { tags: ["comment.follow-note", "comment.write"] }, async t => {
  const h = await createHarness(), path = "Private/Back.md";
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(() => h.dispose());
  const { me } = h.device.orbit;
  const old = (await h.world.finish(me.call(ensureFile, { path: NOTE_A }))).out.file;
  const { thread } = (await h.world.finish(me.call(createComment, { on: { item: old }, text: "Before" }))).out;
  h.services.files.rename(NOTE_A, path, { is: "other" });
  h.services.files.flush();
  await h.world.run();
  const current = (await h.world.finish(me.call(ensureFile, { path }))).out.file;
  assert.notEqual(old, current);
  const original = me.get(threads, thread)!.on;
  await h.world.finish(me.call(openNew, { on: original }));
  assert.equal((h.openedDialogs.at(-1)?.input as { on: string }).on, current);
  assert.equal(me.get(threads, thread)?.on, old);
});

test("solo registered note supports rapid double-send, reply, resolve, reopen, restart, @ text isolation, and leaves note untouched", async () => {
  const h = await createHarness({ seed: 23, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const ensured = await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }));
    const keyA = ensured.out.file;
    const text = "The **fee** is 40 crowns — ask @harbour-master";
    const sendKey = "wire-send-1";
    const commentId = commentOf(sendKey);

    const [a, b] = await h.world.finish(Promise.all([
      h.device.orbit.me.call(createComment, { on: { item: keyA }, text, comment: commentId }, { key: sendKey }),
      h.device.orbit.me.call(createComment, { on: { item: keyA }, text, comment: commentId }, { key: sendKey }),
    ]));
    assert.deepEqual(a.out, b.out);
    const threadId = a.out.thread as ThreadKey;

    const replyKey = "wire-reply-1";
    const replied = await h.world.finish(
      h.device.orbit.me.call(replyTo, { thread: threadId, text: "Confirmed for **every** boat", comment: commentOf(replyKey) }, { key: replyKey }),
    );
    const threadRev = h.device.orbit.me.get(threads, threadId)!.$.revision;
    await h.world.finish(h.device.orbit.me.call(resolveThread, { thread: threadId }, { expect: threadRev }));
    assert.equal(h.device.orbit.me.get(threads, threadId)!.resolved, true);

    await h.world.finish(h.device.orbit.me.call(reopenThread, { thread: threadId }));
    assert.equal(h.device.orbit.me.get(threads, threadId)!.resolved, null);

    await h.world.finish(h.device.orbit.me.call(openThread, { thread: threadId }));
    assert.deepEqual(h.openedDialogs.at(-1)?.input, { thread: threadId });
    await h.world.finish(h.device.orbit.me.call(openThread, { thread: threadId, comment: replied.out.comment }));
    assert.deepEqual(h.openedDialogs.at(-1)?.input, { thread: threadId, comment: replied.out.comment });
    await h.world.finish(h.device.orbit.me.call(openThread, { thread: threadId, comment: replied.out.comment, fromLink: true }));
    assert.deepEqual(h.openedDialogs.at(-1)?.input, { thread: threadId, comment: replied.out.comment });

    await h.device.close();
    await h.open();

    const persistedThreads = [...h.device.orbit.me.all(threads)];
    const persistedComments = [...h.device.orbit.me.all(comments)];
    assert.equal(persistedThreads.length, 1);
    assert.equal(persistedComments.length, 2);
    assert.equal(persistedThreads[0]!.on, keyA);
    assert.equal(persistedThreads[0]!.resolved, null);
    assert.equal(persistedComments[0]!.said.text, text);
    assert.deepEqual(persistedComments[0]!.said.names, []);
    assert.equal(await h.services.files.service.read(NOTE_A), NOTE_BODY);

    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(createComment, { on: { selection: "selection:abc123" }, text: "Selected passage" })),
      (err: unknown) => err instanceof Refusal && err.reason === "off",
    );
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(createComment, { on: { passages: [{ at: "p:1", since: "rev:1" }] }, text: "Passage range" })),
      (err: unknown) => err instanceof Refusal && err.reason === "off",
    );
    assert.equal([...h.device.orbit.me.all(threads)].length, 1);
  } finally {
    await h.dispose();
  }
});

test("team workspace, unknown key, deleted file, and nonlocal file refuse private on initial send and retry without writing", async () => {
  const teamHarness = await createHarness({
    seed: 24,
    workspace: { kind: "team", name: "Harbour Team" },
  });
  teamHarness.services.files.put(NOTE_A, NOTE_BODY);
  teamHarness.services.files.flush();

  try {
    await teamHarness.open();
    await assert.rejects(() => teamHarness.world.finish(teamHarness.device.orbit.me.call(ensureFile, { path: NOTE_A })), { reason: "private" });
    assert.equal((await teamHarness.getRegister()).keyOf(NOTE_A, teamHarness.device.orbit.me), undefined);
    const keyA = "file:unreg00001" as FileKey;
    const sendKey = "team-refuse-1";

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(
        () => teamHarness.world.finish(
          teamHarness.device.orbit.me.call(createComment, { on: { item: keyA }, text: "Must stay refused", comment: commentOf(sendKey) }, { key: sendKey }),
        ),
        (err: unknown) => err instanceof Refusal && err.reason === "private",
      );
    }
    assert.equal([...teamHarness.device.orbit.me.all(threads)].length, 0);
    assert.equal([...teamHarness.device.orbit.me.all(comments)].length, 0);
  } finally {
    await teamHarness.dispose();
  }

  const soloHarness = await createHarness({ seed: 25 });
  soloHarness.services.files.put(NOTE_A, NOTE_BODY);
  soloHarness.services.files.put(NOTE_B, "# Tide\n");
  soloHarness.services.files.flush();

  try {
    await soloHarness.open();
    const unknownKey = "file:unreg00001" as FileKey;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(
        () => soloHarness.world.finish(
          soloHarness.device.orbit.me.call(createComment, { on: { item: unknownKey }, text: "Never write unknown", comment: commentOf("unk-1") }, { key: "unk-1" }),
        ),
        (err: unknown) => err instanceof Refusal && err.reason === "private",
      );
    }

    const ensuredA = await soloHarness.world.finish(soloHarness.device.orbit.me.call(ensureFile, { path: NOTE_A }));
    const keyA = ensuredA.out.file;
    soloHarness.services.files.remove(NOTE_A, { is: "other" });
    soloHarness.services.files.flush();
    await soloHarness.world.run();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(
        () => soloHarness.world.finish(
          soloHarness.device.orbit.me.call(createComment, { on: { item: keyA }, text: "Never write deleted", comment: commentOf("del-1") }, { key: "del-1" }),
        ),
        (err: unknown) => err instanceof Refusal && err.reason === "private",
      );
    }

    const ensuredB = await soloHarness.world.finish(soloHarness.device.orbit.me.call(ensureFile, { path: NOTE_B }));
    const keyB = ensuredB.out.file;
    soloHarness.services.files.remove(NOTE_B, { is: "carrier" });
    soloHarness.services.files.flush();
    await soloHarness.world.run();

    await assert.rejects(
      () => soloHarness.world.finish(
        soloHarness.device.orbit.me.call(createComment, { on: { item: keyB }, text: "Never write nonlocal", comment: commentOf("nl-1") }, { key: "nl-1" }),
      ),
      (err: unknown) => err instanceof Refusal && err.reason === "private",
    );

    assert.equal([...soloHarness.device.orbit.me.all(threads)].length, 0);
    assert.equal([...soloHarness.device.orbit.me.all(comments)].length, 0);
  } finally {
    await soloHarness.dispose();
  }
});

const isPrivate = (error: unknown) => {
  assert.ok(error instanceof Refusal);
  assert.equal(error.reason, "private");
  assert.match(error.says.en, /private folder.*Git.*draft.*device/i);
  assert.match(error.says.zh, /私密文件夹.*Git.*草稿.*本机/);
  return true;
};
const operationsIn = (log: Record<string, string | undefined>) => Object.values(log)
  .flatMap(body => (body ?? "").split("\n"))
  .filter(line => line.startsWith("{"))
  .flatMap(line => (JSON.parse(line) as { op?: string }).op ?? []);
const team = { kind: "team", name: "Harbour Team" } as const;

test("a team can start a discussion only after the register classifies the path and stops writing as soon as that decision lapses", { tags: ["comment.write", "comment.reply"] }, async t => {
  const h = await createHarness({ workspace: team, withGuard: true, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(() => h.dispose());
  const { me } = h.device.orbit, register = await h.getRegister();
  h.device.orbit.setRole("maintainer");
  await unconfirmedList(h.world, h.device.orbit);
  const choose = (folder: string | null) => h.world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }));
  await assert.rejects(h.world.finish(me.call(openNew, {})), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.reason === "private");
    for (const line of [error.says.en, error.says.zh]) assert.ok(line.includes(NOTE_A), line);
    assert.match(error.says.en, /private folder/i);
    assert.match(error.says.en, /Git/);
    assert.match(error.says.en, /draft.*device/i);
    assert.match(error.says.zh, /私密文件夹.*Git.*草稿.*本机/);
    return true;
  });
  const agent = h.device.orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(h.world.finish(agent.call(openNew, {})), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.reason === "private");
    assert.ok(!JSON.stringify(error.says).includes(NOTE_A));
    return true;
  });
  assert.equal(register.keyOf(NOTE_A, me), undefined);
  await choose("");
  assert.equal(register.privacy(NOTE_A, me), "shared");
  await h.world.finish(me.call(openNew, {}));
  const item = register.keyOf(NOTE_A, me);
  assert.ok(item);
  const { out } = await h.world.finish(me.call(createComment, { on: { item }, text: "On the team page" }));
  assert.equal(me.get(comments, out.comment)?.$.private, false);
  await choose(null);
  const before = await h.commonLog();
  await assert.rejects(h.world.finish(me.call(replyTo, { thread: out.thread, text: "No longer confirmed" })), { reason: "private" });
  assert.deepEqual(await h.commonLog(), before);
});

test("undo removes a task reply and a newly created thread when deletion is available", {
  tags: ["comment.in-item"],
}, async () => {
  const h = await createHarness({ withTasks: true });
  const { world, device } = h;
  try {
    await h.open();
    const { me } = device.orbit;
    const item = (await world.finish(me.call(createTask, { title: "Choose a route" }))).out.tasks[0]!;
    const first = await world.finish(me.call(createComment, { on: { item }, text: "Which path?" }));
    const { thread } = first.out;
    const answer = await world.finish(me.call(replyTo, { thread, text: "The canal" }));
    await world.finish(me.call(undo, { act: answer.act! }, { press: device.orbit.press() }));
    assert.equal(me.fate(comments, answer.out.comment), "deleted");
    assert.equal(me.get(threads, thread)?.last, first.out.comment);
    const fresh = await world.finish(me.call(createComment, { on: { item }, text: "When?" }));
    await world.finish(me.call(undo, { act: fresh.act! }, { press: device.orbit.press() }));
    assert.equal(me.fate(threads, fresh.out.thread), "deleted");
    assert.equal(me.fate(comments, fresh.out.comment), "deleted");
  } finally {
    await h.dispose();
  }
});

test("a person and an agent discuss shared tasks alone and in a team, but not after deletion", { tags: ["comment.in-item"] }, async () => {
  const h = await createHarness({ withTasks: true });
  const { world, device } = h;
  try {
    await h.open();
    const { me } = device.orbit;
    const item = (await world.finish(me.call(createTask, { title: "Choose a route" }))).out.tasks[0]!;
    const send = { on: { item }, text: "Which path?" };
    const first = await world.finish(me.call(createComment, send));
    const second = await world.finish(me.call(createComment, { ...send, text: "When?" }));
    assert.notEqual(first.out.thread, second.out.thread);
    const { thread } = first.out;
    const reply = { thread, text: "The canal" };
    const agent = device.orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
    const answer = await world.finish(agent.call(replyTo, reply));
    assert.equal(me.get(comments, answer.out.comment)?.thread, thread);

    await h.reopenIn(team);
    const together = device.orbit.me;
    const parts = [...draftOf(together.me, { on: item })], draft = JSON.stringify(parts);
    await world.finish(together.call(setDraft, { draft, module: "comment", parts, preview: send.text, text: send.text, sending: "pending" }));
    const shared = await world.finish(together.call(createComment, send));
    assert.equal(device.orbit.part("task").state, "running");
    assert.equal(together.get(threads, shared.out.thread)?.$.private, false);
    const helper = device.orbit.as({ person: together.me, agent: { id: "alphaino" } }, "agent");
    const written = await world.finish(helper.call(replyTo, { ...reply, thread: shared.out.thread, after: shared.out.comment }));
    assert.equal(together.get(comments, written.out.comment)?.after, shared.out.comment);
    assert.equal(together.get(comments, written.out.comment)?.$.made.by?.agent?.id, "alphaino");
    await h.reopenIn(team);
    assert.equal((await world.finish(device.orbit.me.text(drafts, draft, "text"))).text, send.text);
    await h.reopenIn({ kind: "solo", name: "" });
    const back = device.orbit.me;
    await world.finish(device.orbit.part("task").start());
    await world.finish(back.call(deleteTask, { tasks: [item] }, { expect: back.get(tasks, item)!.$.revision }));
    await assert.rejects(world.finish(back.call(createComment, send)), { code: "deleted" });
    await assert.rejects(world.finish(back.call(replyTo, reply)), { code: "deleted" });
    assert.equal(back.get(comments, first.out.comment)?.said.text, send.text);
  } finally {
    await h.dispose();
  }
});

test("on a task imported from dev.23 the discussion is read-only, not a private note", { tags: ["comment.in-item"] }, async () => {
  const h = await createHarness({ withTasks: true });
  try {
    await h.open();
    const { orbit } = h.device, item = "task:old-unknown";
    await h.world.finish(orbit.part("task").start());
    const set = { title: "Old words", status: "todo", priority: "none", rank: "m", archived: false, editing: "asker" };
    const sum = await orbit.store.hash(["old.md", null, null, null, set]);
    await h.world.finish(orbit.store.commit({
      by: { person: "me" }, via: "window", op: "task.import",
      do: [{ in: tasks.id, id: item, made: true, seen: [], set, old: { from: "dev23", place: "old.md", sum } }],
    }));
    await assert.rejects(h.world.finish(orbit.me.call(createComment, { on: { item }, text: "New" })), { code: "closed", message: /earlier versions/ });
    assert.equal([...orbit.me.all(threads)].length, 0);
  } finally {
    await h.dispose();
  }
});

test("a workspace that is not confirmed as one person's refuses a note without a key before any write, on opening, sending and trying again", async () => {
  const h = await createHarness({ seed: 28, workspace: team, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const me = h.device.orbit.me;
    const before = await h.commonLog();
    const send = { on: { item: "file:unreg00001" }, text: "Must stay here", comment: commentOf("no-key") } as const;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(() => h.world.finish(me.call(openNew, {})), isPrivate);
      await assert.rejects(() => h.world.finish(me.call(createComment, send, { key: "no-key" })), isPrivate);
    }
    assert.deepEqual(h.openedDialogs, []);
    assert.equal((await h.getRegister()).keyOf(NOTE_A, h.device.orbit.me), undefined);
    assert.deepEqual(await h.commonLog(), before);
  } finally {
    await h.dispose();
  }
});

test("a pre-team thread still opens by key, but an unclassified note cannot open a new discussion", async () => {
  const h = await createHarness({ seed: 29, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
    const { thread } = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "From before" }))).out;
    await h.reopenIn(team);
    const me = h.device.orbit.me;
    const before = await h.commonLog();

    await assert.rejects(() => h.world.finish(me.call(openNew, {})), isPrivate);
    await h.world.finish(me.call(openThread, { thread }));
    assert.deepEqual(h.openedDialogs.map(({ input }) => input), [{ thread }]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(() => h.world.finish(me.call(createComment, { on: { item: file }, text: "Later", comment: commentOf("late") }, { key: "late" })), isPrivate);
      await assert.rejects(() => h.world.finish(me.call(replyTo, { thread, text: "Later", comment: commentOf("late-reply") }, { key: "late-reply" })), isPrivate);
      await assert.rejects(() => h.world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision })), isPrivate);
      await assert.rejects(() => h.world.finish(me.call(reopenThread, { thread })), isPrivate);
    }
    assert.deepEqual(await h.commonLog(), before);
  } finally {
    await h.dispose();
  }
});

test("a workspace of one person writes the key on opening and one comment on sending", async () => {
  const h = await createHarness({ seed: 30, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const me = h.device.orbit.me;
    const before = operationsIn(await h.commonLog());
    await h.world.finish(me.call(openNew, {}));
    assert.deepEqual(operationsIn(await h.commonLog()), [...before, ensureFile.id]);
    const on = (await h.getRegister()).keyOf(NOTE_A, h.device.orbit.me)!;
    const send = { on: { item: on }, text: "Fee is 40", comment: commentOf("solo") } as const;
    await h.world.finish(Promise.all([me.call(createComment, send, { key: "solo" }), me.call(createComment, send, { key: "solo" })]));
    assert.deepEqual(operationsIn(await h.commonLog()), [...before, ensureFile.id, createComment.id]);
  } finally {
    await h.dispose();
  }
});

test("a deleted note permits key-only deletion, restoration and undo, never new words or resolutions", async () => {
  const h = await createHarness({ seed: 27 });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const ensured = await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }));
    const keyA = ensured.out.file;
    const made = await h.world.finish(
      h.device.orbit.me.call(createComment, { on: { item: keyA }, text: "Before delete", comment: commentOf("pre-del-1") }, { key: "pre-del-1" }),
    );
    const threadId = made.out.thread as ThreadKey;
    const rev = h.device.orbit.me.get(threads, threadId)!.$.revision;

    h.services.files.remove(NOTE_A, { is: "other" });
    h.services.files.flush();
    await h.world.run();

    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(replyTo, { thread: threadId, text: "Reply after delete", comment: commentOf("post-del-r") }, { key: "post-del-r" })),
      (err: unknown) => err instanceof Refusal && err.reason === "private",
    );
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(resolveThread, { thread: threadId }, { expect: rev })),
      (err: unknown) => err instanceof Refusal && err.reason === "private",
    );
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(reopenThread, { thread: threadId })),
      (err: unknown) => err instanceof Refusal && err.reason === "private",
    );
    assert.equal([...h.device.orbit.me.all(comments)].length, 1);
    assert.equal(h.device.orbit.me.get(threads, threadId)!.resolved, null);
    const { me } = h.device.orbit, { comment } = made.out;
    const hide = () => h.world.finish(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, threadId)!.$.revision] }));
    const before = new Set(Object.values(await h.commonLog()).join("\n").split("\n"));
    const hidden = await hide();
    await h.world.finish(me.call(undo, { act: hidden.act! }));
    await hide();
    await h.world.finish(me.call(restoreComment, { comment }, { expect: h.device.orbit.store.lookUp.deleted(comments, comment)!.$.revision }));
    await h.world.finish(me.call(deleteThread, { thread: threadId }, { expect: me.get(threads, threadId)!.$.revision }));
    await h.world.finish(me.call(restoreThread, { thread: threadId }, { expect: me.get(threads, threadId)!.$.revision }));
    const changed = Object.values(await h.commonLog()).join("\n").split("\n").filter(line => !before.has(line)).join("\n");
    assert.ok(changed.includes(comment) && changed.includes(threadId));
    assert.ok(!changed.includes(NOTE_A) && !changed.includes("Before delete"));
    assert.equal(readThread(h.device.orbit.store.lookUp, threadId).visible[0]?.said.text, "Before delete");
  } finally {
    await h.dispose();
  }
});

test("renamed solo file keeps its durable key on retry and headless operations run without ui.host while open-new fails closed", async () => {
  const h = await createHarness({ seed: 26, withUi: false });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const ensured = await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }));
    const keyA = ensured.out.file;

    h.services.files.rename(NOTE_A, "Notes/Harbour-Renamed.md", { is: "other" });
    h.services.files.flush();
    await h.world.run();

    const reg = await h.getRegister();
    const stateAfterRename = reg.about(keyA, h.device.orbit.me);
    assert.equal(stateAfterRename.is, "here");
    assert.equal(stateAfterRename.path, "Notes/Harbour-Renamed.md");

    const made = await h.world.finish(
      h.device.orbit.me.call(createComment, { on: { item: keyA }, text: "Kept original file key", comment: commentOf("ren-1") }, { key: "ren-1" }),
    );
    assert.equal(h.device.orbit.me.get(threads, made.out.thread)!.on, keyA);

    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(openNew, {})),
      (err: unknown) => err instanceof Refusal && err.reason === "off",
    );

    await h.world.finish(h.device.orbit.me.call(switchModule, { module: commentModule.id, on: false, for: "device" }, { press: h.device.orbit.press() }));
    await h.world.finish(h.device.orbit.me.call(switchModule, { module: commentModule.id, on: true, for: "device" }, { press: h.device.orbit.press() }));
    await h.world.finish(h.device.orbit.part(commentModule.id).start());
    assert.equal([...h.device.orbit.me.all(threads)].length, 1);
  } finally {
    await h.dispose();
  }
});

test("wired comment delete and restore respect solo trash, restart, team privacy and deleted notes", async () => {
  const h = await createHarness({ seed: 31, initialNote: { path: NOTE_A, selected: false } });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();

  try {
    await h.open();
    const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
    const made = await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "First wired remark" }));
    const threadId = made.out.thread as ThreadKey;
    const reply = await h.world.finish(
      h.device.orbit.me.call(replyTo, { thread: threadId, after: made.out.comment, text: "Wired reply" }),
    );

    const rootRev = h.device.orbit.me.get(comments, made.out.comment)!.$.revision;
    const threadRev = h.device.orbit.me.get(threads, threadId)!.$.revision;
    await h.world.finish(
      h.device.orbit.me.call(deleteComment, { comment: made.out.comment }, { expect: [rootRev, threadRev] }),
    );
    assert.equal(h.device.orbit.me.get(comments, made.out.comment), undefined);
    assert.equal(h.device.orbit.me.fate(comments, made.out.comment), "deleted");
    assert.equal(h.device.orbit.me.get(comments, reply.out.comment)?.said.text, "Wired reply");

    const trashed = h.device.orbit.store.lookUp.deleted(comments, made.out.comment)!;
    assert.equal(trashed.said.text, "First wired remark");
    await h.world.finish(h.device.orbit.me.call(restoreComment, { comment: made.out.comment }, { expect: trashed.$.revision }));
    assert.equal(h.device.orbit.me.get(comments, made.out.comment)?.said.text, "First wired remark");

    const beforeDelThread = h.device.orbit.me.get(threads, threadId)!.$.revision;
    await h.world.finish(h.device.orbit.me.call(deleteThread, { thread: threadId }, { expect: beforeDelThread }));
    await h.device.close();
    await h.open();
    const hidden = readThread(h.device.orbit.store.lookUp, threadId);
    assert.equal(hidden.thread, undefined);
    const trashedThread = hidden.deletedThread!;
    assert.ok(trashedThread);
    await h.world.finish(h.device.orbit.me.call(restoreThread, { thread: threadId }, { expect: trashedThread.$.revision }));
    assert.equal(h.device.orbit.me.get(threads, threadId)?.on, file);

    await h.reopenIn(team);
    const beforeTeamLog = await h.commonLog();
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(
        deleteComment,
        { comment: made.out.comment },
        { expect: [h.device.orbit.me.get(comments, made.out.comment)!.$.revision, h.device.orbit.me.get(threads, threadId)!.$.revision] },
      )),
      isPrivate,
    );
    await assert.rejects(
      () => h.world.finish(h.device.orbit.me.call(
        deleteThread,
        { thread: threadId },
        { expect: h.device.orbit.me.get(threads, threadId)!.$.revision },
      )),
      isPrivate,
    );
    assert.deepEqual(await h.commonLog(), beforeTeamLog);
  } finally {
    await h.dispose();
  }
});

test("deleteComment, restoreComment, and restoreThread re-check the owner inside do() when the task is deleted between look() and do()", {
  tags: ["comment.delete", "comment.in-item"],
}, async () => {
  for (const which of ["deleteComment", "restoreComment", "restoreThread"] as const) {
    const world = new World(41);
    let device!: Device;
    let intercept: (() => Promise<void>) | null = null;
    const commentMod: Module = {
      of: commentModule,
      load: async () => ({
        default: async (context, caller) => {
          const handlers = await createCommentModule()(context, caller);
          const action = handlers.operations?.[which];
          if (!action || typeof action === "function" || !action.look) throw new Error("Expected a checked write");
          const look = action.look.bind(action);
          return { ...handlers, operations: { ...handlers.operations, [which]: {
            ...action,
            async look(...args: Parameters<typeof look>) {
              const plan = await look(...args);
              const hook = intercept;
              intercept = null;
              await hook?.();
              return plan;
            },
          } } };
        },
      }),
    };
    device = new Device(world, [...taskModules, commentMod], "me");
    try {
      await device.open();
      await world.finish(device.orbit.part("task").start());
      await world.finish(device.orbit.part(commentModule.id).start());
      const { me } = device.orbit;
      const item = (await world.finish(me.call(createTask, { title: "Race task" }))).out.tasks[0]!;
      const created = await world.finish(me.call(createComment, { on: { item }, text: "First" }));
      const { thread, comment } = created.out;

      if (which === "restoreComment") {
        await world.finish(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] }));
      } else if (which === "restoreThread") {
        await world.finish(me.call(deleteThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
      }

      intercept = async () => {
        const rev = me.get(tasks, item)!.$.revision;
        await me.call(deleteTask, { tasks: [item] }, { expect: rev });
      };

      const beforeLog = Object.fromEntries(device.disk.names().map(name => [name, device.disk.peek(name)]));
      const runOp = () => {
        if (which === "deleteComment") {
          return me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] });
        }
        if (which === "restoreComment") {
          const gone = device.orbit.store.lookUp.deleted(comments, comment)!;
          return me.call(restoreComment, { comment }, { expect: gone.$.revision });
        }
        const goneThread = readThread(device.orbit.store.lookUp, thread).deletedThread!;
        return me.call(restoreThread, { thread }, { expect: goneThread.$.revision });
      };

      await assert.rejects(
        () => world.finish(runOp()),
        (err: unknown) => err instanceof Refusal && err.code === "deleted",
        which + " must refuse in do() after task deletion between look() and do()",
      );
      await world.run();
      const afterLog = Object.fromEntries(device.disk.names().map(name => [name, device.disk.peek(name)]));
      const commentOps = Object.entries(afterLog)
        .filter(([name, body]) => body !== beforeLog[name])
        .flatMap(([, body]) => (body ?? "").split("\n").filter(l => l.startsWith("{")).map(l => (JSON.parse(l) as { op?: string }).op))
        .filter(op => op?.startsWith("comment."));
      assert.deepEqual(commentOps, [], which + " must write nothing to Orbit-Ob/log after task deleted");
    } finally {
      await device.close();
    }
  }
});

test("wire.ts passes identity.author, identity.byline, and identity.mine to the comment module for cross-device delete and restore", {
  tags: ["comment.delete", "comment.authorship"],
}, async () => {
  const world = new World(42);
  let trusted = true;
  let notifyIdentity: (() => void) | undefined;
  const fakeIdentityReads: IdentityReads = {
    here: () => ({ device: "dev-local", person: "me", key: null, name: "Mac", form: "computer" } as any),
    localAgents: () => [],
    owner: () => null,
    byline: wrote => ({
      you: trusted && wrote.device === "dev-ipad",
      name: trusted && wrote.device === "dev-ipad" ? "Me (iPad)" : "Somebody",
      person: trusted && wrote.device === "dev-ipad" ? "me" : null,
      agent: null,
      sure: trusted ? "known" : "open",
    }),
    who: (_id, written) => trusted && written.device === "dev-ipad" ? "me" : null,
    author: wrote => trusted && wrote.device === "dev-ipad" ? "me" : null,
    mine: () => ["me"],
    places: () => [],
    verify: async () => ({ ok: true } as any),
    isHere: () => false,
    answers: () => false,
    mayAsk: async () => ({ ok: false } as any),
    vouches: () => false,
  };
  const fakeIdContract = contract({
    id: "fake-identity",
    gives: [give(identityReads, { id: "fake-identity.reads", feature: "identity.me", data: {} })],
  });
  const fakeIdMod: Module = {
    of: fakeIdContract,
    load: async () => ({
      default: implement(fakeIdContract, context => {
        notifyIdentity = () => context.emit(identityChanged, null);
        return { gives: { "fake-identity.reads": fakeIdentityReads } };
      }),
    }),
  };
  const servicesKit = createTestServices({
    clock: { now: () => world.now, wait: () => Promise.resolve(), woke: () => {}, frame: () => Promise.resolve(), idle: () => Promise.resolve() },
    person: "me",
  });
  servicesKit.files.put(NOTE_A, NOTE_BODY);
  servicesKit.files.flush();

  const modules: Module[] = [
    ...servicesKit.modules,
    fakeIdMod,
    ...registeredModules.filter(m => ["access", documentModule.id, editorModule.id, commentModule.id].includes(m.of.id)),
  ];
  const device = new WiredDevice(world, modules, "me", () => servicesKit.setup({ workspace: { kind: "solo", name: "" } }));
  try {
    await device.open();
    await world.finish(servicesKit.attach(device.orbit));
    await world.finish(device.orbit.part(fakeIdContract.id).start());
    await world.finish(device.orbit.part(documentModule.id).start());
    await world.finish(device.orbit.part(editorModule.id).start());
    await world.finish(device.orbit.part(commentModule.id).start());
    await world.run();

    const { me } = device.orbit;
    const { file } = (await world.finish(me.call(ensureFile, { path: NOTE_A }))).out;
    const thread = "thread:otherdev0001" as ThreadKey;
    const comment = commentOf("otherdev0001");
    await world.finish(device.orbit.store.commit({
      by: { person: "me" },
      via: "window",
      op: createComment.id,
      device: "dev-ipad",
      do: [
        { in: threads.id, id: thread, made: true, seen: [], set: { on: file, anchors: [], last: comment } },
        { in: comments.id, id: comment, made: true, seen: [], set: { thread, after: null, said: { text: "From iPad", names: [] }, reactions: {} } },
      ],
    } as any));
    await world.run();

    await world.finish(me.call(
      resolveConflict,
      { of: comments.id, key: comment, field: "said", take: "shown" },
      { expect: me.get(comments, comment)!.$.revision, press: device.orbit.press() },
    ));
    await world.finish(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] }));
    assert.equal(me.get(comments, comment), undefined);

    const gone = device.orbit.store.lookUp.deleted(comments, comment)!;
    await world.finish(me.call(restoreComment, { comment }, { expect: gone.$.revision }));
    assert.equal(me.get(comments, comment)?.said.text, "From iPad");

    trusted = false;
    notifyIdentity?.();
    await world.run();
    await assert.rejects(
      () => world.finish(me.call(
        resolveConflict,
        { of: comments.id, key: comment, field: "said", take: "shown" },
        { expect: me.get(comments, comment)!.$.revision, press: device.orbit.press() },
      )),
      (err: unknown) => err instanceof Refusal && err.code === "not-yours",
    );
    await world.finish(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] }));
    assert.equal(me.get(comments, comment), undefined);
  } finally {
    await device.close();
    await servicesKit.dispose();
  }
});

const flush = (world: World) => world.run(world.now + 50);

test("early comment window opens once when guard wakes late after document", { tags: ["comment.write"] }, async t => {
  const gate = Promise.withResolvers<void>();
  const h = await createHarness({
    seed: 91,
    withGuard: true,
    initialNote: { path: NOTE_A, selected: false },
    waitGuard: () => gate.promise,
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.bootEarly();
  t.after(async () => { gate.resolve(); await h.dispose(); });

  const opening = h.device.orbit.me.call(openNew, {});
  await flush(h.world);
  assert.equal(h.device.orbit.part(documentModule.id).state, "starting");
  assert.equal(h.device.orbit.part(guardModule.id).state, "starting");
  assert.equal(h.openedDialogs.length, 0);

  gate.resolve();
  const result = await h.world.finish(opening);
  assert.equal(h.device.orbit.part(documentModule.id).state, "running");
  assert.equal(h.device.orbit.part(guardModule.id).state, "running");
  assert.deepEqual(result.out, { shown: "here" });
  assert.equal(h.openedDialogs.length, 1);
  const reg = await h.getRegister();
  assert.deepEqual(h.openedDialogs[0]!.input, { on: reg.keyOf(NOTE_A, h.device.orbit.me), selected: false });
});

test("a cold comment keeps the note and selected words from before the guard woke", { tags: ["comment.write", "comment.exact-selection"] }, async t => {
  const gate = Promise.withResolvers<void>();
  const h = await createHarness({
    seed: 97,
    withGuard: true,
    withAnchors: true,
    initialNote: { path: NOTE_A, selected: true },
    waitGuard: () => gate.promise,
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.put(NOTE_B, "# Tide\n");
  h.services.files.flush();
  await h.bootEarly();
  t.after(async () => { gate.resolve(); await h.dispose(); });

  const { me } = h.device.orbit, from = NOTE_BODY.indexOf("Original");
  h.picked.now = [{ from, to: from + "Original".length }];
  const opening = me.call(openNew, {});
  await flush(h.world);
  assert.equal(h.device.orbit.part(guardModule.id).state, "starting");
  assert.equal(h.openedDialogs.length, 0);
  h.activeNote.value = { path: NOTE_B, selected: false };
  h.picked.now = [];
  gate.resolve();
  await h.world.finish(opening);

  const reg = await h.getRegister();
  assert.equal(h.openedDialogs.length, 1);
  assert.equal(reg.keyOf(NOTE_B, me), undefined, "the new note never acquires a key");
  const { on, selection } = h.openedDialogs[0]!.input as { on: FileKey; selection?: SelectionKey };
  assert.equal(on, reg.keyOf(NOTE_A, me));
  assert.ok(selection);
  const kept = h.picks().get(selection)!;
  assert.equal(kept.file, on);
  assert.deepEqual(kept.reads.map(read => read.span?.from), [from]);
});

test("early comment window opens once when fileRegister wakes late across concurrent module starts", { tags: ["comment.write"] }, async t => {
  const docGate = Promise.withResolvers<void>();
  const buddy = contract({ id: "late-buddy", name: { en: "Late buddy", zh: "延迟模块" } });
  const buddyModule: Module = { of: buddy, load: async () => ({ default: implement(buddy, () => ({})) }) };
  const h = await createHarness({
    seed: 92,
    extra: [buddyModule],
    initialNote: { path: NOTE_A, selected: false },
    waitDocument: () => docGate.promise,
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.bootEarly();
  t.after(async () => { docGate.resolve(); await h.dispose(); });

  const opening = h.device.orbit.me.call(openNew, {});
  await flush(h.world);
  assert.equal(h.device.orbit.part(documentModule.id).state, "starting");
  const buddyStart = h.device.orbit.part(buddy.id).start();
  await flush(h.world);
  await buddyStart;
  await flush(h.world);

  docGate.resolve();
  const result = await h.world.finish(opening);
  assert.deepEqual(result.out, { shown: "here" });
  assert.equal(h.openedDialogs.length, 1);
  const reg = await h.getRegister();
  assert.deepEqual(h.openedDialogs[0]!.input, { on: reg.keyOf(NOTE_A, h.device.orbit.me), selected: false });
});

test("several early comment window requests while waking open only the last one", { tags: ["comment.write", "comment.jump"] }, async t => {
  let guardGate: PromiseWithResolvers<void> | null = null;
  const h = await createHarness({
    seed: 93,
    withGuard: true,
    initialNote: { path: NOTE_A, selected: false },
    waitGuard: () => guardGate?.promise ?? Promise.resolve(),
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(async () => { guardGate?.resolve(); await h.dispose(); });

  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
  const firstThread = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "First" }))).out.thread;
  const secondThread = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Second" }))).out.thread;

  await h.device.close();
  guardGate = Promise.withResolvers<void>();
  await h.bootEarly();
  h.openedDialogs.length = 0;

  const r1 = h.device.orbit.me.call(openNew, {});
  const r2 = h.device.orbit.me.call(openThread, { thread: firstThread });
  const r3 = h.device.orbit.me.call(openThread, { thread: secondThread });
  await flush(h.world);
  assert.equal(h.openedDialogs.length, 0);

  guardGate.resolve();
  await h.world.finish(Promise.all([r1, r2, r3]));
  assert.deepEqual(h.openedDialogs.map(({ input }) => input), [{ thread: secondThread }]);

  await h.device.close();
  guardGate = Promise.withResolvers<void>();
  await h.bootEarly();
  h.openedDialogs.length = 0;

  const a1 = h.device.orbit.me.call(openThread, { thread: firstThread });
  const a2 = h.device.orbit.me.call(openNew, {});
  await flush(h.world);
  assert.equal(h.openedDialogs.length, 0);

  guardGate.resolve();
  await h.world.finish(Promise.all([a1, a2]));
  assert.deepEqual(h.openedDialogs.map(({ input }) => input), [{ on: file, selected: false }]);
});

test("several early comment window requests while comment itself wakes open only the last one", { tags: ["comment.write", "comment.jump"] }, async t => {
  let commentGate: PromiseWithResolvers<void> | null = null;
  const h = await createHarness({
    seed: 95,
    withGuard: true,
    initialNote: { path: NOTE_A, selected: false },
    waitComment: () => commentGate?.promise ?? Promise.resolve(),
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(async () => { commentGate?.resolve(); await h.dispose(); });

  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
  const firstThread = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "First" }))).out.thread;
  const secondThread = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Second" }))).out.thread;

  await h.device.close();
  commentGate = Promise.withResolvers<void>();
  await h.bootEarly();
  h.openedDialogs.length = 0;

  const r1 = h.device.orbit.me.call(openThread, { thread: firstThread });
  const r2 = h.device.orbit.me.call(openThread, { thread: secondThread });
  await flush(h.world);
  assert.equal(h.device.orbit.part(commentModule.id).state, "starting");
  assert.equal(h.openedDialogs.length, 0);

  commentGate.resolve();
  await h.world.finish(Promise.all([r1, r2]));
  assert.deepEqual(h.openedDialogs.map(({ input }) => input), [{ thread: secondThread }]);
});

test("closing Orbit drops an early comment window request without opening a dialog", { tags: ["comment.write", "comment.jump"] }, async t => {
  let guardGate: PromiseWithResolvers<void> | null = null;
  const h = await createHarness({
    seed: 94,
    withGuard: true,
    initialNote: { path: NOTE_A, selected: false },
    waitGuard: () => guardGate?.promise ?? Promise.resolve(),
  });
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  t.after(async () => { guardGate?.resolve(); await h.dispose(); });

  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
  const thread = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Pending" }))).out.thread;

  await h.device.close();
  guardGate = Promise.withResolvers<void>();
  await h.bootEarly();
  h.openedDialogs.length = 0;

  const r1 = h.device.orbit.me.call(openNew, {});
  const r2 = h.device.orbit.me.call(openThread, { thread });
  await flush(h.world);
  assert.equal(h.openedDialogs.length, 0);

  await h.device.close();
  guardGate.resolve();
  await Promise.allSettled([r1, r2]);
  assert.equal(h.openedDialogs.length, 0);
});

test("late guard still fails closed on unconfirmed team protection, shared agents, headless, and missing notes without hanging", { tags: ["comment.write", "comment.agent-read"] }, async t => {
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  const teamGate = Promise.withResolvers<void>();
  let delayed = false;
  const h = await createHarness({
    seed: 96,
    withGuard: true,
    workspace: { kind: "team", name: "Crew" },
    extra: [client],
    initialNote: { path: NOTE_A, selected: false },
    waitGuard: () => delayed ? teamGate.promise : Promise.resolve(),
  });
  await h.boot();
  await unconfirmedList(h.world, h.device.orbit);
  await h.device.close();
  delayed = true;
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.put("Private/Chart.md", NOTE_BODY);
  h.services.files.flush();
  await h.bootEarly();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); teamGate.resolve(); await h.dispose(); });

  const unclassified = h.device.orbit.me.call(openNew, {});
  await flush(h.world);
  teamGate.resolve();
  await assert.rejects(h.world.finish(unclassified), { reason: "private" });
  assert.equal(h.openedDialogs.length, 0);

  h.activeNote.value = { path: "Private/Chart.md", selected: false };
  await h.world.finish(h.device.orbit.part("agent").start());
  const agentRun = entry.open({ from: h.device.orbit.me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }) });
  await assert.rejects(h.world.finish(agentRun.call(openNew, {})), { reason: "private" });
  await h.world.finish(h.device.orbit.me.call(openNew, {}));
  assert.equal(h.openedDialogs.length, 1);

  h.activeNote.value = null;
  await assert.rejects(h.world.finish(h.device.orbit.me.call(openNew, {})), { reason: "no-note" });

  const headlessGate = Promise.withResolvers<void>();
  const headless = await createHarness({
    seed: 97,
    withGuard: true,
    withUi: false,
    initialNote: { path: NOTE_A, selected: false },
    waitGuard: () => headlessGate.promise,
  });
  headless.services.files.put(NOTE_A, NOTE_BODY);
  headless.services.files.flush();
  await headless.bootEarly();
  t.after(async () => { headlessGate.resolve(); await headless.dispose(); });
  await assert.rejects(headless.world.finish(headless.device.orbit.me.call(openNew, {})), { reason: "off" });
});

/** GitCarrier's ignore lookup answers for the paths it asked Git about and null for every other path (platform/desktop/git-carrier/exchange.ts, guard.test.ts). */
const gitLookup = (covered: Readonly<Record<string, boolean>>) => (path: string): boolean | null => covered[path] ?? null;

const guardOf = async (h: Awaited<ReturnType<typeof createHarness>>): Promise<Guard> => {
  let guard: Guard | undefined;
  const stop = h.device.orbit.me.items(transferGuard, items => { guard = items[0]?.code; });
  await h.world.run();
  stop();
  assert.ok(guard, "the guard must be published");
  return guard;
};

test("comment.create settles at once when the Git ignore lookup answers only for vault paths", { tags: ["comment.write"] }, async t => {
  const h = await createHarness({ withGuard: true, withAnchors: true });
  t.after(() => h.dispose());
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  (await guardOf(h)).ignoresChanged(gitLookup({ [NOTE_A]: false }));
  await h.world.run();
  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
  const { thread, comment } = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Friday or Saturday?" }))).out;
  assert.equal(h.device.orbit.me.get(threads, thread)?.$.private, false);
  assert.equal(h.device.orbit.me.get(comments, comment)?.$.private, false);
});

test("a Git-ignored note takes a private comment and never a shared one", { tags: ["comment.write"] }, async t => {
  const h = await createHarness({ withGuard: true, withAnchors: true });
  t.after(() => h.dispose());
  const ignored = "Secret/Chart.md";
  h.services.files.put(ignored, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  (await guardOf(h)).ignoresChanged(gitLookup({ [ignored]: true }));
  await h.world.run();
  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: ignored }))).out;
  const { thread, comment } = (await h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Only for me" }))).out;
  assert.equal(h.device.orbit.me.get(threads, thread)?.$.private, true);
  assert.equal(h.device.orbit.me.get(comments, comment)?.$.private, true);
});

test("a new note's first comment waits for Git's live answer without writing, and an ignored path never takes a shared key", { tags: ["comment.write"] }, async t => {
  const asked: string[] = [];
  let reply: (path: string) => Promise<boolean | null> = async () => null;
  const road = { ignored: (path: string) => { asked.push(path); return reply(path); } } as unknown as Transport;
  const h = await createHarness({ workspace: team, withGuard: true, withAnchors: true, initialNote: { path: NOTE_A, selected: false }, services: [offer(transport, road)] });
  t.after(() => h.dispose());
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  h.device.orbit.setRole("maintainer");
  await unconfirmedList(h.world, h.device.orbit);
  await h.world.finish(h.device.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const guard = await guardOf(h);
  guard.ignoresChanged(gitLookup({}));
  await h.world.run();
  const shared = () => h.device.disk.names("log/").map(name => h.device.disk.peek(name)).join("");
  const before = shared();
  const pending = Promise.withResolvers<boolean>();
  reply = () => pending.promise;
  const opening = h.device.orbit.me.call(openNew, {});
  for (let i = 0; i < 20 && !asked.includes(NOTE_A); i++) await h.world.run(h.world.now + 50);
  assert.deepEqual(asked, [NOTE_A]);
  assert.equal(shared(), before);
  assert.equal(h.openedDialogs.length, 0);
  pending.resolve(false);
  await h.world.finish(opening);
  assert.equal(h.openedDialogs.length, 1);
  const key = (await h.getRegister()).keyOf(NOTE_A, h.device.orbit.me);
  assert.ok(key);
  assert.equal(h.device.orbit.me.get(registeredFiles, key)?.$.private, false);

  guard.ignoresChanged(gitLookup({}));
  asked.length = 0;
  const sendingPending = Promise.withResolvers<boolean>();
  reply = () => sendingPending.promise;
  const withKey = shared();
  const sending = h.device.orbit.me.call(createComment, { on: { item: key }, text: "First thought", comment: commentOf("first-note") }, { key: "first-note" });
  for (let i = 0; i < 20 && !asked.includes(NOTE_A); i++) await h.world.run(h.world.now + 50);
  assert.ok(asked.includes(NOTE_A));
  assert.equal(shared(), withKey);
  sendingPending.resolve(false);
  const sent = (await h.world.finish(sending)).out;
  assert.equal(h.device.orbit.me.get(comments, sent.comment)?.$.private, false);

  const ignored = "Secret/Chart.md";
  h.services.files.put(ignored, NOTE_BODY);
  h.services.files.flush();
  await h.world.run();
  const ignoredPending = Promise.withResolvers<boolean>();
  reply = () => ignoredPending.promise;
  const sharedBefore = shared();
  const ensuring = h.device.orbit.me.call(ensureFile, { path: ignored });
  for (let i = 0; i < 20 && !asked.includes(ignored); i++) await h.world.run(h.world.now + 50);
  assert.ok(asked.includes(ignored));
  assert.equal(shared(), sharedBefore);
  ignoredPending.resolve(true);
  const { out } = await h.world.finish(ensuring);
  assert.equal(h.device.orbit.me.get(registeredFiles, out.file)?.$.private, true);
  assert.equal(shared().includes(out.file), false);
  assert.equal(shared().includes(ignored), false);
});

test("a note the Git ignore lookup cannot classify is refused at once with try-again words when no Git answers", { tags: ["comment.write"] }, async t => {
  const h = await createHarness({ withGuard: true, withAnchors: true });
  t.after(() => h.dispose());
  h.services.files.put(NOTE_A, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: NOTE_A }))).out;
  (await guardOf(h)).ignoresChanged(gitLookup({}));
  await h.world.run();
  await assert.rejects(h.world.finish(h.device.orbit.me.call(createComment, { on: { item: file }, text: "Friday or Saturday?" })), (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.reason, "private");
    assert.match(error.says.en, /try again/i);
    assert.match(error.says.zh, /再试|重试/);
    return true;
  });
});

test("an agent's waiting inbox and comment search skip an unknown-path thread instead of aborting", { tags: ["comment.agent-read"] }, async t => {
  const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const probeEye = operation({
    id: "comment.probe-eye", feature: "comment.agent-read", name: { en: "Probe reader", zh: "探测读取者" }, what: { en: "Lists threads for the reader", zh: "列出读者可见的讨论" }, does: "read", agent: "may",
    input: shape({}), output: shape({ items: text(20_000) }),
  });
  const agentClientContract = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry], operations: { probeEye } });
  let entry!: AgentEntry, foundSource: ItemSource | undefined;
  const client: Module = { of: agentClientContract, load: async () => ({ default: implement(agentClientContract, context => {
    entry = context.use(agentEntry);
    context.defer(context.items(itemSources, items => {
      foundSource = items.find(item => item.id === "comment.found")?.code as ItemSource | undefined;
    }));
    return { operations: { probeEye: async (_input, eye) => {
      const rows: string[] = [];
      if (foundSource) for await (const row of foundSource.entries(eye, "shared", () => false)) rows.push(row.item);
      return { items: rows.join(",") };
    } } };
  }) }) };
  const GOOD = "Notes/Good.md", STALE = "Notes/Stale.md";
  const road = { ignored: () => Promise.resolve(null) } as unknown as Transport;
  const h = await createHarness({
    workspace: { kind: "team", name: "Team" }, withGuard: true, withAnchors: true,
    extra: [inbox, client], services: [offer(transport, road)],
  });
  t.after(() => h.dispose());
  h.services.files.put(GOOD, NOTE_BODY);
  h.services.files.put(STALE, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  h.device.orbit.setRole("maintainer");
  await unconfirmedList(h.world, h.device.orbit);
  await h.world.finish(h.device.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const guard = await guardOf(h);
  guard.ignoresChanged(gitLookup({ [GOOD]: false, [STALE]: false }));
  await h.world.run();

  const me = h.device.orbit.me, mePerson = me.me;
  const goodKey = (await h.world.finish(me.call(ensureFile, { path: GOOD }))).out.file;
  const staleKey = (await h.world.finish(me.call(ensureFile, { path: STALE }))).out.file;
  assert.equal(me.get(registeredFiles, goodKey)?.$.private, false);
  assert.equal(me.get(registeredFiles, staleKey)?.$.private, false);

  const writer = h.device.orbit.as({ person: "bob" }, "window");
  const names = [{ from: 0, to: 4, target: { to: "person", person: mePerson } }];
  const good = (await h.world.finish(writer.call(createComment, { on: { item: goodKey }, text: "@ada answer good", names }))).out;
  const stale = (await h.world.finish(writer.call(createComment, { on: { item: staleKey }, text: "@ada answer stale", names }))).out;
  assert.equal(h.device.orbit.me.get(threads, good.thread)?.$.private, false);
  assert.equal(h.device.orbit.me.get(threads, stale.thread)?.$.private, false);

  guard.ignoresChanged(gitLookup({ [GOOD]: false }));
  await h.world.run();
  await h.world.finish(h.device.orbit.part("agent").start());

  const stop = new AbortController();
  t.after(() => stop.abort());
  const agentRun = entry.open({ from: me, agent: { id: "inbox-reader" }, signal: stop.signal, bounds: () => ({ yes: true }) });

  const inboxOut = (await h.world.finish(agentRun.call(listWaiting, { of: "waiting" }))).out;
  assert.ok(!inboxOut.missing.some(m => m.source === "comment.waiting"), "no comment.waiting source failure: " + JSON.stringify(inboxOut.missing));
  assert.ok(inboxOut.entries.some(e => e.item === good.thread), "known-shared Good thread reaches agent inbox");
  assert.ok(!inboxOut.entries.some(e => e.item === stale.thread), "unknown-path Stale thread is skipped");

  assert.ok(foundSource, "comment.found source is registered");
  const foundItems = (await h.world.finish(agentRun.call(probeEye, {}))).out.items.split(",").filter(Boolean);
  assert.ok(foundItems.includes(good.thread), "known-shared Good thread reaches foundComments: " + JSON.stringify(foundItems));
  assert.ok(!foundItems.includes(stale.thread), "unknown-path Stale thread is not in foundComments");
});
