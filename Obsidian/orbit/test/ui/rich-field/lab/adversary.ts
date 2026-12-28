import { EditorSuggest, Plugin, TFile, editorInfoField, type Editor, type EditorPosition, type EditorSuggestContext, type MarkdownFileInfo } from "obsidian";
import type { StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

interface AdvLog {
  editorChange: Array<{ infoFile: string | null; activeFile: string | null; currentFile: string | null }>;
  editorPaste: Array<{ infoFile: string | null }>;
  editorDrop: Array<{ infoFile: string | null }>;
  editorMenu: Array<{ infoFile: string | null; activeFile: string | null; currentFile: string | null }>;
  cmExtension: Array<{ infoFile: string | null }>;
  atFallbackTriggered: string[];
  cmdRuns: Array<{ cmd: string; viewFile: string | null; currentFile: string | null }>;
  stampHits: Array<{ source: string; infoFile: string | null; activeFile: string | null }>;
  globalHotkeyRuns: string[];
  vaultEvents: string[];
}

class FallbackAtSuggest extends EditorSuggest<string> {
  readonly plugin: AdversaryPlugin;
  constructor(plugin: AdversaryPlugin) {
    super(plugin.app);
    this.plugin = plugin;
  }
  override onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null) {
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = /(?:^|\s)@([a-z0-9_]+)$/i.exec(before);
    if (!match?.[1]) return null;
    this.plugin.log.atFallbackTriggered.push(`${match[1]}|${file?.path ?? "null"}`);
    return { start: { line: cursor.line, ch: cursor.ch - match[1].length - 1 }, end: cursor, query: match[1] };
  }
  override getSuggestions(ctx: EditorSuggestContext): string[] {
    return [`fallback-match-${ctx.query}`];
  }
  override renderSuggestion(val: string, el: HTMLElement): void {
    el.setText(val);
  }
  override selectSuggestion(val: string): void {
    if (this.context) this.context.editor.replaceRange(`[${val}]`, this.context.start, this.context.end);
    this.close();
  }
}

export default class AdversaryPlugin extends Plugin {
  log!: AdvLog;

  reset(): void {
    this.log = {
      editorChange: [],
      editorPaste: [],
      editorDrop: [],
      editorMenu: [],
      cmExtension: [],
      atFallbackTriggered: [],
      cmdRuns: [],
      stampHits: [],
      globalHotkeyRuns: [],
      vaultEvents: [],
    };
  }

  override onload(): void {
    this.reset();
    const { workspace, vault } = this.app;

    this.registerEvent(
      workspace.on("editor-change", (_editor, info) => {
        this.log.editorChange.push({
          infoFile: info?.file?.path ?? null,
          activeFile: workspace.activeEditor?.file?.path ?? null,
          currentFile: workspace.getActiveFile()?.path ?? null,
        });
      }),
    );
    this.registerEvent(workspace.on("editor-paste", (_evt, _editor, info) => this.log.editorPaste.push({ infoFile: info?.file?.path ?? null })));
    this.registerEvent(workspace.on("editor-drop", (_evt, _editor, info) => this.log.editorDrop.push({ infoFile: info?.file?.path ?? null })));
    this.registerEvent(
      workspace.on("editor-menu", (menu, _editor, info) => {
        this.log.editorMenu.push({
          infoFile: info?.file?.path ?? null,
          activeFile: workspace.activeEditor?.file?.path ?? null,
          currentFile: workspace.getActiveFile()?.path ?? null,
        });
        menu.addItem(item => {
          item.setTitle("Adversary safe item").onClick(() => {});
        });
        menu.addItem(item => {
          item.setTitle("Adversary danger item").setSection("danger").setWarning(true).onClick(() => {});
        });
        menu.addItem(item => {
          item.setTitle("MarkCurrent").onClick(() => {
            const doc = workspace.getActiveFile();
            this.log.stampHits.push({ source: "menu", infoFile: info?.file?.path ?? null, activeFile: doc?.path ?? null });
            if (doc) void vault.append(doc, "\nmenu");
          });
        });
      }),
    );
    for (const eventName of ["modify", "create", "delete", "rename"] as const) {
      this.registerEvent(
        (vault as unknown as { on(e: string, cb: (file: { path: string }) => void): ReturnType<typeof vault.on> }).on(
          eventName,
          file => {
            this.log.vaultEvents.push(`${eventName}:${file.path}`);
          },
        ),
      );
    }
    this.registerEditorExtension(
      EditorView.updateListener.of(update => {
        if (update.docChanged) {
          const info = update.state.field(editorInfoField as unknown as StateField<MarkdownFileInfo>, false);
          this.log.cmExtension.push({ infoFile: info?.file?.path ?? null });
        }
      }),
    );
    this.registerEditorSuggest(new FallbackAtSuggest(this));

    this.addCommand({
      id: "adversary-shout",
      name: "Adversary: Shout word",
      editorCallback: (editor, view) => {
        const sel = editor.getSelection() || "SHOUT";
        editor.replaceSelection(`${sel.toUpperCase()}!`);
        this.log.cmdRuns.push({
          cmd: "adversary-shout",
          viewFile: view?.file?.path ?? null,
          currentFile: workspace.getActiveFile()?.path ?? null,
        });
      },
    });

    this.addCommand({
      id: "stamp",
      name: "RecordCurrentMarker",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "y" }],
      editorCallback: (_editor, info) => {
        const doc = workspace.getActiveFile();
        this.log.stampHits.push({ source: "command", infoFile: info?.file?.path ?? null, activeFile: doc?.path ?? null });
        if (doc) void vault.append(doc, "\ncommand");
      },
    });

    this.addCommand({
      id: "adversary-global-delete",
      name: "Adversary: Delete active note via hotkey",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "k" }],
      callback: () => {
        const file = workspace.getActiveFile();
        this.log.globalHotkeyRuns.push(file?.path ?? "null");
        if (file) void vault.delete(file);
      },
    });

    Object.assign(globalThis, { __adv: this });
  }
}
