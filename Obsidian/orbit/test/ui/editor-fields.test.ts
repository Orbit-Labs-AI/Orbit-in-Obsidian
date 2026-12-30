import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import { installObsidianStub } from "./rich-field/obsidian-stub.ts";

installObsidianStub();
const { Scope } = await import("obsidian");

const {
  drafts,
  deleteDraft,
  setDraft,
  editorModule,
  editorStatus,
  fields,
  listDrafts,
  triggers,
} = await import("../../src/contracts/editor.ts");
const { contract, give, implement, Orbit, operation, Refusal, shape } = await import("../../src/kernel/index.ts");
const { deviceWords } = await import("../../src/ui/unsent.ts");
const { offerEditorServices } = await import("../../src/ui/editor-fields.ts");
const { registeredTriggers } = await import("../../src/ui/rich-field/triggers.ts");
const { Device, World } = await import("../kit/world/world.ts");
const { createFakeLife } = await import("../modules/editor/fake-host.ts");

function fakeElement(tagName = "div", lang = "zh"): HTMLElement {
  const children: any[] = [];
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let textVal = "";
  const doc = {
    defaultView: {
      localStorage: { getItem: (k: string) => (k === "language" ? lang : null) },
      document: { documentElement: { lang } },
      getComputedStyle: () => ({ overflowY: "visible" }),
    },
    createElement: (tag: string) => fakeElement(tag, lang),
    createTextNode: (text: string) => ({ textContent: text, childNodes: [] }),
    createDocumentFragment: () => fakeElement("fragment", lang),
  };
  const el: any = {
    tagName: tagName.toUpperCase(),
    ownerDocument: doc,
    dataset: {},
    children,
    get childNodes() {
      return children;
    },
    style: {},
    disabled: false,
    get textContent() {
      return textVal + children.map(c => c.textContent).join("");
    },
    set textContent(v: string) {
      children.length = 0;
      textVal = v ?? "";
    },
    setText(v: string) {
      el.textContent = v;
    },
    empty() {
      children.length = 0;
      textVal = "";
    },
    remove() {
      el.parentElement = null;
    },
    addClass(cls: string) {
      for (const p of cls.split(/\s+/).filter(Boolean)) classes.add(p);
    },
    removeClass(cls: string) {
      for (const p of cls.split(/\s+/).filter(Boolean)) classes.delete(p);
    },
    toggleClass(cls: string, force?: boolean) {
      if (force === undefined ? classes.has(cls) : !force) classes.delete(cls);
      else classes.add(cls);
    },
    hasClass(cls: string) {
      return classes.has(cls);
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    getAttribute(name: string) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name: string) {
      attrs.delete(name);
    },
    appendChild(child: any) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    prepend(child: any) {
      child.parentElement = el;
      children.unshift(child);
    },
    replaceChildren(...nodes: any[]) {
      children.length = 0;
      textVal = "";
      for (const node of nodes) children.push(node);
    },
    after() {},
    addEventListener(type: string, fn: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    querySelectorAll() {
      return [];
    },
    createDiv(spec?: string | { cls?: string; text?: string; attr?: Record<string, string> }) {
      return el.createEl("div", spec);
    },
    createSpan(spec?: string | { cls?: string; text?: string; attr?: Record<string, string> }) {
      return el.createEl("span", spec);
    },
    createEl(tag: string, spec?: string | { cls?: string; text?: string; attr?: Record<string, string> }) {
      const child = fakeElement(tag, lang);
      if (typeof spec === "string") child.addClass(spec);
      else if (spec) {
        if (spec.cls) child.addClass(spec.cls);
        if (spec.text !== undefined) child.setText(spec.text);
        if (spec.attr) for (const [k, v] of Object.entries(spec.attr)) child.setAttribute(k, v);
      }
      el.appendChild(child);
      return child;
    },
  };
  return el as HTMLElement;
}

function fakeApp() {
  const registered: unknown[] = [], listening = new Set<unknown>();
  const scope = new Scope();
  const memory = new Map<string, unknown>();
  const app = {
    loadLocalStorage: (key: string) => memory.get(key) ?? null,
    saveLocalStorage: (key: string, value: unknown) => value === null ? memory.delete(key) : memory.set(key, value),
    scope,
    vault: {
      getFileByPath: () => null,
      getAbstractFileByPath: () => null,
      on(_name: string, run: unknown) {
        listening.add(run);
        return run;
      },
      offref: (ref: unknown) => listening.delete(ref),
    },
    workspace: {
      editorSuggest: {
        addSuggest(s: unknown) {
          registered.push(s);
        },
        removeSuggest(s: unknown) {
          const i = registered.indexOf(s);
          if (i >= 0) registered.splice(i, 1);
        },
      },
    },
    commands: {
      editorCommands: {},
      executeCommandById: () => false,
    },
  } as unknown as App;
  return { app, registered, listening, scope };
}

test("kept drafts: a silent import, deletion and restoration refresh the live cache without draftChanged", async () => {
  const world = new World(17), { app } = fakeApp();
  const editor = { of: editorModule, load: () => import("../../src/modules/editor/index.ts") };
  const device = new Device(world, [editor], "ada");
  const orbit = device.orbit = await world.finish(Orbit.open(device.host(), [editor], {
    workspace: { kind: "solo", name: "" }, person: "ada", services: [...offerEditorServices(app)],
  }));
  try {
    await world.finish(orbit.caughtUp());
    const words = deviceWords(app)!;
    const key = ["ui", "dialog", "test"] as const, draft = JSON.stringify(key);
    const restore = async (text: string, onlyNew = false) => {
      await world.finish(orbit.me.call(setDraft, { draft, module: key[0], parts: [...key], text, preview: text, onlyNew }));
      await world.run(world.now + 50);
      assert.equal(words.read(key)?.text, text);
    };
    await restore("imported", true);
    await restore("updated");
    const row = orbit.me.get(drafts, draft)!;
    await world.finish(orbit.me.call(deleteDraft, { draft }, { expect: row.$.revision }));
    assert.equal(words.read(key), undefined);
    await restore("restored");
  } finally {
    await device.close();
  }
});

test("offerEditorServices binds real OrbitField/OrbitComposer/OrbitText/Shown to kernel drafts and cleans up on life.end and close", async () => {
  const world = new World(17);
  const { app, registered, listening, scope } = fakeApp();
  let opened = false;
  scope.register(["Mod"], "Enter", () => { opened = true; });
  const editor = {
    of: editorModule,
    load: () => import("../../src/modules/editor/index.ts"),
  };
  let gotFields: ReturnType<typeof fields.holds extends infer _ ? never : never> | ((life: any) => any) | undefined;
  const openProbe = operation({
    id: "probe.open",
    feature: "probe.open",
    does: "read",
    agent: "may",
    name: { zh: "测试", en: "Probe" },
    what: { zh: "测试", en: "Probe" },
    input: shape({}),
  });
  const atTrigger = give(triggers, {
    id: "outside.at",
    feature: "probe.at",
    data: { opens: "@", where: ["line", "short", "long"] },
  });
  const probeContract = contract({
    id: "probe",
    name: { zh: "测试", en: "Probe" },
    what: { zh: "测试", en: "Probe" },
    needs: [editorModule],
    operations: { openProbe },
    gives: [atTrigger],
  });
  const probe = {
    of: probeContract,
    load: async () => ({
      default: implement(probeContract, context => {
        gotFields = context.use(fields);
        return {
          operations: { openProbe: () => undefined },
          gives: {
            "outside.at": {
              onPicks() { throw new Error("picks failed"); },
              find: () => ["ada"],
              show: () => {},
              text: x => "@" + String(x),
            },
          },
        };
      }),
    }),
  };

  const device = new Device(world, [editor, probe], "ada");
  const orbit = await world.finish(
    Orbit.open(device.host(), [editor, probe], {
      workspace: { kind: "solo", name: "" },
      person: "ada",
      language: "zh",
      services: [...offerEditorServices(app, { report: (where, error) => device.orbit!.report(where, error) })],
    }),
  );
  await world.finish(orbit.caughtUp());
  device.orbit = orbit;

  await world.finish(orbit.me.call(openProbe, {}));
  assert.ok(gotFields, "consumer module gets editor.fields from real offerEditorServices");
  assert.equal(registered.length, 1, "Triggers EditorSuggest is registered on Obsidian workspace");
  assert.equal(listening.size, 1, "a renamed note is heard of");

  const keys = (scope as unknown as { keys: { key: string | null; modifiers: string[] | null; func(event: KeyboardEvent): unknown }[] }).keys;
  for (const binding of keys) {
    const result = binding.func({ key: "Enter", ctrlKey: true } as KeyboardEvent);
    if (result !== undefined || binding.key !== null || binding.modifiers !== null) break;
  }
  assert.ok(opened, "without a waiting name Obsidian still handles Mod+Enter");

  const status0 = await world.finish(orbit.me.call(editorStatus, {}));
  assert.equal(status0.out.mode, "plain", "stubbed Obsidian without internal embed reports plain fallback mode");
  assert.ok(status0.out.triggers.includes("outside.at"), "contributed trigger is registered");
  const suggestions = registered[0] as import("../../src/ui/rich-field/triggers.ts").Triggers;
  const former = [...registeredTriggers(app)][0]!;
  assert.ok(former);
  const trigger = [...suggestions.all].find(item => item.id === "outside.at")!;
  for (let i = 0; i < 2; i++) {
    trigger.onPicks!({ where: "note", note: "N.md", pane: "n", picks: [], why: "picked", refresh() {} });
  }
  assert.deepEqual(orbit.problems.map(problem => problem.where), ["probe.outside.at.onPicks"]);
  orbit.problems.length = 0;

  const life = createFakeLife();
  const bound = gotFields!(life);
  const parent = fakeElement("div", "zh");
  const shown = bound.show(parent, { text: "hello" });
  assert.ok(shown);
  life.end();

  await device.close();
  assert.equal(registered.length, 0, "Triggers EditorSuggest is unregistered on Orbit.close()");
  suggestions.all.add(former);
  assert.equal([...registeredTriggers(app)].length, 0, "late entries cannot reach the disposed fallback");
  assert.equal(listening.size, 0, "nothing listens to the vault after Orbit.close()");
  assert.throws(() => gotFields!(createFakeLife()), Refusal, "fields service refuses after close");
  assert.equal(device.disk.names().length, 0, "no synced files written");
  const listAfter = device.local.names("kernel/device.editor.drafts");
  assert.equal(listAfter.length, 0, "empty draft store writes no unneeded files");
});
