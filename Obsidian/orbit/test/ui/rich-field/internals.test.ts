import { signal } from "@preact/signals";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Language } from "@codemirror/language";
import { installObsidianStub } from "./obsidian-stub.ts";
import type { InternalApp, ObsidianEditor, Owner } from "../../../src/ui/rich-field/internals.ts";

installObsidianStub();

const {
  descriptorOf,
  getter,
  getterAndSetter,
  giveUp,
  look,
  lookAgain,
} = await import("../../../src/ui/rich-field/internals.ts");
const { FIELD_WORDS, say } = await import("../../../src/ui/rich-field/words.ts");

function makeFakeEnv(options: {
  readonly readOnlyActiveEditor?: boolean;
  readonly omitEditorCm?: boolean;
  readonly omitParseFrontmatter?: boolean;
  readonly omitEditMode?: boolean;
  readonly throwInProbeParts?: boolean;
  readonly language?: string;
} = {}) {
  const events: string[] = [];

  class RootBase {
    app: unknown;
    owner: Owner;
    sourceMode = false;
    clipboardManager = { getSourceFile: () => null };
    search = { onDocChange: () => {} };
    editor: Record<string, unknown>;
    cm = {};
    constructor(app: unknown, _parent: unknown, owner: Owner) {
      this.app = app;
      this.owner = owner;
      if (!options.omitParseFrontmatter) {
        (this as unknown as { parseFrontmatter: boolean }).parseFrontmatter = false;
      }
      const editorProto = {
        get inTableCell() {
          return false;
        },
      };
      this.editor = Object.create(editorProto) as Record<string, unknown>;
      if (!options.omitEditorCm) this.editor["cm"] = this.cm;
    }
    get file() {
      return null;
    }
    get path() {
      return "";
    }
    set() {}
    buildLocalExtensions() {
      if (options.throwInProbeParts) throw new Error("probe boom");
      return [Object.create(Language.prototype)];
    }
    onUpdate() {}
    editTableCell() {}
    destroyTableCell() {}
    triggerClickableToken() {}
    showSearch() {}
    focus() {}
    destroy() {
      events.push("probe.destroy");
    }
    load() {}
    unload() {}
  }

  class MidBase extends RootBase {}
  class LeafMode extends MidBase {}

  let activeEditorValue: unknown = null;
  const workspaceProto: Record<string, unknown> = {};
  Object.defineProperty(workspaceProto, "activeEditor", {
    get() {
      return activeEditorValue;
    },
    ...(options.readOnlyActiveEditor
      ? {}
      : {
          set(v: unknown) {
            activeEditorValue = v;
          },
        }),
    configurable: true,
  });
  const fakeDoc = {
    createElement: () => ({}),
    documentElement: { lang: options.language ?? "en" },
    defaultView: {
      localStorage: { getItem: () => options.language ?? "en" },
      document: { documentElement: { lang: options.language ?? "en" } },
      CodeMirror: { getMode: () => ({ name: "hypermd" }) },
    },
  };
  const workspace = Object.assign(Object.create(workspaceProto) as Record<string, unknown>, {
    containerEl: { ownerDocument: fakeDoc },
  });

  const app = {
    vault: {
      getFileByPath: () => null,
      getRoot: () => ({}),
    },
    workspace,
    hotkeyManager: {
      getHotkeys: () => [],
      getDefaultHotkeys: () => [],
    },
    internalPlugins: {
      getEnabledPluginById: () => null,
    },
    commands: {
      editorCommands: { "editor:toggle-bold": { id: "editor:toggle-bold", name: "Bold", editorCallback: () => {} } },
      executeCommandById: () => true,
    },
    embedRegistry: {
      embedByExtension: {
        md: () => {
          const embed = {
            editable: false,
            editMode: undefined as unknown,
            load() {
              events.push("embed.load");
            },
            showEditor() {
              if (!options.omitEditMode) {
                this.editMode = new LeafMode(app, {}, {} as Owner) as unknown as ObsidianEditor;
              }
            },
            unload() {
              events.push("embed.unload");
            },
          };
          return embed;
        },
      },
    },
  } as unknown as InternalApp;

  return { app, events };
}

test("descriptorOf, getter, and getterAndSetter inspect prototype chains accurately", () => {
  const proto = {};
  Object.defineProperty(proto, "ro", { get: () => 1, configurable: true });
  Object.defineProperty(proto, "rw", { get: () => 1, set: () => {}, configurable: true });
  Object.defineProperty(proto, "plain", { value: 1, configurable: true });
  const child = Object.create(proto) as object;

  assert.ok(descriptorOf(child, "ro"));
  assert.equal(getter(child, "ro"), true);
  assert.equal(getterAndSetter(child, "ro"), false);
  assert.equal(getter(child, "rw"), true);
  assert.equal(getterAndSetter(child, "rw"), true);
  assert.equal(getter(child, "plain"), false);
  assert.equal(getterAndSetter(child, "plain"), false);
  assert.equal(descriptorOf(child, "missing"), undefined);
});

test("look reports clean environment and destroys probe and embed cleanly", () => {
  const { app, events } = makeFakeEnv();
  const found = look(app);
  assert.ok(found.Base);
  assert.deepEqual(found.gone, []);
  assert.deepEqual(events, ["embed.load", "embed.unload", "probe.destroy"]);
});

test("look catches read-only workspace.activeEditor, missing Editor.cm, and missing parseFrontmatter", () => {
  const ro = makeFakeEnv({ readOnlyActiveEditor: true });
  assert.equal(
    look(ro.app).gone.some(item => item.name === "workspace.activeEditor"),
    true,
  );

  const noCm = makeFakeEnv({ omitEditorCm: true });
  assert.equal(
    look(noCm.app).gone.some(item => item.name === "Editor.cm"),
    true,
  );

  const noFm = makeFakeEnv({ omitParseFrontmatter: true });
  assert.equal(
    look(noFm.app).gone.some(item => item.name === "editor.parseFrontmatter"),
    true,
  );
});

test("look unloads probe embed in finally when editMode is missing and destroys probe in finally when a check throws", () => {
  const missingEditMode = makeFakeEnv({ omitEditMode: true });
  const foundMissing = look(missingEditMode.app);
  assert.equal(foundMissing.Base, null);
  assert.equal(missingEditMode.events.includes("embed.unload"), true);

  const throwingProbe = makeFakeEnv({ throwInProbeParts: true });
  const foundThrow = look(throwingProbe.app);
  assert.equal(foundThrow.Base, null);
  assert.equal(throwingProbe.events.includes("embed.unload"), true);
  assert.equal(throwingProbe.events.includes("probe.destroy"), true);

  giveUp(missingEditMode.app, new Error("custom failure"));
  assert.equal(look(missingEditMode.app).gone[0]?.name, "custom failure");
  lookAgain(missingEditMode.app);
  assert.equal(look(missingEditMode.app).gone[0]?.name, "embed.editMode after embed.showEditor()");
});

test("a cached reason follows the interface language without probing the editor again", () => {
  const { app } = makeFakeEnv({ omitEditMode: true });
  const language = signal<"zh" | "en">("en");
  const first = look(app, language);
  assert.equal(first.gone[0]?.without, say(FIELD_WORDS.missingPlain, "en"));
  language.value = "zh";
  assert.equal(first.gone[0]?.without, say(FIELD_WORDS.missingPlain, "zh"));
});

test("the field catalog provides non-empty bilingual pairs", () => {
  for (const [key, pair] of Object.entries(FIELD_WORDS)) {
    assert.ok(say(pair, "zh").length > 0, `${key} zh`);
    assert.ok(say(pair, "en").length > 0, `${key} en`);
    assert.notEqual(say(pair, "zh"), say(pair, "en"), key);
  }
});
