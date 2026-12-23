import { createEditor, lf } from "./editor.mjs";
import { describeView, printsAs } from "../print.mjs";

export const SAVE_DELAY = 2000;
export const QUICK_PREVIEW_DELAY = 10;

function span(base, text) {
  let start = 0, tail = 0;
  while (start < base.length && base[start] === text[start]) start++;
  while (tail < Math.min(base.length, text.length) - start && base.at(-1 - tail) === text.at(-1 - tail)) tail++;
  return { start, end: base.length - tail, insert: text.slice(start, text.length - tail) };
}

function changedLines(doc, text) {
  const next = text.split(/\r?\n/g), count = doc.lines;
  let first = 0, last = count - 1, end = next.length - 1;
  while (first < count && first < next.length && doc.line(first + 1).text === next[first]) first++;
  if (first === count && first === next.length) return [];
  while (last > first && end > first && doc.line(last + 1).text === next[end]) { last--; end--; }
  const insert = next.slice(first, end + 1).join("\n"), { to } = doc.line(last + 1);
  if (first === count) return { from: to, insert: "\n" + insert };
  if (first === next.length) return { from: doc.line(first).to, to };
  const { from, text: old } = doc.line(first + 1);
  if (first < last || first < end) return { from, to, insert };
  const changed = span(old, insert);
  return { from: from + changed.start, to: from + changed.end, insert: changed.insert };
}

function mergeDisjoint(base, draft, outside) {
  base = lf(base);
  draft = lf(draft);
  outside = lf(outside);
  if (draft === base || draft === outside) return outside;
  if (outside === base) return draft;
  const a = span(base, draft), b = span(base, outside);
  if (a.start === b.start || (a.start < b.end && b.start < a.end)) throw new Error("Overlapping edits need a merge function in the test host");
  const offset = a.start < b.start ? 0 : outside.length - base.length;
  return outside.slice(0, a.start + offset) + a.insert + outside.slice(a.end + offset);
}

export function createViewClasses(vault, { notice = () => {}, merge = mergeDisjoint } = {}) {
  const { clock, classes: { Component, debounce } } = vault;
  const inBackground = work => { work.catch(error => clock.setTimeout(() => { throw error; }, 0)); };

  class View extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf;
      this.app = leaf?.workspace.app ?? { vault };
      this.containerEl = leaf?.containerEl.createDiv("workspace-leaf-content");
      this.navigation = false;
      this.icon = "file";
    }
    getViewType() { return "empty"; }
    getDisplayText() { return this.getViewType(); }
    getIcon() { return this.icon; }
    getState() { return {}; }
    async setState() {}
    getEphemeralState() { return {}; }
    setEphemeralState() {}
    async onOpen() {}
    async onClose() {}
    onResize() {}
    onPaneMenu() {}
  }
  printsAs(View, describeView);

  class ItemView extends View {
    constructor(leaf) {
      super(leaf);
      this.headerEl = this.containerEl?.createDiv("view-header");
      this.titleEl = this.headerEl?.createDiv("view-header-title");
      this.actionsEl = this.headerEl?.createDiv("view-actions");
      this.contentEl = this.containerEl?.createDiv("view-content");
    }
    addAction(icon, title, callback) {
      const button = this.actionsEl.createDiv({ cls: "clickable-icon view-action", attr: { "aria-label": title, "data-icon": icon } });
      this.registerDomEvent(button, "click", callback);
      return button;
    }
  }

  class FileView extends ItemView {
    file = null;
    navigation = true;
    getDisplayText() { return this.file?.basename ?? super.getDisplayText(); }
    getState() { return this.file ? { file: this.file.path } : {}; }
    onload() {
      super.onload();
      this.registerEvent(this.app.vault.on("delete", file => inBackground(this.onDelete(file))));
    }
    async setState(state) {
      const file = this.app.vault.getFileByPath(state.file);
      if (!file || file === this.file) return;
      if (this.file) await this.onUnloadFile(this.file);
      this.file = file;
      await this.onLoadFile(file);
    }
    async onLoadFile() {}
    async onUnloadFile() {}
    async onDelete(file) { if (file === this.file) await this.leaf?.dropFile(file); }
    async onClose() {
      if (this.file) await this.onUnloadFile(this.file);
      this.file = null;
    }
  }

  class TextFileView extends FileView {
    lastSavedData = null;
    savePromise = null;
    data = null;
    dirty = false;
    isPlaintext = true;
    #save = debounce(() => inBackground(this.save()), SAVE_DELAY);
    requestSave = () => { this.dirty = true; this.#save(); };
    get saving() { return this.savePromise !== null; }
    onload() {
      super.onload();
      this.register(() => this.#save.cancel());
      this.registerEvent(this.app.vault.on("modify", this.onModify, this));
    }
    async onUnloadFile(file) { await this.save(true); await super.onUnloadFile(file); }
    async onLoadFile(file) { await super.onLoadFile(file); await this.loadFileInternal(file, true); }
    saveImmediately() { if (this.dirty) return this.save(false); }
    async save(clear = false) {
      this.dirty = false;
      while (this.savePromise) await this.savePromise.catch(() => {});
      const { file } = this;
      if (!file || file.deleted) return;
      const text = this.getViewData();
      const previous = this.lastSavedData;
      if (previous === null || previous === text) return;
      this.data = this.lastSavedData = text;
      this.savePromise = this.writeData(file, text, previous);
      try { await this.savePromise; } finally { this.savePromise = null; }
      if (clear) {
        this.data = this.lastSavedData = null;
        this.clear();
      }
    }
    async writeData(file, text, previous) {
      const { vault, fileManager } = this.app;
      try {
        await vault.adapter.promise.catch(() => {});
        await vault.modify(file, text);
      } catch (error) {
        this.lastSavedData = previous;
        notice("Failed to save " + file.path + ": " + error.message);
        fileManager?.storeTextFileBackup?.(file.path, text);
        throw error;
      }
    }
    onModify(file) {
      if (this.saving || file !== this.file) return;
      inBackground(this.loadFileInternal(file, false));
    }
    async loadFileInternal(file, initial) {
      const { vault } = this.app;
      const outside = file.saving ? await vault.cachedRead(file) : await vault.read(file);
      const previous = initial ? "" : this.lastSavedData;
      if (previous && previous === outside) return;
      const draft = previous && this.dirty ? this.getViewData() : null;
      let text = outside;
      if (draft !== null && draft !== previous && draft !== outside && this.isPlaintext) {
        text = merge(previous, draft, outside);
        notice("File changed: " + file.path);
      }
      this.lastSavedData = outside;
      if (draft !== outside) this.setData(text, initial);
    }
    setData(text, initial) {
      if (this.data === text && !initial) return;
      this.data = text;
      this.setViewData(text, initial);
    }
  }

  class MarkdownView extends TextFileView {
    #preview = debounce(() => this.onInternalDataChange(), QUICK_PREVIEW_DELAY);
    constructor(leaf, mode = vault.getConfig("defaultViewMode") === "preview" ? "preview" : undefined) {
      super(leaf);
      const source = this.contentEl?.createDiv("markdown-source-view mod-cm6");
      const contentDOM = source?.createDiv("cm-editor").createDiv("cm-scroller").createDiv({ cls: "cm-content", attr: { contenteditable: "true", tabindex: "0" } });
      const preview = this.contentEl?.createDiv("markdown-reading-view").createDiv("markdown-preview-view");
      this.editor = createEditor({
        contentDOM,
        livePreview: () => !this.editMode.sourceMode,
        propertiesInDocument: () => vault.getConfig("propertiesInDocument"),
        onChange: () => {
          this.leaf?.workspace.trigger("editor-change", this.editor, this);
          this.requestSave();
          this.#preview();
        },
      });
      const { cm } = this.editor;
      this.sourceMode = { cmEditor: this.editor };
      this.editMode = {
        type: "source", editor: this.editor, cm, containerEl: source,
        sourceMode: mode === "source" || (mode !== "live" && !vault.getConfig("livePreview")),
        get: () => this.editor.getValue(),
        set(text, clear) {
          if (clear) cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text }, userEvent: "set", selection: { anchor: 0 } });
          else cm.dispatch({ changes: changedLines(cm.state.doc, text), userEvent: "set" });
        },
      };
      let rendered = "";
      this.previewMode = {
        type: "preview", containerEl: preview, get: () => rendered,
        set(text) { rendered = text; if (preview) preview.textContent = text; },
      };
      this.modes = { source: this.editMode, preview: this.previewMode };
      this.currentMode = mode === "preview" ? this.previewMode : this.editMode;
      this.#display();
    }
    #display() {
      this.containerEl?.setAttribute("data-mode", this.getMode());
      this.editMode.containerEl?.toggle(this.currentMode === this.editMode);
      this.editMode.containerEl?.toggleClass("is-live-preview", !this.editMode.sourceMode);
      this.previewMode.containerEl?.parentElement.toggle(this.currentMode === this.previewMode);
    }
    onload() {
      super.onload();
      this.register(() => this.#preview.cancel());
      if (this.leaf) this.registerEvent(this.leaf.workspace.on("quick-preview", this.onExternalDataChange, this));
    }
    getViewType() { return "markdown"; }
    getMode() { return this.currentMode.type; }
    getState() { return { ...super.getState(), mode: this.getMode(), source: this.editMode.sourceMode }; }
    async setState(state) {
      if (typeof state.source === "boolean") this.editMode.sourceMode = state.source;
      if (state.mode) await this.setMode(this.modes[state.mode]);
      this.#display();
      await super.setState(state);
    }
    async setMode(mode) {
      if (!mode || mode === this.currentMode) return false;
      if (this.currentMode === this.editMode) await this.save();
      this.currentMode = mode;
      if (this.data !== null) mode.set(this.data, false);
      this.#display();
      return true;
    }
    getViewData() { return this.currentMode.get(); }
    setViewData(text, clear) {
      if (clear) for (const mode of Object.values(this.modes)) mode.set(text, true);
      else this.currentMode.set(text, false);
    }
    clear() { this.setViewData("", true); }
    onInternalDataChange() {
      const text = this.getViewData();
      if (this.data === text) return;
      this.data = text;
      this.leaf?.workspace.onQuickPreview(this.file, text);
    }
    onExternalDataChange(file, text) { if (file === this.file) this.setData(text, false); }
  }
  return { View, ItemView, FileView, TextFileView, MarkdownView };
}

export async function createMarkdownView(vault, file, options = {}) {
  const { MarkdownView } = createViewClasses(vault, options);
  const view = new MarkdownView(null, options.mode);
  await view.load();
  await view.setState({ file: file.path });
  return view;
}
