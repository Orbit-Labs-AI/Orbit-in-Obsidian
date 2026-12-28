import { EditorSuggest, Plugin, TFile, editorInfoField, type Editor, type EditorPosition, type MarkdownFileInfo } from "obsidian";
import type { StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

type Bag = Record<string, number>;
type Habit = "info" | "active" | "current";

interface Seen {
  change: Record<Habit, Bag>;
  extension: Bag;
  menu: Bag;
  suggest: Bag;
  paste: Bag;
  stamp: Habit | null;
  stamped: string[];
}

export default class Nosy extends Plugin {
  seen!: Seen;

  override onload(): void {
    this.reset();
    const { workspace } = this.app;
    const name = (file: TFile | null | undefined): string =>
      !file ? "null" : file === this.app.vault.getFileByPath(file.path) ? file.path : `stand-in ${file.path}`;
    const count = (bag: Bag, file: TFile | null | undefined): void => {
      bag[name(file)] = (bag[name(file)] ?? 0) + 1;
    };
    let timer = 0;
    this.registerEvent(
      workspace.on("editor-change", (_editor, info) => {
        const files = {
          info: info.file,
          active: workspace.activeEditor?.file,
          current: workspace.getActiveFile(),
        };
        for (const habit of ["info", "active", "current"] as const) count(this.seen.change[habit], files[habit]);
        const { stamp } = this.seen;
        const file = stamp && files[stamp];
        if (!file) return;
        globalThis.clearTimeout(timer);
        timer = Number(
          globalThis.setTimeout(() => {
            this.app.fileManager
              .processFrontMatter(file, (matter: Record<string, unknown>) => {
                matter["modified"] = new Date().toISOString();
              })
              .then(
                () => this.seen.stamped.push(name(file)),
                (error: Error) => this.seen.stamped.push(`${name(file)}: ${error.message}`),
              );
          }, 200),
        );
      }),
    );
    this.registerEvent(workspace.on("editor-paste", (_event, _editor, info) => count(this.seen.paste, info.file)));
    this.registerEvent(
      workspace.on("editor-menu", (menu, _editor, info) => {
        count(this.seen.menu, info.file);
        menu.addItem(item => item.setTitle("Nosy entry"));
      }),
    );
    this.registerEditorExtension(
      EditorView.updateListener.of(update => {
        if (update.docChanged) count(this.seen.extension, update.state.field(editorInfoField as unknown as StateField<MarkdownFileInfo>, false)?.file);
      }),
    );
    this.registerEditorSuggest(new NosySuggest(this.app, file => count(this.seen.suggest, file)));
    Object.assign(globalThis, { __nosy: this });
  }

  reset(stamp: Habit | null = null): void {
    this.seen = {
      change: { info: {}, active: {}, current: {} },
      extension: {},
      menu: {},
      suggest: {},
      paste: {},
      stamp,
      stamped: [],
    };
  }
}

class NosySuggest extends EditorSuggest<string> {
  readonly #saw: (file: TFile | null) => void;
  constructor(app: Plugin["app"], saw: (file: TFile | null) => void) {
    super(app);
    this.#saw = saw;
  }
  override onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null) {
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const at = before.lastIndexOf("::");
    if (at < 0 || !file) return null;
    this.#saw(file);
    return { start: { line: cursor.line, ch: at }, end: cursor, query: before.slice(at + 2) };
  }
  override getSuggestions(context: { query: string }): string[] {
    return ["smile", "sun", "sea"].filter(word => word.startsWith(context.query));
  }
  override renderSuggestion(word: string, el: HTMLElement): void {
    el.setText(word);
  }
  override selectSuggestion(word: string): void {
    if (this.context) this.context.editor.replaceRange(`(${word})`, this.context.start, this.context.end);
    this.close();
  }
}
