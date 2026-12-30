import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { signal } from "@preact/signals";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://note-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://note-obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class FileView { file = null; containerEl = null; contentEl = null; }
          export class MarkdownView extends FileView { editor = null; data = ""; getMode() { return "source"; } getViewData() { return ""; } getViewType() { return "markdown"; } setEphemeralState() {} }
          export class TFile { constructor(path) { this.path = path; this.stat = { size: 0 }; } }
          export const Platform = { isMobile: false };
        `,
      };
    }
    return next(url, context);
  },
});

const { MarkdownView, TFile } = await import("obsidian");
const { openNote } = await import("../../../src/ui/shell/note.ts");
const { Sections } = await import("../../../src/ui/shell/reading.ts");
const { Life } = await import("../../../src/ui/life.ts");
const { fakeClock } = await import("../fakes.ts");

type Note = InstanceType<typeof MarkdownView>;
type File = InstanceType<typeof TFile>;

function makeApp() {
  const workspace = {
    on(_name: string, fn: (...args: unknown[]) => void) { return { name: _name, fn }; },
    offref() {},
    onLayoutReady(fn: () => void) { fn(); },
    getMostRecentLeaf: () => null,
    getActiveViewOfType: () => null,
    getLeavesOfType: () => [] as { readonly view: Note }[],
  };
  const vault = {
    on() { return () => {}; },
    offref() {},
    getAbstractFileByPath: (_path: string): File | null => null,
    cachedRead: async (_file: File): Promise<string> => "",
  };
  const life = new Life({ win: signal({} as never), clock: fakeClock(), report: err => { throw err; } });
  const { notes } = openNote({ workspace, vault } as never, { life }, new Sections(), () => { throw new Error("nobody points here"); });
  return { workspace, vault, life, notes };
}

function noteView(file: File, live: string, data: string): Note {
  const view = new (MarkdownView as unknown as new () => Note)();
  Object.assign(view, {
    file,
    containerEl: { isShown: () => true, ownerDocument: { getSelection: () => null } },
    contentEl: { contains: () => false },
    getMode: () => "source",
    getViewData: () => live,
    data,
  });
  return view;
}

test("ui-190: an open view whose note has not loaded yet reads the note from the vault", async () => {
  const { workspace, vault, life, notes } = makeApp();
  const file = new (TFile as unknown as new (path: string) => File)("Long.md");
  const saved = "# Long\n" + "A line of the note.\n".repeat(400);
  Object.assign(vault, { getAbstractFileByPath: (path: string) => path === file.path ? file : null, cachedRead: async () => saved });
  const view = noteView(file, "", "");
  Object.assign(workspace, { getLeavesOfType: () => [{ view }] });
  try {
    assert.equal(await notes.text(file.path), saved);
  } finally { life.end(); }
});

test("ui-190: clearing every word in a loaded editor reads as empty, never as the old text on disk", async () => {
  const { workspace, vault, life, notes } = makeApp();
  const file = new (TFile as unknown as new (path: string) => File)("Long.md");
  const before = "# Long\nsome words\n";
  Object.assign(vault, { getAbstractFileByPath: (path: string) => path === file.path ? file : null, cachedRead: async () => before });
  const view = noteView(file, "", before);
  Object.assign(workspace, { getLeavesOfType: () => [{ view }] });
  try {
    assert.equal(await notes.text(file.path), "");
  } finally { life.end(); }
});

test("ui-190: live words of a loaded editor win over the file on disk", async () => {
  const { workspace, vault, life, notes } = makeApp();
  const file = new (TFile as unknown as new (path: string) => File)("Long.md");
  Object.assign(vault, { getAbstractFileByPath: (path: string) => path === file.path ? file : null, cachedRead: async () => "old words" });
  const view = noteView(file, "new words", "old words");
  Object.assign(workspace, { getLeavesOfType: () => [{ view }] });
  try {
    assert.equal(await notes.text(file.path), "new words");
  } finally { life.end(); }
});

test("ui-190: a note that is empty both in its view and on disk reads as empty", async () => {
  const { workspace, vault, life, notes } = makeApp();
  const file = new (TFile as unknown as new (path: string) => File)("Empty.md");
  Object.assign(vault, { getAbstractFileByPath: (path: string) => path === file.path ? file : null, cachedRead: async () => "" });
  const view = noteView(file, "", "");
  Object.assign(workspace, { getLeavesOfType: () => [{ view }] });
  try {
    assert.equal(await notes.text(file.path), "");
  } finally { life.end(); }
});
