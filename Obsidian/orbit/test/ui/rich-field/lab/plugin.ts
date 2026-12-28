import { Component, MarkdownView, Modal, Plugin, TFile, type App, type Editor } from "obsidian";
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import {
  allowFieldCommand,
  byOrbit,
  look,
  lookAgain,
  noteOf,
  OrbitField,
  picked,
  picksOf,
  textCommands,
  Triggers,
  createField,
  type Base,
  type FieldOptions,
  type FieldOptionsBase,
  type ObsidianEditor,
  type Owner,
  type Picked,
  type Shape,
  type Trigger,
} from "../../../../src/ui/rich-field/index.ts";

export type Way = "today" | "note" | "same path" | "own path" | "ours";

interface Thing {
  readonly name: string;
  readonly kind: "person" | "agent" | "note" | "part";
  readonly inner?: readonly Thing[];
}

export interface TestStandInBox {
  readonly field: OrbitField;
  changed(base: Base): void;
  discard(): Promise<void>;
}

export interface Held {
  readonly modal: Modal;
  readonly field: { text: string; focus(at?: "end" | number): void; el: HTMLElement; view?: EditorView; kind?: "native" | "plain"; insert?(text: string): void } | null;
  readonly box?: TestStandInBox;
  readonly log: unknown[];
}

export interface OpenSpec extends Partial<Omit<FieldOptionsBase, "onEscape">> {
  readonly shape?: Shape;
  readonly enter?: "line" | "send";
  readonly kind?: "field" | "composer";
  readonly title?: string;
  readonly width?: string;
  readonly height?: string;
  readonly escape?: boolean;
  readonly into?: string;
  readonly at?: number;
  readonly bare?: boolean;
  readonly base?: Base;
}

const THINGS: readonly Thing[] = [
  { name: "陈一", kind: "person" },
  { name: "李文", kind: "person" },
  { name: "maint", kind: "person" },
  { name: "bob", kind: "person" },
  { name: "AlphainO", kind: "agent" },
  { name: "bob's AlphainO", kind: "agent" },
  { name: "Claude Code", kind: "agent" },
  {
    name: "印厂核对",
    kind: "note",
    inner: [
      {
        name: "第一节",
        kind: "part",
        inner: [
          { name: "数字先核对一遍。", kind: "part" },
          { name: "然后再改。", kind: "part" },
        ],
      },
      { name: "第二节", kind: "part" },
    ],
  },
];

function standInMergeThree(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs) return mine;
  if (mine === base) return theirs;
  if (theirs === base) return mine;
  let head = 0;
  while (head < base.length && head < mine.length && head < theirs.length && base[head] === mine[head] && base[head] === theirs[head]) {
    head++;
  }
  const diffSpan = (a: string, b: string) => {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
      end++;
    }
    return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
  };
  const dm = diffSpan(base, mine);
  const dt = diffSpan(base, theirs);
  if (dm.to <= dt.from) {
    return base.slice(0, dm.from) + dm.insert + base.slice(dm.to, dt.from) + dt.insert + base.slice(dt.to);
  }
  if (dt.to <= dm.from) {
    return base.slice(0, dt.from) + dt.insert + base.slice(dt.to, dm.from) + dm.insert + base.slice(dm.to);
  }
  return null;
}

class TestComposerStandIn extends Component implements TestStandInBox {
  readonly field: OrbitField;
  #base: Base | undefined;
  #pending: Base | null = null;
  readonly #log: unknown[];

  constructor(
    app: App,
    parent: HTMLElement,
    options: FieldOptions & { readonly base?: Base },
    triggers: Iterable<Trigger>,
    log: unknown[],
  ) {
    super();
    this.#base = options.base;
    this.#log = log;
    const text = options.text ?? options.base?.text ?? "";
    this.field = this.addChild(
      new OrbitField(
        { app },
        parent,
        {
          ...options,
          text,
          onSubmit: () => {
            const picks: readonly Picked[] = picksOf(this.field.view.state);
            this.#log.push({ text: this.field.text, picks: picks.map(p => ({ ...p })) });
          },
        },
        {
          triggers,
          sends: true,
          onUpdate: () => {
            if (this.#pending && !this.field.composing) {
              const incoming = this.#pending;
              this.#pending = null;
              this.#applyIncoming(incoming);
            }
          },
        },
      ),
    );
    this.field.view.contentDOM.addEventListener("compositionend", () => {
      queueMicrotask(() => {
        if (this.#pending && !this.field.composing) {
          const incoming = this.#pending;
          this.#pending = null;
          this.#applyIncoming(incoming);
        }
      });
    });
  }

  changed(base: Base): void {
    if (this.field.composing) {
      this.#pending = base;
      return;
    }
    this.#applyIncoming(base);
  }

  #applyIncoming(incoming: Base): void {
    const mine = this.field.text;
    const joined = this.#base ? standInMergeThree(this.#base.text, mine, incoming.text) : incoming.text;
    this.#base = incoming;
    if (joined !== null && joined !== mine) {
      this.field.view.dispatch({
        changes: { from: 0, to: this.field.view.state.doc.length, insert: joined },
        userEvent: "input.merge",
        annotations: byOrbit.of("box"),
      });
    }
  }

  async discard(): Promise<void> {
    this.field.text = "";
  }
}

const under = StateEffect.define<{ readonly at: number; readonly el: HTMLElement } | { readonly gone: HTMLElement }>();

class Under extends WidgetType {
  readonly el: HTMLElement;
  constructor(el: HTMLElement) {
    super();
    this.el = el;
  }
  override eq(other: Under): boolean {
    return other.el === this.el;
  }
  toDOM(): HTMLElement {
    return this.el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const unders = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const { value } of tr.effects.filter(effect => effect.is(under))) {
      next =
        "gone" in value
          ? next.update({ filter: (_from, _to, each) => (each.spec.widget as Under).el !== value.gone })
          : next.update({
              add: [Decoration.widget({ widget: new Under(value.el), block: true, side: 1 }).range(value.at)],
            });
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field),
});

class LabDialog extends Modal {
  readonly build: (dialog: LabDialog, component: Component) => void;
  readonly component = new Component();
  constructor(app: App, build: LabDialog["build"]) {
    super(app);
    this.build = build;
  }
  override onOpen(): void {
    this.component.load();
    this.build(this, this.component);
  }
  override onClose(): void {
    this.component.unload();
  }
}

export default class RichFieldLab extends Plugin {
  held: Held[] = [];
  look = () => look(this.app).gone;
  lookAgain = () => lookAgain(this.app);
  triggers!: Triggers;
  told: unknown[] = [];
  mention!: Trigger;
  readonly picksOf = picksOf;
  readonly byOrbit = byOrbit;
  readonly allowFieldCommand = (reg: Parameters<typeof allowFieldCommand>[1]) => allowFieldCommand(this.app, reg);
  readonly createField = (parent: HTMLElement, options: FieldOptions) =>
    createField({ app: this.app, owner: this }, parent, options);
  readonly noteOf = (note?: string) => noteOf(this.app, note);

  override onload(): void {
    this.triggers = new Triggers(this.app);
    this.registerEditorSuggest(this.triggers);
    this.triggers.add(textCommands(this.app));
    const mention: Trigger<Thing> = {
      id: "mention.name",
      opens: "@",
      notAfter: /[A-Za-z0-9_@/\\.+-]/,
      blanks: true,
      now: "Ask now",
      find: ({ query, inside }) =>
        (inside.at(-1)?.inner ?? (inside.length ? [] : THINGS)).filter(({ name }) =>
          name.toLowerCase().includes(query.toLowerCase()),
        ),
      show: ({ name, kind }, row) => {
        row.createSpan({ text: name });
        if (kind === "agent") row.createEl("small", { text: " Agent" });
      },
      into: ({ inner }) => Boolean(inner),
      text: ({ name, kind }, { where, inside }) =>
        where === "note" && kind === "agent"
          ? undefined
          : `@${[...inside.map(each => each.name), name].join("/").replaceAll(" ", "-")} `,
      value: ({ name, kind }) => `${kind}:${name}`,
      chosen: ({ name, kind }, { asking: { where, inside }, at, pick, now }) => {
        this.told.push(["chosen", name, { where, inside: inside.length, now, pick: pick?.value }]);
        if (where === "note" && kind === "agent") {
          this.open({ kind: "composer", into: "note", at, enter: "send" });
        }
      },
    };
    this.triggers.add(mention);
    this.mention = mention as Trigger;
    this.registerEditorExtension([picked, unders]);
    Object.assign(globalThis, { __lab: this });
  }

  override onunload(): void {
    for (const entry of this.held) entry.modal.close();
    this.held.length = 0;
  }

  open(spec: OpenSpec = {}): number {
    const {
      kind = "field",
      title = "A field",
      width,
      height,
      escape,
      into,
      at: line = 0,
      bare,
      base,
      ...options
    } = spec;
    const log: unknown[] = [];
    const at = this.held.length;

    const build = (parent: HTMLElement, owner: Component): OrbitField | TestComposerStandIn => {
      const submit = (): void => {
        log.push("submit");
      };
      const common: FieldOptions = {
        label: title,
        ...options,
        onSubmit: submit,
        ...(escape
          ? {
              onEscape: () => {
                log.push("escape");
              },
            }
          : {}),
      };
      if (kind === "composer") {
        return owner.addChild(
          new TestComposerStandIn(
            this.app,
            parent,
            { ...common, ...(base ? { base } : {}) },
            this.triggers.all,
            log,
          ),
        );
      }
      return owner.addChild(
        new OrbitField({ app: this.app }, parent, common, { triggers: this.triggers.all }),
      );
    };

    let made!: OrbitField | TestComposerStandIn;
    const modal = new LabDialog(this.app, (dialog, component) => {
      dialog.titleEl.setText(title);
      if (width) dialog.modalEl.style.width = width;
      if (height) dialog.modalEl.style.height = height;
      dialog.contentEl.addClass("orbit-dialog-body");
      if (!bare) dialog.contentEl.createEl("input", { type: "text", cls: "before" });
      made = build(dialog.contentEl, component);
      if (!bare) dialog.contentEl.createEl("button", { text: "After", cls: "after" });
    });

    const place =
      into === "popout"
        ? this.app.workspace.openPopoutLeaf().view.containerEl.createDiv()
        : into === "note"
          ? this.below(line, modal)
          : into
            ? modal.containerEl.ownerDocument.querySelector<HTMLElement>(into)
            : null;
    if (place) {
      const owner = this.addChild(new Component());
      made = build(place, owner);
      const originalClose = modal.close;
      modal.close = () => {
        this.removeChild(owner);
        if (into === "note") originalClose.call(modal);
      };
    } else {
      modal.open();
    }

    const box = made instanceof OrbitField ? undefined : made;
    const held: Held = {
      modal,
      field: made instanceof OrbitField ? made : made.field,
      ...(box ? { box } : {}),
      log,
    };
    this.held.push(held);
    return at;
  }

  below(at: number, modal: Modal): HTMLElement {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)!;
    const cm = (view.editor as Editor & { cm: EditorView }).cm;
    const doc = view.containerEl.ownerDocument;
    const el = doc.createElement("div");
    el.className = "lab-under";
    cm.dispatch({ effects: under.of({ at: cm.state.doc.lineAt(Math.min(at, cm.state.doc.length)).to, el }) });
    modal.close = () => {
      cm.dispatch({ effects: under.of({ gone: el }) });
    };
    return el;
  }

  raw(way: Exclude<Way, "ours">, place: string, text = ""): number {
    const { app } = this;
    const real = app.vault.getFileByPath(place);
    const other = (filePath: string): TFile =>
      Object.assign(
        new (TFile as unknown as new (vault: App["vault"], path: string) => TFile)(app.vault, filePath),
        { parent: real?.parent ?? null, stat: real?.stat ?? null },
      );
    const file =
      way === "today"
        ? null
        : way === "note"
          ? real
          : way === "same path"
            ? other(place)
            : other(place.replace(/\.md$/, " (comment).md"));
    let heldField!: NonNullable<Held["field"]>;
    const modal = new LabDialog(app, (dialog, component) => {
      const { Base } = look(app);
      if (!Base) throw new Error("No editor class");
      class Raw extends Base {
        override onunload(): void {
          super.onunload();
          this.destroy();
        }
      }
      dialog.titleEl.setText(way);
      const el = dialog.contentEl.createDiv({ cls: "orbit-field", attr: { "data-shape": "short" } });
      const nothing = (): void => {};
      const owner = {
        app,
        file,
        path: way === "today" ? place : (file?.path ?? ""),
        hoverPopover: null,
        scroll: 0,
        editor: undefined,
        editMode: undefined,
        getMode: () => "source",
        getHoverSource: () => "editor",
        showSearch: nothing,
        toggleMode: nothing,
        syncScroll: nothing,
        onMarkdownScroll: nothing,
        onMarkdownFold: nothing,
        applyScope: nothing,
      } as unknown as Owner;
      const editor: ObsidianEditor = component.addChild(new Raw(app, el, owner));
      owner.editor = editor.editor;
      owner.editMode = editor;
      editor.sourceMode = false;
      editor.set(text, true);
      heldField = {
        el,
        focus: () => editor.focus(),
        get text() {
          return editor.cm.state.doc.toString();
        },
        set text(value: string) {
          editor.set(value);
        },
      };
    });
    modal.open();
    return this.held.push({ modal, field: heldField, log: [] }) - 1;
  }

  close(at: number): void {
    this.held[at]?.modal.close();
  }
}
