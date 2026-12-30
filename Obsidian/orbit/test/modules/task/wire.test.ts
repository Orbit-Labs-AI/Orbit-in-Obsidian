import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorStand, NOTE, SINCE } from "../comment/anchor-stand.ts";
import { documentModule, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule, fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { taskPassagesDialog, openFromSelection, createTask } from "../../../src/contracts/task.ts";
import { dialogs, offer, type Json, type Module, type Setup } from "../../../src/kernel/index.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { state } from "../../../src/ui/component.ts";
import { screens, type OpenNote, type Picked, type Screens } from "../../../src/ui/host.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const NOTE_A = "Notes/Harbour.md";
const NOTE_BODY = "# Harbour\n\nOriginal synthetic note with words.\n";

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
