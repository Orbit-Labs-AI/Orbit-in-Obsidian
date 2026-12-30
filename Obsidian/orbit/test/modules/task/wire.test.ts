import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorStand, NOTE, SINCE } from "../comment/anchor-stand.ts";
import { documentModule, ensureFile, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule, fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, finishSeen, finishTask, openFromSelection, promoteCheckbox, taskModule, taskPassagesDialog, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { checkboxes, makeNoteTask, takeLine } from "../../../src/contracts/task-notes.ts";
import { dialogs, offer, Refusal, ways, type Draw, type Json, type Module, type Setup } from "../../../src/kernel/index.ts";
import { goes, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { Desk } from "../docmodel/desk.ts";
import { taskModules } from "./fixture.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { state } from "../../../src/ui/component.ts";
import { screens, type OpenNote, type Picked, type Screens } from "../../../src/ui/host.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const NOTE_A = "Notes/Harbour.md";
const NOTE_BODY = "# Harbour\n\nOriginal synthetic note with words.\n";

async function inNote(t: import("node:test").TestContext) {
  const env = domHost(), world = new World();
  const note = state<OpenNote | null>({ path: NOTE_A, selected: false });
  class Editor extends Desk {
    override setup() {
      const base = super.setup();
      const ui: Screens = {
        host: env.host, here: env.host.home, note,
        notes: {
          cursor: () => ({ path: NOTE_A, text: text(), offset: text().indexOf("[") }),
          picked: () => null, text: async () => text(), show: async () => "shown",
        },
        stay: signal => this.orbit.stay(this.orbit.me, signal), pressed: () => this.orbit.press(),
        again() {}, async open() {}, lines: () => [],
      };
      return { ...base, services: [...base.services!, offer(screens, ui)] };
    }
  }
  const one = new Editor(world, undefined, true, taskModules);
  const text = () => one.pages.files.get(NOTE_A)!;
  one.pages.files.set(NOTE_A, NOTE_BODY + "- [ ] Proofread\n");
  t.after(async () => { await one.close(); env.dispose(); });
  await one.open();
  await world.finish(one.orbit.part("task").start());
  const { orbit } = one, { me } = orbit;
  let entries: readonly AnyWay[] = [];
  const draws = new Map<string, Draw>();
  t.after(me.items(ways, items => { entries = items; }));
  t.after(me.items(dialogs, items => { for (const item of items) if (item.code) draws.set(item.id, item.code); }));
  await world.run();
  const open = async (action: typeof makeNoteTask | typeof takeLine, kind: "command" | "menu") => {
    const way = entries.find(({ data }) => data.invokes === action && data.kind === kind && (kind === "command" || data.at === "editor"));
    assert.ok(way, `${kind} offers ${action.id}`);
    const el = env.win.document.body.appendChild(env.win.document.createElement("div")), end = new AbortController();
    t.after(() => end.abort());
    const offers: Offers = {
      orbit, note: NOTE_A,
      dialogs: taskModule.gives.flatMap(what => what.kind === "dialog" && "icon" in what ? [{ module: taskModule.id, what }] : []),
      async open({ what }, input) {
        const draw = draws.get(what.id);
        assert.ok(draw, what.id);
        const screen = { el, input, signal: end.signal, host: env.host, title() {}, close() { end.abort(); }, pressed: () => orbit.press() };
        await draw(screen, orbit.stay(me, end.signal));
      },
    };
    const go = goes(offers, way, kind === "menu" ? { path: NOTE_A } : undefined);
    if (go instanceof Refusal) throw go;
    await world.finish(go(orbit.press()));
    env.flushFrames();
    return { el, closed: end.signal, async click(label: string) {
      const button = [...el.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
      assert.ok(button, label + ": " + el.textContent);
      button.click();
      await world.run();
      env.flushFrames();
    } };
  };
  return { one, me, text, open };
}

test("the editor menu does not convert a replacement that arrives as the operation reads the note", { tags: ["task.document-task"] }, async t => {
  const { one, me, open, text } = await inNote(t);
  await one.finish(me.call(ensureFile, { path: NOTE_A }));
  const dialog = await open(makeNoteTask, "menu");
  const replacement = "# Arrival\n\nNew words from the other device.\n";
  let changed = false;
  one.pages.meanwhile = (moment, path) => {
    if (moment !== "read" || path !== NOTE_A || changed) return;
    changed = true;
    one.pages.outside(path, replacement);
  };
  await dialog.click("Make task");
  assert.ok(changed);
  assert.match(dialog.el.textContent!, /The note changed/);
  assert.deepEqual({ text: text(), tasks: [...me.all(tasks)].length, closed: dialog.closed.aborted },
    { text: replacement, tasks: 0, closed: false });
});

test("an older conversion confirmation followed by a fresh retry leaves one task and preserves the YAML", { tags: ["task.document-task"] }, async t => {
  const { one, me, open, text } = await inNote(t);
  const body = "---\nplace: 港口 # keep\n---\n\n" + text();
  one.pages.outside(NOTE_A, body);
  const early = await open(makeNoteTask, "command");
  const second = await open(makeNoteTask, "menu");
  await second.click("Make task");
  const made = text();
  assert.equal(made.replace("orbit_kind: document-task\n", ""), body);
  await early.click("Make task");
  const again = await open(makeNoteTask, "command");
  await again.click("Make task");
  assert.equal(text(), made);
  assert.equal([...me.all(tasks)].length, 1);
  assert.equal(again.closed.aborted, true);
});

test("a second copy of the reviewed task line arriving before confirm changes neither side", { tags: ["task.hand-edit"] }, async t => {
  const { one, me, open, text } = await inNote(t);
  const { file } = await one.finish(me.call(ensureFile, { path: NOTE_A }));
  const { rows } = await one.finish(me.call(checkboxes, { file }));
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at: rows[0]!.at, priority: "high" }));
  const original = me.get(tasks, task)!;
  const edited = text().replace("Proofread", "核对潮汐表");
  one.pages.outside(NOTE_A, edited);
  const first = await open(takeLine, "command");
  const duplicated = edited + edited.slice(edited.indexOf("- [ ]"));
  one.pages.outside(NOTE_A, duplicated);
  await first.click("Update title");
  assert.equal(first.closed.aborted, false);
  assert.equal(me.get(tasks, task)!.$.revision, original.$.revision);
  assert.equal(text(), duplicated);
  await first.click("Cancel");
  one.pages.outside(NOTE_A, edited);
  const fresh = await open(takeLine, "menu");
  await fresh.click("Update title");
  assert.equal(me.get(tasks, task)!.title, "核对潮汐表");
  assert.equal(text(), edited);
});

test("the note command confirms the whole note, keeps its checklist and reuses the task on retry", { tags: ["task.document-task"] }, async t => {
  const { one, me, text, open } = await inNote(t);
  const body = text();
  const cancel = await open(makeNoteTask, "command");
  assert.match(cancel.el.textContent!, /Harbour/);
  await cancel.click("Cancel");
  assert.equal(text(), body);
  const stale = await open(makeNoteTask, "command");
  one.pages.outside(NOTE_A, body + "Keep my edit.\n");
  await stale.click("Make task");
  assert.equal(text(), body + "Keep my edit.\n");
  assert.equal([...me.all(tasks)].length, 0);
  await stale.click("Cancel");
  const current = text();
  for (const way of ["command", "menu"] as const) {
    const dialog = await open(makeNoteTask, way);
    await dialog.click("Make task");
    assert.equal(dialog.closed.aborted, true, dialog.el.textContent!);
    assert.deepEqual([...me.all(tasks)].map(task => task.home?.as), ["note"]);
    assert.equal(text().endsWith(current), true);
  }
});

test("reviewing a linked line reopens and renames it only at the versions shown", { tags: ["task.hand-edit"] }, async t => {
  const { one, me, text, open } = await inNote(t);
  const { file } = await one.finish(me.call(ensureFile, { path: NOTE_A }));
  const { rows } = await one.finish(me.call(checkboxes, { file }));
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at: rows[0]!.at, priority: "high" }));
  const row = () => me.get(tasks, task)!;
  const seen = finishSeen([row()]);
  await one.finish(me.call(finishTask, seen.input, { ...seen.options, press: one.orbit.press() }));
  one.pages.outside(NOTE_A, text().replace("[x] Proofread", "[ ] Revise"));
  const before = row().$.revision;
  const first = await open(takeLine, "menu");
  assert.match(first.el.textContent!, /Proofread/);
  assert.match(first.el.textContent!, /Revise/);
  await first.click("Cancel");
  assert.equal(row().$.revision, before);
  const stale = await open(takeLine, "command");
  one.pages.outside(NOTE_A, text().replace("Revise", "Recheck"));
  await stale.click("Reopen task");
  assert.equal(stale.closed.aborted, false);
  assert.match(stale.el.textContent!, /changed/);
  assert.equal(row().$.revision, before);
  await stale.click("Cancel");
  const newer = await open(takeLine, "menu");
  await one.finish(me.call(updateTask, { tasks: [task], set: { estimate: 13 } }, { expect: before }));
  const saved = row().$.revision;
  await newer.click("Reopen task");
  assert.equal(row().$.revision, saved);
  assert.equal(row().status, "done");
  await newer.click("Cancel");
  const current = await open(takeLine, "menu");
  await current.click("Reopen task");
  assert.equal(current.closed.aborted, true, current.el.textContent!);
  assert.deepEqual([row().status, row().title], ["todo", "Recheck"]);
  assert.match(text(), /\[ \] Recheck/);
});

class WiredDevice extends Device {
  readonly #extraSetup: () => Setup;
  constructor(world: World, modules: readonly Module[], person: string, extraSetup: () => Setup) {
    super(world, modules, person);
    this.#extraSetup = extraSetup;
  }
  override setup(): Setup {
    const base = super.setup(), extra = this.#extraSetup();
    return { ...base, ...extra, services: [...(extra.services ?? []), ...(base.services ?? [])] };
  }
}

test("task wire loads and opens the passages dialog", async () => {
  const world = new World(71);
  let servicesKit!: TestServicesKit;
  const waitOnWorld = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const cancel = world.later(ms, () => { signal?.removeEventListener("abort", onAbort); resolve(); });
    const onAbort = () => { cancel(); resolve(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  servicesKit = createTestServices({ clock: { now: () => world.now, wait: (ms, signal) => waitOnWorld(ms, signal), woke: () => {}, frame: () => waitOnWorld(0), idle: () => waitOnWorld(0) }, person: "me" });
  const activeNote = state<OpenNote | null>({ path: NOTE_A, selected: true });
  const picked: { now: Picked["spans"] } = { now: [{ from: 12, to: 18 }] };
  const opened: { readonly id: string; readonly input: Json | undefined }[] = [];
  const fakeFields: FieldsService = () => ({ field: () => { throw new Error("no"); }, composer: () => { throw new Error("no"); }, text: () => { throw new Error("no"); }, show: () => ({ unload() {}, async update() {} }) });
  let device!: WiredDevice;
  const makeScreens = (): Screens => ({
    host: {} as Screens["host"], here: {} as Screens["here"],
    get note() { return activeNote; },
    notes: { picked: () => activeNote.value?.selected ? { path: activeNote.value.path, text: NOTE_BODY, spans: picked.now } : null, cursor: () => null, text: async () => NOTE_BODY, show: async () => "shown" as const },
    stay: signal => device.orbit.stay(device.orbit.me, signal),
    pressed: () => undefined, again() {}, async open(what, input) { opened.push({ id: what.id, input }); }, lines: () => [],
  });
  const connected = registeredModules.filter(m => ["access", documentModule.id, editorModule.id, "task", "project", "detail"].includes(m.of.id));
  device = new WiredDevice(world, [...servicesKit.modules, ...connected, anchorStand], "me", () => servicesKit.setup({ workspace: { kind: "solo", name: "" }, services: [offer(screens, makeScreens()), offer(fields, fakeFields)] }));
  const env = domHost();
  try {
    servicesKit.files.put(NOTE_A, NOTE_BODY);
    servicesKit.files.flush();
    await device.open();
    await world.finish(servicesKit.attach(device.orbit));
    await world.finish(device.orbit.part(documentModule.id).start());
    await world.finish(device.orbit.part(anchorModule.id).start());
    await world.finish(device.orbit.part(taskModule.id).start());
    await world.run();
    const { me } = device.orbit;
    const out = await world.finish(me.call(openFromSelection, { path: NOTE_A }));
    assert.equal(out.out.shown, "here");
    const last = opened.at(-1)!;
    assert.equal(last.id, taskPassagesDialog.id);
    const input = last.input as { file: string; reads: string };
    assert.equal(input.file.startsWith("file:"), true);
    const picks = JSON.parse(input.reads) as { at: string; since: string; span: { from: number; to: number } | null; words: string }[];
    assert.equal(picks.length, 1);
    assert.equal(picks[0]!.since, SINCE);
    const made = await world.finish(me.call(createTask, { title: "From passage", passages: picks.map(({ at, since, span }) => ({ at, since, ...(span ? { span } : {}) })) }));
    assert.equal(me.get(tasks, made.out.tasks[0] as TaskKey)!.passages.length, 1);
    assert.ok(picks[0]!.words.length > 0);

    let dialogDraw: ((screen: unknown, stay: unknown) => void) | undefined;
    const stopDialogs = me.items(dialogs, items => { dialogDraw = items.find(one => one.id === taskPassagesDialog.id)?.code as typeof dialogDraw; });
    await world.run();
    stopDialogs();
    assert.ok(dialogDraw, "the passages dialog is contributed");
    const el = env.win.document.createElement("div");
    env.win.document.body.appendChild(el);
    const end = new AbortController();
    let closed = 0;
    const screen = { el, host: env.host, signal: end.signal, input: last.input, title() {}, close() { closed += 1; }, pressed: () => undefined };
    dialogDraw(screen, device.orbit.stay(me, end.signal));
    env.flushFrames();
    const field = el.querySelector<HTMLTextAreaElement>(".orbit-writing-field textarea");
    assert.ok(field, "the task title is a WritingField");
    field.value = "**From** [[Notes/A|passage]] $x^2$";
    field.dispatchEvent(new env.win.Event("input", { bubbles: true }));
    env.flushFrames();
    const create = [...el.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent?.trim() === "Create task");
    assert.ok(create, "the create button stands in the dialog");
    create.click();
    for (let turn = 0; turn < 8; turn += 1) { await world.run(); await new Promise(done => setImmediate(done)); env.flushFrames(); }
    assert.equal(closed, 1, "creating the task closes the dialog");
    assert.ok([...me.all(tasks)].some(one => one.title === "**From** [[Notes/A|passage]] $x^2$"), "the task keeps the formatted title");
    end.abort();
  } finally {
    env.dispose();
    if (device.orbit) await device.close();
    await servicesKit.dispose();
  }
});
