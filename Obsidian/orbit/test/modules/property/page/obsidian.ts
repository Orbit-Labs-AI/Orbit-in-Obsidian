/** The properties of an open note as Obsidian 1.16.2 draws them, as far as anybody outside can see it: a row lives on while its name does, its value is emptied and drawn anew at every reading, but not while the focus is in it. */
type Values = Readonly<Record<string, unknown>>;
type Hear = (...all: never[]) => void;

class Events {
  readonly heard = new Set<readonly [name: string, hear: Hear]>();
  readonly on = (name: string, hear: Hear) => { const ref = [name, hear] as const; this.heard.add(ref); return ref; };
  readonly offref = (ref: readonly [string, Hear]) => { this.heard.delete(ref); };
  tell(name: string, ...all: unknown[]) { for (const [wanted, hear] of [...this.heard]) if (wanted === name) hear(...all as never[]); }
}
const make = (tag: string, name: string, within?: Element) => { const el = document.createElement(tag); el.className = name; within?.append(el); return el; };

export function headOf(text: string) {
  const raw = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  return {
    raw,
    read(): Values | null {
      if (raw.includes("\t")) return null;
      return Object.fromEntries(raw.split("\n").filter(Boolean).map(line => {
        const at = line.indexOf(":"), value = line.slice(at + 1).trim();
        return [line.slice(0, at), value.startsWith("[") ? value.slice(1, -1).split(",").map(one => one.trim()).filter(Boolean) : value || null];
      }));
    },
  };
}

class Row {
  readonly el = make("div", "metadata-property");
  readonly key = make("input", "metadata-property-key-input", make("div", "metadata-property-key", this.el)) as HTMLInputElement;
  readonly value = make("div", "metadata-property-value", this.el);
  #now: unknown;
  constructor(name: string) {
    this.el.tabIndex = 0;
    this.el.dataset["propertyKey"] = name.toLowerCase();
    this.key.value = name;
    this.el.addEventListener("keydown", event => { if (event.target === this.el && ["Enter", " "].includes(event.key)) this.value.querySelector("input")!.focus(); });
  }
  draw(now: unknown, force = false) {
    const before = this.#now;
    this.#now = now;
    if (!force && (this.value.contains(document.activeElement) || this.value.hasChildNodes() && before === now)) return;
    this.value.replaceChildren();
    const box = make("div", "multi-select-container", this.value), field = make("input", "", box) as HTMLInputElement;
    field.value = Array.isArray(now) ? now.join(", ") : String(now ?? "");
  }
}

export class Note {
  readonly containerEl = make("div", "workspace-leaf-content");
  readonly title = make("div", "view-header-title-container", make("div", "view-header", this.containerEl));
  readonly metadataEditor = { containerEl: make("div", "metadata-container", make("div", "view-content", this.containerEl)) };
  readonly #list = make("div", "metadata-properties", this.metadataEditor.containerEl);
  readonly #rows = new Map<string, Row>();
  readonly #app: Obsidian;
  file: { path: string };
  data: string;
  constructor(app: Obsidian, path: string, text: string) {
    this.#app = app;
    this.file = { path };
    this.data = text;
    make("div", "view-header-title", this.title).textContent = path;
    this.#read();
  }
  getViewType() { return "markdown"; }
  getViewData() { return this.data; }
  row(name: string) { return this.#rows.get(name)!; }
  /** What Obsidian does at every edit in the editor, before anything is saved. */
  write(text: string) { this.data = text; this.#app.workspace.tell("quick-preview", this.file, text); this.#read(); }
  /** What it does when the note was changed from outside: nobody is told but the rows. */
  bring(text: string) { this.data = text; this.#read(); }
  show(path: string, text: string) { this.file = { path }; this.title.firstElementChild!.textContent = path; this.data = text; this.#read(); this.#app.workspace.tell("file-open", this.file); }
  #read() {
    const now = headOf(this.data).read() ?? {};
    for (const name of [...this.#rows.keys()]) if (!(name in now)) this.#rows.delete(name);
    for (const [name, value] of Object.entries(now)) { if (!this.#rows.has(name)) this.#rows.set(name, new Row(name)); this.#rows.get(name)!.draw(value); }
    const rows = [...this.#rows.values()].map(({ el }) => el);
    for (const old of [...this.#list.children]) if (!rows.includes(old as HTMLElement)) old.remove();
    rows.forEach((el, at) => { if (this.#list.children[at] !== el) this.#list.insertBefore(el, this.#list.children[at] ?? null); });
  }
}

export class Obsidian {
  readonly saved = new Map<string, Values>();
  readonly notes: Note[] = [];
  readonly metadataTypeManager = {};
  readonly workspace = Object.assign(new Events(), {
    iterateAllLeaves: (tell: (leaf: { view: Note }) => void) => { for (const view of this.notes) tell({ view }); },
    setActiveLeaf: ({ view }: { view: Note }) => { view.metadataEditor.containerEl.parentElement!.tabIndex = -1; view.metadataEditor.containerEl.parentElement!.focus(); },
  });
  readonly vault = Object.assign(new Events(), { getFileByPath: (path: string) => this.saved.has(path) ? { path, extension: "md" } : null });
  readonly metadataCache = Object.assign(new Events(), { getFileCache: ({ path }: { path: string }) => ({ frontmatter: this.saved.get(path) }) });
  readonly internalPlugins = { plugins: { templates: { enabled: true, instance: { options: { folder: "Templates" } } } } };
  readonly plugins = { plugins: { "templater-obsidian": { settings: { templates_folder: "Agent/templates" } } } };
  open(path: string, text: string, within: Element = document.body) {
    const note = new Note(this, path, text);
    within.append(note.containerEl);
    this.notes.push(note);
    this.workspace.tell("layout-change");
    return note;
  }
  close(note: Note) { this.notes.splice(this.notes.indexOf(note), 1); note.containerEl.remove(); this.workspace.tell("layout-change"); }
  save(note: Note) { this.saved.set(note.file.path, headOf(note.data).read() ?? {}); this.metadataCache.tell("changed", { path: note.file.path }); }
  rename(note: Note, path: string) { const before = note.file.path; note.file.path = path; this.vault.tell("rename", { path, extension: "md" }, before); }
  get listeners() { return this.workspace.heard.size + this.vault.heard.size + this.metadataCache.heard.size; }
}
